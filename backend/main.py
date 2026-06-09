# backend/main.py
import os
from typing import Optional
from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel
from fastapi.middleware.cors import CORSMiddleware
import pandas as pd
import requests
from model_loader import load_models_best_effort

app = FastAPI(title="Realtime Cardiac+Activity Inference API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Global exception handler — ensures CORS headers are present even on 500 errors.
# Without this, a backend crash returns a plain 500 with no CORS header, which
# the browser reports as a CORS error rather than the real server error.
from fastapi import Request as FastAPIRequest
from fastapi.responses import JSONResponse

@app.exception_handler(Exception)
async def global_exception_handler(request: FastAPIRequest, exc: Exception):
    import traceback
    return JSONResponse(
        status_code=500,
        content={"error": str(exc), "traceback": traceback.format_exc()},
        headers={"Access-Control-Allow-Origin": "*"},
    )

CARDIAC_FEATURES  = ["hr_bpm", "prev_hr_bpm", "hr_diff", "rolling_avg_15s", "rolling_std_15s"]
ACTIVITY_FEATURES = ["hr_bpm", "hr_diff", "rolling_avg_15s", "steps_5s", "speed_m_s"]

CARDIAC_LABEL_MAP = {0: "normal", 1: "arrhythmia", 2: "heart_attack"}
ACTIVITY_LABEL_MAP = {0: "normal_activity", 1: "high_exertion", 2: "dangerous_exertion"}

# os.path.dirname(__file__) can return "" when run from the same directory.
# Use abspath to always get the real directory path.
_base_dir = os.path.dirname(os.path.abspath(__file__))
cardiac_model, activity_model = load_models_best_effort(base_dir=_base_dir)

if cardiac_model is None:
    print("WARNING: cardiac_model could not be loaded")
if activity_model is None:
    print("WARNING: activity_model could not be loaded")


class PredictRequest(BaseModel):
    hr_bpm:          float
    prev_hr_bpm:     float
    hr_diff:         float
    rolling_avg_15s: float
    rolling_std_15s: float
    steps_5s:        Optional[float] = 0.0
    speed_m_s:       Optional[float] = 0.0
    timestamp:       Optional[str]   = None


@app.get("/")
def root():
    return {
        "ok": True,
        "cardiac_model_loaded":  cardiac_model  is not None,
        "activity_model_loaded": activity_model is not None,
    }

@app.get("/health")
def health():
    return {"ok": True}

@app.post("/predict")
def predict(payload: PredictRequest):
    physically_active = (payload.steps_5s or 0) > 0 or (payload.speed_m_s or 0) > 0
    mode = "activity" if physically_active else "cardiac"

    resp = {
        "timestamp":      payload.timestamp,
        "mode":           mode,
        "cardiac_pred":   None,
        "cardiac_label":  None,
        "activity_pred":  None,
        "activity_label": None,
    }

    # ── Cardiac ───────────────────────────────────────────────────────────────
    # pd.DataFrame with named columns eliminates the sklearn feature-names warning.
    # The model was trained on train_df[CARDIAC_FEATURES] which is a named DataFrame,
    # so we must pass the same named structure at inference time.
    if cardiac_model is not None:
        try:
            x_c = pd.DataFrame([{
                "hr_bpm":          payload.hr_bpm,
                "prev_hr_bpm":     payload.prev_hr_bpm,
                "hr_diff":         payload.hr_diff,
                "rolling_avg_15s": payload.rolling_avg_15s,
                "rolling_std_15s": payload.rolling_std_15s,
            }], columns=CARDIAC_FEATURES)

            c_pred  = int(cardiac_model.predict(x_c)[0])
            c_proba = cardiac_model.predict_proba(x_c)[0].tolist()
            resp["cardiac_pred"]  = c_pred
            resp["cardiac_label"] = CARDIAC_LABEL_MAP.get(c_pred, "unknown")
            resp["cardiac_proba"] = {
                CARDIAC_LABEL_MAP.get(i, str(i)): round(p, 4)
                for i, p in enumerate(c_proba)
            }
        except Exception as e:
            resp["cardiac_error"] = str(e)
    else:
        resp["cardiac_error"] = "model not loaded"

    # ── Activity ──────────────────────────────────────────────────────────────
    # The activity model was trained only on rows where steps_5s > 0.
    # activity_label is always 0 when steps=0 by construction in training,
    # so running it with steps=0 gives a meaningless 100%-confident "normal".
    # Skip entirely when not physically active; return activity_reason instead.
    if not physically_active:
        resp["activity_pred"]   = None
        resp["activity_label"]  = None
        resp["activity_reason"] = "not_active"
    elif activity_model is not None:
        try:
            x_a = pd.DataFrame([{
                "hr_bpm":          payload.hr_bpm,
                "hr_diff":         payload.hr_diff,
                "rolling_avg_15s": payload.rolling_avg_15s,
                "steps_5s":        payload.steps_5s or 0.0,
                "speed_m_s":       payload.speed_m_s or 0.0,
            }], columns=ACTIVITY_FEATURES)

            a_pred  = int(activity_model.predict(x_a)[0])
            a_proba = activity_model.predict_proba(x_a)[0].tolist()
            resp["activity_pred"]  = a_pred
            resp["activity_label"] = ACTIVITY_LABEL_MAP.get(a_pred, "unknown")
            resp["activity_proba"] = {
                ACTIVITY_LABEL_MAP.get(i, str(i)): round(p, 4)
                for i, p in enumerate(a_proba)
            }
        except Exception as e:
            resp["activity_error"] = str(e)
    else:
        resp["activity_error"] = "model not loaded"

    cardiac_sev  = resp.get("cardiac_pred")  or 0
    activity_sev = resp.get("activity_pred") or 0
    resp["severity"] = max(cardiac_sev, activity_sev)

    return resp


@app.get("/debug_fit")
async def debug_fit(token: str, minutes: int = 5):
    """
    Quick debug endpoint — call from browser to see raw Google Fit data.
    Usage: http://localhost:8000/debug_fit?token=YOUR_ACCESS_TOKEN&minutes=30
    Shows exactly what dataSourceIds and values Google Fit returns.
    """
    end_ms   = int(__import__("time").time() * 1000)
    start_ms = end_ms - (minutes * 60 * 1000)

    url     = "https://www.googleapis.com/fitness/v1/users/me/dataset:aggregate"
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    body    = {
        "aggregateBy": [
            {"dataTypeName": "com.google.heart_rate.bpm"},
            {"dataTypeName": "com.google.step_count.delta"},
        ],
        "startTimeMillis": str(start_ms),
        "endTimeMillis":   str(end_ms),
    }
    r = requests.post(url, json=body, headers=headers, timeout=10)
    if not r.ok:
        return {"error": r.status_code, "detail": r.text}

    raw = r.json()

    # Return a simplified summary so it's easy to read in browser
    summary = []
    for bi, bucket in enumerate(raw.get("bucket", [])):
        for ds in bucket.get("dataset", []):
            points = ds.get("point", [])
            if points:
                summary.append({
                    "bucket":       bi,
                    "dataSourceId": ds.get("dataSourceId"),
                    "point_count":  len(points),
                    "sample_value": points[-1].get("value") if points else None,
                })

    return {
        "window_minutes":  minutes,
        "bucket_count":    len(raw.get("bucket", [])),
        "datasets_with_data": summary,
        "raw": raw,   # full raw response
    }


@app.post("/fetch_fit")
async def fetch_fit(request: Request):
    try:
        data     = await request.json()
    except Exception as e:
        raise HTTPException(400, f"Invalid JSON body: {e}")

    token    = data.get("access_token")
    start_ms = data.get("start_time_ms")
    end_ms   = data.get("end_time_ms")

    if not token:
        raise HTTPException(400, "Missing access_token")
    if not start_ms or not end_ms:
        raise HTTPException(400, "Missing start_time_ms or end_time_ms")

    url     = "https://www.googleapis.com/fitness/v1/users/me/dataset:aggregate"
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    body    = {
        "aggregateBy": [
            {"dataTypeName": "com.google.heart_rate.bpm"},
            {"dataTypeName": "com.google.step_count.delta"},
        ],
        # Google Fit requires these as integers, not strings
        "startTimeMillis": int(start_ms),
        "endTimeMillis":   int(end_ms),
        # bucketByTime required — without it the API returns 400
        "bucketByTime":    {"durationMillis": int(end_ms) - int(start_ms)},
    }

    try:
        r = requests.post(url, json=body, headers=headers, timeout=15)
    except requests.exceptions.Timeout:
        raise HTTPException(504, "Google Fit API timed out")
    except requests.exceptions.ConnectionError as e:
        raise HTTPException(502, f"Could not reach Google Fit API: {e}")

    if not r.ok:
        # Log the full Google API error so you can see it in uvicorn terminal
        print(f"[fetch_fit] Google Fit API error {r.status_code}: {r.text}")
        raise HTTPException(
            status_code=r.status_code,
            detail=f"Google Fit API error: {r.text}"
        )

    return r.json()