"""The H3 32B text encoders in order of preference, from native-workflows/h3-text-encoders.json.

apply.py copies that file to editor/cf-workflows/; project.py's MODEL_CHOICES takes its "clip" order from here, so the
Film Studio's clips use the same encoder as its stills (cf-workflows.js) and the app (server/memory-guard.ts)."""
import json
import os

# The editor's own order before CreativeField, used when the list file is missing.
FALLBACK = ["qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors", "qwen3vl_32b_minimax_h3_int8_convrot.safetensors",
            "qwen3vl_32b_minimax_h3_bf16.safetensors"]
LIST = os.path.join(os.path.dirname(os.path.abspath(__file__)), "editor", "cf-workflows", "h3-text-encoders.json")


def order(path=LIST):
    try:
        with open(path, encoding="utf-8") as f:
            names = json.load(f).get("order") or []
        return [n for n in names if isinstance(n, str)] or list(FALLBACK)
    except (OSError, ValueError):
        return list(FALLBACK)
