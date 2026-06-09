// mobile/App.js
import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ScrollView,
  Dimensions,
  Animated,
} from "react-native";
import * as WebBrowser from "expo-web-browser";
import { makeRedirectUri, useAuthRequest, ResponseType } from "expo-auth-session";
import {
  Svg, Polyline, Line, Text as SvgText,
  Circle, Defs, LinearGradient, Stop,
} from "react-native-svg";

import data from "./hr_data.json";



// ─────────────────────────────────────────────────────────────────────────────
// CONFIG
// ─────────────────────────────────────────────────────────────────────────────
const BACKEND_URL      = "http://172.20.13.217:8000"; // ← your PC's WiFi IP
const CLIENT_ID        = "804164967868-8i8vugf6m3s7da9fi7rpv70ecl7ub433.apps.googleusercontent.com";
const GRAPH_MAX_POINTS = 30;

// Google Fit Aggregate API minimum bucket = 60s.
// Polling every 5s with a 5s window always returns empty — use 60s window.
const POLL_INTERVAL_MS  = 10000;   // poll every 10s
// Noise watches sync to Google Fit in batches every ~5-30 mins, not in real time.
// Use a 30-minute window to always catch the latest synced reading.
const FIT_WINDOW_MS = 6 * 60 * 60 * 1000; 

const SCOPES = [
  "profile",
  "email",
  "https://www.googleapis.com/auth/fitness.activity.read",
  "https://www.googleapis.com/auth/fitness.body.read",
  "https://www.googleapis.com/auth/fitness.heart_rate.read",
];

// ─────────────────────────────────────────────────────────────────────────────
// MODEL LABEL MAPS  (must match training code)
// ─────────────────────────────────────────────────────────────────────────────
const CARDIAC_LABELS = {
  0: { text: "Normal Rhythm",        emoji: "✅", color: "#00C896", bg: "#002a1f" },
  1: { text: "Arrhythmia Detected",  emoji: "⚠️", color: "#FFB800", bg: "#2a2000" },
  2: { text: "Possible Heart Attack",emoji: "🚨", color: "#FF3B5C", bg: "#2a0010" },
};
const ACTIVITY_LABELS = {
  0: { text: "Normal Activity",    emoji: "🚶", color: "#00C896", bg: "#002a1f" },
  1: { text: "High Exertion",      emoji: "⚠️", color: "#FFB800", bg: "#2a2000" },
  2: { text: "Dangerous Exertion", emoji: "🚨", color: "#FF3B5C", bg: "#2a0010" },
};
const SIM_PHASE_DURATION = 8; // samples per phase


// ─────────────────────────────────────────────────────────────────────────────
// GOOGLE AUTH
// ─────────────────────────────────────────────────────────────────────────────
WebBrowser.maybeCompleteAuthSession();

const discovery = {
  authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenEndpoint:         "https://oauth2.googleapis.com/token",
  revocationEndpoint:    "https://oauth2.googleapis.com/revoke",
};

// ─────────────────────────────────────────────────────────────────────────────
// HR GRAPH COMPONENT
// ─────────────────────────────────────────────────────────────────────────────
function HRGraph({ data, width, height }) {
  if (!data || data.length < 2) {
    return (
      <View style={{ width, height, justifyContent: "center", alignItems: "center" }}>
        <Text style={{ color: "#555", fontSize: 12 }}>Collecting data…</Text>
      </View>
    );
  }

  const pad   = { top: 10, right: 10, bottom: 24, left: 36 };
  const chartW = width  - pad.left - pad.right;
  const chartH = height - pad.top  - pad.bottom;

  const vals  = data.map((d) => d.hr);
  const minHR = Math.max(40,  Math.min(...vals) - 10);
  const maxHR = Math.min(220, Math.max(...vals) + 10);

  const xScale = (i) => (i / (data.length - 1)) * chartW;
  const yScale = (v) => chartH - ((v - minHR) / (maxHR - minHR || 1)) * chartH;

  const latest    = vals[vals.length - 1];
  const lineColor = latest >= 150 ? "#FF3B5C" : latest >= 120 ? "#FFB800" : "#00C896";
  const ticks     = [minHR, Math.round((minHR + maxHR) / 2), maxHR];
  const showDanger = 150 >= minHR && 150 <= maxHR;

  return (
    <Svg width={width} height={height}>
      <Defs>
        <LinearGradient id="hrGrad" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={lineColor} stopOpacity="0.25" />
          <Stop offset="1" stopColor={lineColor} stopOpacity="0" />
        </LinearGradient>
      </Defs>

      {/* Grid + y-axis labels */}
      {ticks.map((t, i) => {
        const y = yScale(t) + pad.top;
        return (
          <React.Fragment key={i}>
            <Line x1={pad.left} y1={y} x2={pad.left + chartW} y2={y}
              stroke="#2a2a2a" strokeWidth={1} />
            <SvgText x={pad.left - 4} y={y + 4} fontSize={9} fill="#555" textAnchor="end">
              {t}
            </SvgText>
          </React.Fragment>
        );
      })}

      {/* 150 bpm danger line */}
      {showDanger && (
        <Line
          x1={pad.left} y1={yScale(150) + pad.top}
          x2={pad.left + chartW} y2={yScale(150) + pad.top}
          stroke="#FF3B5C" strokeWidth={1} strokeDasharray="4,3" opacity={0.6}
        />
      )}

      {/* Area fill */}
      <Polyline
        points={[
          `${pad.left},${yScale(minHR) + pad.top}`,
          ...data.map((d, i) => `${xScale(i) + pad.left},${yScale(d.hr) + pad.top}`),
          `${xScale(data.length - 1) + pad.left},${yScale(minHR) + pad.top}`,
        ].join(" ")}
        fill="url(#hrGrad)" stroke="none"
      />

      {/* HR line */}
      <Polyline
        points={data.map((d, i) => `${xScale(i) + pad.left},${yScale(d.hr) + pad.top}`).join(" ")}
        fill="none" stroke={lineColor} strokeWidth={2.5}
        strokeLinejoin="round" strokeLinecap="round"
      />

      {/* Latest dot */}
      <Circle
        cx={xScale(data.length - 1) + pad.left}
        cy={yScale(latest) + pad.top}
        r={4} fill={lineColor}
      />

      {/* X label */}
      <SvgText x={pad.left + chartW / 2} y={height - 4}
        fontSize={9} fill="#555" textAnchor="middle">
        Last {data.length * (POLL_INTERVAL_MS / 1000)}s
      </SvgText>
    </Svg>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// ALERT BANNER
// ─────────────────────────────────────────────────────────────────────────────
function AlertBanner({ label }) {
  const anim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (label.color === "#FF3B5C") {
      Animated.loop(
        Animated.sequence([
          Animated.timing(anim, { toValue: 0.3, duration: 400, useNativeDriver: true }),
          Animated.timing(anim, { toValue: 1,   duration: 400, useNativeDriver: true }),
        ])
      ).start();
    } else {
      anim.stopAnimation();
      anim.setValue(1);
    }
  }, [label.color]);

  return (
    <Animated.View style={[styles.alertBanner,
      { backgroundColor: label.bg, borderColor: label.color, opacity: anim }]}>
      <Text style={styles.alertEmoji}>{label.emoji}</Text>
      <Text style={[styles.alertText, { color: label.color }]}>{label.text}</Text>
    </Animated.View>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// METRIC CARD
// ─────────────────────────────────────────────────────────────────────────────
function MetricCard({ label, value, unit, color = "#fff", sub }) {
  return (
    <View style={styles.metricCard}>
      <Text style={styles.metricCardLabel}>{label}</Text>
      <View style={{ flexDirection: "row", alignItems: "flex-end" }}>
        <Text style={[styles.metricCardValue, { color }]}>{value ?? "—"}</Text>
        {unit ? <Text style={styles.metricCardUnit}>{unit}</Text> : null}
      </View>
      {sub ? <Text style={styles.metricCardSub}>{sub}</Text> : null}
    </View>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN APP
// ─────────────────────────────────────────────────────────────────────────────
export default function App() {
  const [userInfo,    setUserInfo]    = useState(null);
  const [accessToken, setAccessToken] = useState(null);
  const [signedIn,    setSignedIn]    = useState(false);
  const [hr,          setHr]          = useState(null);
  const [steps,       setSteps]       = useState(0);
  const [pred,        setPred]        = useState(null);
  const [hrHistory,   setHrHistory]   = useState([]);
  const [rollingAvg,  setRollingAvg]  = useState(null);
  const [rollingStd,  setRollingStd]  = useState(null);
  const [isActive,    setIsActive]    = useState(false);
  const [dataSource,  setDataSource]  = useState("—"); // "Google Fit" or "Simulated"
  const [simNote,     setSimNote]     = useState("");   // current sim phase label

  const rawHistory  = useRef([]);
  const simIndex    = useRef(0);          
  const demoIndex = useRef(0);
  const { width: screenWidth } = Dimensions.get("window");
  const graphWidth = screenWidth - 40;

  // ── Auth ────────────────────────────────────────────────────────────────────
  const redirectUri = makeRedirectUri({ useProxy: true });

  const [request, response, promptAsync] = useAuthRequest(
    {
      responseType: ResponseType.Token,
      clientId:     CLIENT_ID,
      scopes:       SCOPES,
      redirectUri,
      usePKCE:      false,
      extraParams:  { access_type: "online" },
    },
    discovery
  );

  useEffect(() => {
    if (response?.type === "success") {
      const token = response.params?.access_token;
      if (token) {
        setAccessToken(token);
        setSignedIn(true);
        fetchUserProfile(token);
      }
    } else if (response?.type === "error") {
      console.error("Auth error:", response.error);
    }
  }, [response]);

  async function fetchUserProfile(token) {
    try {
      const r = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${token}` },
      });
      setUserInfo(await r.json());
    } catch (e) {
      console.warn("Profile fetch failed", e);
    }
  }

  // ── Polling ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;

    function parseFitBuckets(json, endMs) {

  try {

    let hr_bpm = null;
    let hr_ts_nanos = 0;
    let steps_sum = 0;

    if (!json || !Array.isArray(json.bucket)) {

      return {
        hr_bpm: null,
        steps_sum: 0
      };
    }

    const nowNanos = endMs * 1000000;

    json.bucket.forEach((bucket) => {

      (bucket.dataset || []).forEach((ds) => {

        const src =
          (ds.dataSourceId || "").toLowerCase();

        const isHR =
          src.includes("heart_rate");

        const isSteps =
          src.includes("step_count");

        (ds.point || []).forEach((p) => {

          const value = p.value?.[0];

          const pointTs =
            Number(p.endTimeNanos || 0);

          if (isHR && value?.fpVal != null) {

            if (pointTs > hr_ts_nanos) {

              hr_ts_nanos = pointTs;

              hr_bpm = Number(value.fpVal);
            }
          }

          if (isSteps && value?.intVal != null) {

            if (nowNanos - pointTs < 60000000000) {

              steps_sum += Number(value.intVal);
            }
          }
        });
      });
    });

    return {
      hr_bpm,
      steps_sum
    };

  } catch (e) {

    console.error(
      "parseFitBuckets error:",
      e
    );

    return {
      hr_bpm: null,
      steps_sum: 0
    };
  }
}

    const doPoll = async () => {
      const end   = Date.now();
      const start = end - FIT_WINDOW_MS; // 60s window — Fit minimum bucket size
      let hr_bpm    = null;
      let steps_sum = 0;
      let fromFit   = false;

      try {
        const resp = await fetch(`${BACKEND_URL}/fetch_fit`, {
          method:  "POST",
          headers: { "Content-Type": "application/json" },
          body:    JSON.stringify({
            access_token:  accessToken,
            start_time_ms: start,
            end_time_ms:   end,
          }),
        });

        if (resp.ok) {
            const json = await resp.json();

            console.log("Raw Fit response:", JSON.stringify(json, null, 2));

            const parsed = parseFitBuckets(json);

            console.log("Parsed Fit response:", parsed);

            if (!parsed || typeof parsed !== "object") {
              console.warn("[Fit] parsed is invalid:", parsed);
              setDataSource("Google Fit error");
              setSimNote("");
              return;
            }

            hr_bpm = parsed.hr_bpm ?? null;
            steps_sum = parsed.steps_sum ?? 0;

            if (hr_bpm !== null) {

              fromFit = true;

            } else {

              console.log(
                  "[Fit] No HR found, using demo JSON"
              );

              const demo =
                  data[
                    demoIndex.current % data.length
                  ];

              demoIndex.current += 1;

              hr_bpm = demo.hr_bpm;

              steps_sum =
                  Math.max(
                    steps_sum,
                    demo.steps
                  );

              fromFit = true;

              setDataSource("Demo HR + Google Fit");

              setSimNote(demo.note);
            }
          } else {
          // Parse error body — after our backend fix this will contain
          // the actual Google Fit API error message
          let errDetail = resp.status;
          try {
            const errJson = await resp.json();
            errDetail = errJson.detail || errJson.error || resp.status;
          } catch {}
          console.warn("[Fit] fetch_fit error:", resp.status, errDetail);
        }
      } catch (e) {
        console.warn("[Fit] Network error:", e.message,
          "— check that backend is running and IP is correct:", BACKEND_URL);
      }

      if (cancelled) return;

      if (fromFit) {
        setDataSource("Google Fit ⌚");
        setSimNote("");
        handleIncomingSample({ hr_bpm, steps: steps_sum, ts: end });
      } 
      // else {
      //   // Fallback simulation cycling through all alert phases
      //   const sim = getSimulatedSample(simIndex.current++);
      //   setDataSource("Simulated");
      //   setSimNote(sim.note);
      //   handleIncomingSample({ hr_bpm: sim.hr_bpm, steps: sim.steps, ts: end });
      // }
    };

    const id = setInterval(doPoll, POLL_INTERVAL_MS);
    doPoll();
    return () => { cancelled = true; clearInterval(id); };
  }, [accessToken]);

  // ── Sample processing ────────────────────────────────────────────────────────
  const handleIncomingSample = useCallback(({ hr_bpm, steps: newSteps, ts }) => {
    const entry = { hr_bpm: Number(hr_bpm), steps: newSteps, ts };
    const h = rawHistory.current;
    h.push(entry);
    while (h.length > 100) h.shift();

    // Rolling 15s stats (based on last 3 poll intervals ≈ 30s window)
    const last15  = h.filter((x) => x.ts >= ts - 30000);
    const hr_vals = last15.map((x) => x.hr_bpm);
    const mean15  = hr_vals.reduce((a, b) => a + b, 0) / (hr_vals.length || 1);
    const std15   = Math.sqrt(
      hr_vals.reduce((s, v) => s + (v - mean15) ** 2, 0) / (hr_vals.length || 1)
    );

    const prev    = h.length >= 2 ? h[h.length - 2].hr_bpm : entry.hr_bpm;
    const hr_diff = entry.hr_bpm - prev;

    // Steps in last poll window
    const windowSteps = h
      .filter((x) => x.ts >= ts - POLL_INTERVAL_MS)
      .reduce((a, b) => a + (b.steps || 0), 0);

    const physicallyActive = windowSteps > 0;

    const payload = {
      hr_bpm:          entry.hr_bpm,
      prev_hr_bpm:     prev,
      hr_diff,
      rolling_avg_15s: mean15,
      rolling_std_15s: std15,
      steps_5s:        windowSteps,   // field name kept for backend compatibility
      speed_m_s:       0.0,
      timestamp:       new Date(ts).toISOString(),
    };

    setHrHistory((prev) => [...prev, { hr: entry.hr_bpm, ts }].slice(-GRAPH_MAX_POINTS));
    setHr(entry.hr_bpm);
    setSteps((s) => s + (newSteps || 0));
    setRollingAvg(mean15.toFixed(1));
    setRollingStd(std15.toFixed(1));
    setIsActive(physicallyActive);

    sendForPrediction(payload);
  }, []);

  // ── Prediction ───────────────────────────────────────────────────────────────
  async function sendForPrediction(payload) {
    try {
      const r = await fetch(`${BACKEND_URL}/predict`, {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify(payload),
      });
      if (!r.ok) { setPred({ error: "backend error" }); return; }
      setPred(await r.json());
    } catch (e) {
      setPred({ error: e.message });
    }
  }

  // ── Label derivation ─────────────────────────────────────────────────────────
  const cardiacLabel  = pred?.cardiac_pred  != null
    ? CARDIAC_LABELS[pred.cardiac_pred]  ?? CARDIAC_LABELS[0] : null;
  const activityLabel = pred?.activity_pred != null
    ? ACTIVITY_LABELS[pred.activity_pred] ?? ACTIVITY_LABELS[0] : null;

  // Primary alert: cardiac at rest; highest-severity when active
  const primaryLabel = (() => {
    if (!cardiacLabel && !activityLabel) return null;
    const notActive = pred?.activity_reason === "not_active" || !isActive;
    if (notActive) return cardiacLabel ?? null;
    const cs = pred?.cardiac_pred  ?? 0;
    const as = pred?.activity_pred ?? 0;
    return cs >= as ? (cardiacLabel ?? activityLabel) : (activityLabel ?? cardiacLabel);
  })();

  const hrColor = hr >= 150 ? "#FF3B5C" : hr >= 120 ? "#FFB800" : "#00C896";

  // ── RENDER ───────────────────────────────────────────────────────────────────
  if (!signedIn) {
    return (
      <View style={styles.loginScreen}>
        <View style={styles.loginCard}>
          <Text style={styles.loginIcon}>❤️</Text>
          <Text style={styles.loginTitle}>Cardiac Monitor</Text>
          <Text style={styles.loginSub}>
            Real-time heart rate analysis powered by ML
          </Text>
          <TouchableOpacity
            style={[styles.googleBtn, !request && { opacity: 0.5 }]}
            onPress={() => promptAsync()}
            disabled={!request}
          >
            <Text style={styles.googleBtnText}>Sign in with Google</Text>
          </TouchableOpacity>
          <Text style={styles.redirectNote}>
            Redirect URI:{"\n"}{redirectUri}
          </Text>
        </View>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.screenContent}>

      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>Cardiac Monitor</Text>
          <Text style={styles.headerSub}>
            {userInfo?.name || userInfo?.email || "Signed in"}
          </Text>
        </View>
        <View style={styles.headerRight}>
          <View style={styles.liveDot}>
            <View style={styles.liveDotInner} />
            <Text style={styles.liveLabel}>LIVE</Text>
          </View>
          {/* Data source badge */}
          <View style={[styles.sourceBadge,
            { borderColor: dataSource.includes("Fit") ? "#00C896" : "#555" }]}>
            <Text style={[styles.sourceBadgeText,
              { color: dataSource.includes("Fit") ? "#00C896" : "#666" }]}>
              {dataSource}
            </Text>
          </View>
        </View>
      </View>

      {/* Simulation phase indicator (only in simulated mode) */}
      {dataSource === "Simulated" && simNote !== "" && (
        <View style={styles.simBanner}>
          <Text style={styles.simBannerText}>
            🧪 Simulating: <Text style={{ color: "#fff" }}>{simNote}</Text>
          </Text>
        </View>
      )}

      {/* Primary alert banner */}
      {primaryLabel && <AlertBanner label={primaryLabel} />}

      {/* HR Display */}
      <View style={styles.hrDisplay}>
        <Text style={styles.hrDisplayLabel}>HEART RATE</Text>
        <View style={{ flexDirection: "row", alignItems: "flex-end" }}>
          <Text style={[styles.hrDisplayValue, { color: hrColor }]}>{hr ?? "—"}</Text>
          <Text style={styles.hrDisplayUnit}>bpm</Text>
        </View>
        <Text style={styles.hrDisplayContext}>
          {isActive ? "🏃 During physical activity" : "🧘 At rest"}
        </Text>
      </View>

      {/* Graph */}
      <View style={styles.graphCard}>
        <Text style={styles.graphTitle}>HR TREND</Text>
        <HRGraph data={hrHistory} width={graphWidth - 32} height={160} />
        <View style={styles.graphLegendRow}>
          <Text style={styles.graphLegend}>
            <Text style={{ color: "#00C896" }}>— </Text>Normal
            {"   "}
            <Text style={{ color: "#FFB800" }}>— </Text>Elevated
            {"   "}
            <Text style={{ color: "#FF3B5C" }}>— </Text>Danger (&gt;150)
          </Text>
        </View>
      </View>

      {/* Metrics row */}
      <View style={styles.metricsRow}>
        <MetricCard label="Avg HR" value={rollingAvg} unit=" bpm" color="#7EB8FF" />
        <MetricCard label="Variability" value={rollingStd} unit=" σ" color="#B8A4FF" />
        <MetricCard label="Steps" value={steps} color="#00C896" />
      </View>

      {/* Model predictions */}
      <View style={styles.predCard}>
        <Text style={styles.predCardTitle}>MODEL PREDICTIONS</Text>

        {/* Cardiac row — always shown */}
        <View style={styles.predRow}>
          <View>
            <Text style={styles.predRowLabel}>🫀 Cardiac</Text>
            {pred?.cardiac_proba && (
              <Text style={styles.predConf}>
                Confidence:{" "}
                {Math.round((pred.cardiac_proba[pred.cardiac_label] ?? 0) * 100)}%
              </Text>
            )}
          </View>
          {cardiacLabel ? (
            <View style={[styles.predBadge,
              { backgroundColor: cardiacLabel.bg, borderColor: cardiacLabel.color }]}>
              <Text style={[styles.predBadgeText, { color: cardiacLabel.color }]}>
                {cardiacLabel.emoji} {cardiacLabel.text}
              </Text>
            </View>
          ) : (
            <Text style={styles.predWaiting}>{pred?.cardiac_error ?? "Waiting…"}</Text>
          )}
        </View>

        {/* Activity row — dimmed + "At Rest" when not active */}
        <View style={[styles.predRow, { borderBottomWidth: 0, opacity: isActive ? 1 : 0.4 }]}>
          <View>
            <Text style={styles.predRowLabel}>🏃 Activity</Text>
            {isActive && pred?.activity_proba ? (
              <Text style={styles.predConf}>
                Confidence:{" "}
                {Math.round((pred.activity_proba[pred.activity_label] ?? 0) * 100)}%
              </Text>
            ) : (
              <Text style={styles.predConf}>No movement detected</Text>
            )}
          </View>
          {isActive && activityLabel ? (
            <View style={[styles.predBadge,
              { backgroundColor: activityLabel.bg, borderColor: activityLabel.color }]}>
              <Text style={[styles.predBadgeText, { color: activityLabel.color }]}>
                {activityLabel.emoji} {activityLabel.text}
              </Text>
            </View>
          ) : (
            <View style={[styles.predBadge, { backgroundColor: "#1a1a1a", borderColor: "#333" }]}>
              <Text style={[styles.predBadgeText, { color: "#555" }]}>— At Rest</Text>
            </View>
          )}
        </View>
      </View>

      {/* Backend error */}
      {pred?.error && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>⚠ Backend: {pred.error}</Text>
        </View>
      )}

      <Text style={styles.footer}>
        Polling every {POLL_INTERVAL_MS / 1000}s ·{" "}
        {dataSource.includes("Fit")
          ? "Live data from Google Fit"
          : "Simulated data (Google Fit unavailable)"}
      </Text>
    </ScrollView>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// STYLES
// ─────────────────────────────────────────────────────────────────────────────
const C = {
  bg:      "#0a0a0a",
  surface: "#141414",
  border:  "#222",
  textPri: "#f0f0f0",
  textSec: "#777",
  green:   "#00C896",
  yellow:  "#FFB800",
  red:     "#FF3B5C",
  blue:    "#7EB8FF",
};

const styles = StyleSheet.create({
  // Login
  loginScreen: { flex: 1, backgroundColor: C.bg, justifyContent: "center", alignItems: "center" },
  loginCard: {
    width: "85%", backgroundColor: C.surface, borderRadius: 20, padding: 32,
    alignItems: "center", borderWidth: 1, borderColor: C.border,
  },
  loginIcon:     { fontSize: 48, marginBottom: 12 },
  loginTitle:    { fontSize: 26, fontWeight: "800", color: C.textPri, marginBottom: 6 },
  loginSub:      { fontSize: 13, color: C.textSec, textAlign: "center", marginBottom: 28 },
  googleBtn: {
    backgroundColor: C.green, borderRadius: 12,
    paddingVertical: 14, paddingHorizontal: 32, width: "100%", alignItems: "center",
  },
  googleBtnText: { color: "#000", fontWeight: "700", fontSize: 15 },
  redirectNote:  { marginTop: 20, fontSize: 10, color: "#444", textAlign: "center" },

  // Main
  screen:        { flex: 1, backgroundColor: C.bg },
  screenContent: { paddingBottom: 40, paddingHorizontal: 20 },

  // Header
  header: {
    flexDirection: "row", justifyContent: "space-between",
    alignItems: "center", paddingTop: 56, marginBottom: 16,
  },
  headerTitle:  { fontSize: 22, fontWeight: "800", color: C.textPri },
  headerSub:    { fontSize: 12, color: C.textSec, marginTop: 2 },
  headerRight:  { alignItems: "flex-end", gap: 6 },
  liveDot:      { flexDirection: "row", alignItems: "center" },
  liveDotInner: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.green, marginRight: 6 },
  liveLabel:    { fontSize: 11, fontWeight: "700", color: C.green, letterSpacing: 1.5 },
  sourceBadge: {
    borderWidth: 1, borderRadius: 6,
    paddingVertical: 2, paddingHorizontal: 7,
  },
  sourceBadgeText: { fontSize: 10, fontWeight: "600" },

  // Simulation banner
  simBanner: {
    backgroundColor: "#1a1a00", borderWidth: 1, borderColor: "#444",
    borderRadius: 8, paddingVertical: 6, paddingHorizontal: 12, marginBottom: 12,
  },
  simBannerText: { fontSize: 11, color: "#888" },

  // Alert banner
  alertBanner: {
    flexDirection: "row", alignItems: "center", borderRadius: 12, borderWidth: 1,
    paddingVertical: 14, paddingHorizontal: 18, marginBottom: 16,
  },
  alertEmoji: { fontSize: 22, marginRight: 10 },
  alertText:  { fontSize: 15, fontWeight: "700", flex: 1 },

  // HR display
  hrDisplay: {
    backgroundColor: C.surface, borderRadius: 16, borderWidth: 1, borderColor: C.border,
    paddingVertical: 24, paddingHorizontal: 20, alignItems: "center", marginBottom: 16,
  },
  hrDisplayLabel:   { fontSize: 11, color: C.textSec, marginBottom: 4, letterSpacing: 1.5 },
  hrDisplayValue:   { fontSize: 72, fontWeight: "900", lineHeight: 80 },
  hrDisplayUnit:    { fontSize: 20, color: C.textSec, marginBottom: 10, marginLeft: 4 },
  hrDisplayContext: { fontSize: 13, color: C.textSec },

  // Graph
  graphCard: {
    backgroundColor: C.surface, borderRadius: 16, borderWidth: 1, borderColor: C.border,
    padding: 16, marginBottom: 16,
  },
  graphTitle:     { fontSize: 11, fontWeight: "700", color: C.textSec, marginBottom: 10, letterSpacing: 1.5 },
  graphLegendRow: { marginTop: 6 },
  graphLegend:    { fontSize: 11, color: C.textSec },

  // Metrics
  metricsRow: { flexDirection: "row", gap: 10, marginBottom: 16 },
  metricCard: {
    flex: 1, backgroundColor: C.surface, borderRadius: 14,
    borderWidth: 1, borderColor: C.border, padding: 14,
  },
  metricCardLabel: { fontSize: 11, color: C.textSec, marginBottom: 4 },
  metricCardValue: { fontSize: 22, fontWeight: "800" },
  metricCardUnit:  { fontSize: 12, color: C.textSec, marginBottom: 2, marginLeft: 2 },
  metricCardSub:   { fontSize: 10, color: C.textSec, marginTop: 2 },

  // Predictions
  predCard: {
    backgroundColor: C.surface, borderRadius: 16, borderWidth: 1,
    borderColor: C.border, padding: 16, marginBottom: 16,
  },
  predCardTitle: { fontSize: 11, fontWeight: "700", color: C.textSec, marginBottom: 14, letterSpacing: 1.5 },
  predRow: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.border,
  },
  predRowLabel:  { fontSize: 14, color: C.textPri, fontWeight: "600" },
  predBadge:     { borderWidth: 1, borderRadius: 8, paddingVertical: 5, paddingHorizontal: 10 },
  predBadgeText: { fontSize: 13, fontWeight: "700" },
  predWaiting:   { fontSize: 13, color: C.textSec, fontStyle: "italic" },
  predConf:      { fontSize: 10, color: C.textSec, marginTop: 2 },

  // Error
  errorBox: {
    backgroundColor: "#1a0a00", borderWidth: 1, borderColor: C.yellow,
    borderRadius: 10, padding: 12, marginBottom: 12,
  },
  errorText: { color: C.yellow, fontSize: 12 },

  // Footer
  footer: { textAlign: "center", color: C.textSec, fontSize: 11, marginTop: 8 },
});