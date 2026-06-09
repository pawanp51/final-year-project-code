# backend/convert_h5_to_joblib.py
import os
import pickle
import joblib
import h5py

def convert(h5_path="hybrid_models.h5"):
    if not os.path.exists(h5_path):
        print("No file found:", h5_path)
        return
    with h5py.File(h5_path, "r") as f:
        for k in f.keys():
            try:
                raw = f[k][()]
                if isinstance(raw, (bytes, bytearray)):
                    obj = pickle.loads(raw)
                    name = getattr(obj, "__class__", None)
                    # naive naming
                    p = f"{k}.joblib"
                    joblib.dump(obj, p)
                    print("Dumped", p)
            except Exception as e:
                print("skip key", k, e)

if __name__ == "__main__":
    convert()