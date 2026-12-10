import json, os, sys, tempfile
import torch
from safetensors.torch import load_file
OUT = os.environ.get("CF_H3_ACCEPT_OUT") or os.path.join(tempfile.gettempdir(), "cf-h3-accept", "latents")
pairs = [p.split("-") for p in sys.argv[1].split(",")]
for x, y in pairs:
    a, b = load_file(f"{OUT}/{x}.safetensors"), load_file(f"{OUT}/{y}.safetensors")
    row = {"pair": f"{x} vs {y}"}
    for k in a:
        d = (a[k].float() - b[k].float())
        row[k] = {"max_abs": float(d.abs().max()), "rel_l2": float(d.norm() / (b[k].float().norm() + 1e-12)),
                  "equal_share": round(float((a[k] == b[k]).float().mean()), 4), "shape": list(a[k].shape)}
    print(json.dumps(row))
