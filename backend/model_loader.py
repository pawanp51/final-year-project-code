import h5py
import pickle
import joblib
import os


def load_models_best_effort(base_dir="."):
    cardiac_model = None
    activity_model = None

    joblib_cardiac = os.path.join(base_dir, "cardiac_model.joblib")
    joblib_activity = os.path.join(base_dir, "activity_model.joblib")

    # First try loading joblib models
    if os.path.exists(joblib_cardiac) and os.path.exists(joblib_activity):
        cardiac_model = joblib.load(joblib_cardiac)
        activity_model = joblib.load(joblib_activity)
        print("Loaded models from joblib files.")
        return cardiac_model, activity_model

    # Otherwise read from hybrid_models.h5
    h5_path = os.path.join(base_dir, "hybrid_models.h5")

    if not os.path.exists(h5_path):
        print("hybrid_models.h5 not found")
        return None, None

    with h5py.File(h5_path, "r") as f:

        print("hybrid_models.h5 keys:", list(f.keys()))

        try:
            cardiac_bytes = f["cardiac_model"][()]
            cardiac_model = pickle.loads(cardiac_bytes)
        except Exception as e:
            print("Failed loading cardiac model:", e)

        try:
            activity_bytes = f["activity_model"][()]
            activity_model = pickle.loads(activity_bytes)
        except Exception as e:
            print("Failed loading activity model:", e)

    # Save as joblib for faster next load
    if cardiac_model:
        joblib.dump(cardiac_model, os.path.join(base_dir, "cardiac_model.joblib"))

    if activity_model:
        joblib.dump(activity_model, os.path.join(base_dir, "activity_model.joblib"))

    return cardiac_model, activity_model