"""Which LoRA files can change an H3 render (user 2026-11-26: "loras in general",).

models/loras is shared with the other ComfyUI, so it also holds Wan and Qwen LoRAs, which do nothing on H3 but were
listed in Add a LoRA all the same. A file's safetensors header names its layers; an H3 LoRA names H3's
(blocks.N.attn.qkv_proj, attn.out_proj, mlp.fc1, mlp.fc2), with dots or in the trainers' lora_unet_ form, or says
so in its metadata. Only the header is read (a few kB), and each answer is kept until the file changes.
"""
import json
import os
import re
import struct

H3_LAYER = re.compile(r"blocks[._]\d+[._](attn[._](qkv|out)[._]proj|mlp[._]fc[12])")
_seen = {}


def is_h3(path):
    """True when the file's layers are H3's, False for another model's or a file that cannot be read."""
    try:
        stamp = os.stat(path).st_mtime_ns
    except OSError:
        return False
    if _seen.get(path, (None,))[0] == stamp:
        return _seen[path][1]
    answer = False
    try:
        with open(path, "rb") as f:
            size = struct.unpack("<Q", f.read(8))[0]
            if 0 < size < 64 * 1024 * 1024:
                header = json.loads(f.read(size))
                meta = header.get("__metadata__") or {}
                answer = any(k.startswith("minimax_h3") or k.startswith("hyperflow.") for k in meta) \
                    or any(H3_LAYER.search(k) for k in header if k != "__metadata__")
    except (OSError, ValueError, struct.error):
        answer = False
    _seen[path] = (stamp, answer)
    return answer


def h3_only(names, full_path):
    """The names whose files are H3 LoRAs. full_path maps a listed name to its file (folder_paths.get_full_path)."""
    keep = []
    for name in names:
        path = full_path(name)
        if path and (not path.endswith(".safetensors") or is_h3(path)):
            keep.append(name)
    return keep
