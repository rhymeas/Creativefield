"""Pack one H3 engine as an exact delta on another (default: Ref2VA on FL2VA, Comfy-Org pruned INT8 ConvRot).

  <H3 worker venv python> -I scripts/h3-engine/pack.py BASE.safetensors TARGET.safetensors OUT.h3delta [--no-verify]
  ... --verify-only    check an existing package again (after a decoder change) without repacking
  ... --trunk-codec fast2-nib4   the v1 trunk codec (default fast2-esc2, ~0.54 GB smaller; codec.py)

Streams tensor by tensor in file order: a reader thread reads the same tensor from both files into two buffers
(at most two pairs in flight), the GPU (or CPU) encodes it, the writer appends its sections. Both full models are
never in memory. Then (unless --no-verify) every tensor is rebuilt from the base and the package and compared with
the target bit for bit, and taken back to the base; a fast2-nib4 trunk is checked on the GPU path and the CPU table
path, a fast2-esc2 trunk on the GPU path with every chunk count checked against its index (it has no CPU kernel),
both timed. Prints one JSON summary line at the end.
"""
from __future__ import annotations

import argparse
import json
import os
import queue
import sys
import threading
import time

import numpy as np
import torch

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import codec  # noqa: E402
import container  # noqa: E402

NP = {"I8": np.int8, "U8": np.uint8, "BF16": np.uint16, "F16": np.float16, "F32": np.float32}
TORCH = {"I8": torch.int8, "U8": torch.uint8, "BF16": torch.bfloat16, "F16": torch.float16, "F32": torch.float32}
ESC2_META = ("n", "n_esc", "n_nib", "n_raw", "chunk", "esc_values")  # header fields of a fast2-esc2 entry


def engine_name(path: str) -> str:
    base = os.path.basename(path).lower()
    for e in ("ref2va", "fl2va"):
        if e in base:
            return e
    return os.path.splitext(base)[0]


def check_layout(hb: dict, ht: dict) -> list:
    keys = sorted((k for k in hb if k != "__metadata__"), key=lambda k: hb[k]["data_offsets"][0])
    if set(keys) != set(k for k in ht if k != "__metadata__"):
        raise SystemExit("base and target have different tensor names")
    for k in keys:
        if hb[k]["dtype"] != ht[k]["dtype"] or hb[k]["shape"] != ht[k]["shape"]:
            raise SystemExit(f"{k}: dtype/shape differ ({hb[k]['dtype']} {hb[k]['shape']} vs {ht[k]['dtype']} {ht[k]['shape']})")
    return keys


def read_pairs(base: str, target: str, hb: dict, db: int, ht: dict, dt: int, keys: list, out: queue.Queue):
    with open(base, "rb", buffering=0) as fb, open(target, "rb", buffering=0) as ft:
        for k in keys:
            s, e = hb[k]["data_offsets"]
            s2, e2 = ht[k]["data_offsets"]
            a = np.empty(e - s, dtype=np.uint8)
            b = np.empty(e2 - s2, dtype=np.uint8)
            fb.seek(db + s)
            fb.readinto(memoryview(a))
            ft.seek(dt + s2)
            ft.readinto(memoryview(b))
            out.put((k, a, b))
    out.put(None)


def as_torch(raw: np.ndarray, dtype: str, shape: list, device) -> torch.Tensor:
    return torch.from_numpy(raw).view(TORCH[dtype]).view(shape).to(device)


def encode_tensor(k: str, info: dict, a: np.ndarray, b: np.ndarray, device,
                  trunk_codec: str = "fast2-esc2") -> tuple[dict, dict]:
    dtype, shape = info["dtype"], info["shape"]
    entry = {"dtype": dtype, "shape": shape, "base_probe": container.probe(a)}
    if dtype == "I8" and trunk_codec == "fast2-esc2":
        sec = codec.encode_int8_esc2(as_torch(a, dtype, shape, device), as_torch(b, dtype, shape, device))
        entry.update(codec="fast2-esc2", **{k2: sec[k2] for k2 in ESC2_META})
        return entry, {k2: sec[k2] for k2 in codec.ESC2_SECTIONS + codec.ESC2_INDEXES}
    if dtype == "I8":
        sec = codec.encode_int8(as_torch(a, dtype, shape, device), as_torch(b, dtype, shape, device))
        entry.update(codec="fast2-nib4", n=sec["n"], n_esc=sec["n_esc"], n_l3=sec["n_l3"], chunk=sec["chunk"])
        return entry, {k2: sec[k2] for k2 in ("packed", "nibbles", "l3", "esc_index", "l3_index")}
    if k.endswith(".weight_scale"):
        entry.update(codec="replace", n=int(np.prod(shape)))
        return entry, {"values": b}
    if dtype in ("BF16", "F16"):
        sec = codec.encode_i16d8(as_torch(a, dtype, shape, device), as_torch(b, dtype, shape, device))
        if sec["n"] + 2 * sec["n_esc"] < 2 * sec["n"]:
            entry.update(codec="i16d8", n=sec["n"], n_esc=sec["n_esc"])
            return entry, {"d8": sec["d8"], "esc16": sec["esc16"]}
    sec = codec.encode_xor(as_torch(a, "U8", [a.size], device), as_torch(b, "U8", [b.size], device))
    entry.update(codec="xor", n=sec["n"])
    return entry, {"xor": sec["xor"]}


def verify(pkg: container.Reader, base: str, target: str, hb: dict, db: int, ht: dict, dt: int, device,
           cpu_threads: int) -> dict:
    """Rebuild every packed tensor from the base + package and compare with the target, then go back."""
    names = sorted(pkg.tensors, key=lambda k: hb[k]["data_offsets"][0])
    q: queue.Queue = queue.Queue(maxsize=2)
    threading.Thread(target=read_pairs, args=(base, target, hb, db, ht, dt, names, q), daemon=True).start()
    stats = {"tensors": 0, "gpu_s": 0.0, "cpu_s": 0.0, "trunk_weights": 0, "mismatch": []}
    while (item := q.get()) is not None:
        k, a, b = item
        e = pkg.tensors[k]
        secs = pkg.sections(k)
        stats["tensors"] += 1
        if e["codec"] == "fast2-esc2":
            gsec = {k2: e[k2] for k2 in ESC2_META}
            gsec.update({k2: secs[k2].view(np.int64) for k2 in codec.ESC2_INDEXES})
            gsec.update({k2: torch.from_numpy(np.array(secs[k2])).to(device) for k2 in codec.ESC2_SECTIONS})
            codes = torch.from_numpy(a.copy()).to(device)
            torch.cuda.synchronize(device) if device.type == "cuda" else None
            t0 = time.perf_counter()
            codec.apply_fast2_esc2(codes, gsec, +1)
            torch.cuda.synchronize(device) if device.type == "cuda" else None
            stats["gpu_s"] += time.perf_counter() - t0
            ok_to = torch.equal(codes.cpu(), torch.from_numpy(b))
            try:
                codec.apply_fast2_esc2(codes, gsec, -1, check=True)  # every chunk count against its index
                ok_back = torch.equal(codes.cpu(), torch.from_numpy(a))
            except ValueError as err:
                print(f"CHECK {k}: {err}", flush=True)
                ok_back = False
            stats["trunk_weights"] += e["n"]
            ok = ok_to and ok_back
        elif e["codec"] == "fast2-nib4":
            meta = {"n": e["n"], "chunk": e["chunk"], "esc_index": secs["esc_index"].view(np.int64),
                    "l3_index": secs["l3_index"].view(np.int64)}
            gsec = dict(meta, packed=torch.from_numpy(np.array(secs["packed"])).to(device),
                        nibbles=torch.from_numpy(np.array(secs["nibbles"])).to(device),
                        l3=torch.from_numpy(np.array(secs["l3"])).to(device))
            codes = torch.from_numpy(a.copy()).to(device)
            torch.cuda.synchronize(device) if device.type == "cuda" else None
            t0 = time.perf_counter()
            codec.apply_fast2(codes, gsec, +1)
            torch.cuda.synchronize(device) if device.type == "cuda" else None
            stats["gpu_s"] += time.perf_counter() - t0
            ok_to = torch.equal(codes.cpu(), torch.from_numpy(b))
            codec.apply_fast2(codes, gsec, -1)
            ok_back = torch.equal(codes.cpu(), torch.from_numpy(a))
            csec = dict(meta, packed=secs["packed"], nibbles=secs["nibbles"], l3=secs["l3"])
            cpu = a.copy()
            t0 = time.perf_counter()
            try:  # the numba kernel checks every count against the chunk index and refuses a damaged package
                codec.apply_fast2_cpu(cpu, csec, +1, threads=cpu_threads)
                stats["cpu_s"] += time.perf_counter() - t0
                ok_cpu = np.array_equal(cpu, b)
                codec.apply_fast2_cpu(cpu, csec, -1, threads=cpu_threads)
                ok_cpu_back = np.array_equal(cpu, a)
            except ValueError as err:
                print(f"CHECK {k}: {err}", flush=True)
                ok_cpu = ok_cpu_back = False
            stats["trunk_weights"] += e["n"]
            ok = ok_to and ok_back and ok_cpu and ok_cpu_back
        elif e["codec"] == "replace":
            ok = np.array_equal(secs["values"], b)
        elif e["codec"] == "i16d8":
            v = torch.from_numpy(a.copy()).view(torch.int16)
            codec.apply_i16d8(v, torch.from_numpy(np.array(secs["d8"])), torch.from_numpy(np.array(secs["esc16"])), +1)
            ok_to = np.array_equal(v.view(torch.uint8).numpy(), b)
            codec.apply_i16d8(v, torch.from_numpy(np.array(secs["d8"])), torch.from_numpy(np.array(secs["esc16"])), -1)
            ok = ok_to and np.array_equal(v.view(torch.uint8).numpy(), a)
        elif e["codec"] == "xor":
            v = torch.from_numpy(a.copy())
            codec.apply_xor(v, torch.from_numpy(np.array(secs["xor"])))
            ok_to = np.array_equal(v.numpy(), b)
            codec.apply_xor(v, torch.from_numpy(np.array(secs["xor"])))
            ok = ok_to and np.array_equal(v.numpy(), a)
        else:
            ok = False
        if not ok:
            stats["mismatch"].append(k)
            print(f"MISMATCH {k} ({e['codec']})", flush=True)
    return stats


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("base")
    ap.add_argument("target")
    ap.add_argument("out")
    ap.add_argument("--no-verify", action="store_true")
    ap.add_argument("--verify-only", action="store_true")
    ap.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    ap.add_argument("--cpu-threads", type=int, default=16)
    ap.add_argument("--trunk-codec", choices=("fast2-esc2", "fast2-nib4"), default="fast2-esc2")
    args = ap.parse_args()
    device = torch.device(args.device)

    hb, db, sha_b = container.safetensors_header(args.base)
    ht, dt, sha_t = container.safetensors_header(args.target)
    keys = check_layout(hb, ht)
    if args.verify_only:
        run_verify(args, hb, db, ht, dt, device)
        return
    tmp = args.out + ".partial"
    w = container.Writer(tmp)
    q: queue.Queue = queue.Queue(maxsize=2)
    threading.Thread(target=read_pairs, args=(args.base, args.target, hb, db, ht, dt, keys, q), daemon=True).start()
    t0 = time.perf_counter()
    identical, by_codec, raw_bytes = [], {}, 0
    n_done = 0
    while (item := q.get()) is not None:
        k, a, b = item
        raw_bytes += b.size
        if np.array_equal(a, b):
            identical.append(k)
            continue
        entry, sections = encode_tensor(k, hb[k], a, b, device, args.trunk_codec)
        w.add(k, entry, sections)
        c = by_codec.setdefault(entry["codec"], {"tensors": 0, "raw_bytes": 0, "packed_bytes": 0})
        c["tensors"] += 1
        c["raw_bytes"] += b.size
        c["packed_bytes"] += sum(int(np.asarray(v).nbytes) for v in sections.values())
        n_done += 1
        if n_done % 50 == 0:
            print(f"{n_done} tensors, {raw_bytes / 1e9:.1f} GB read, {time.perf_counter() - t0:.0f} s", flush=True)
    meta = {
        "base": {"engine": engine_name(args.base), "file": os.path.basename(args.base),
                 "size": os.path.getsize(args.base), "header_sha256": sha_b},
        "target": {"engine": engine_name(args.target), "file": os.path.basename(args.target),
                   "size": os.path.getsize(args.target), "header_sha256": sha_t},
        "chunk": codec.CHUNK, "identical": identical,
        "made_by": "ComfyField scripts/h3-engine/pack.py", "made_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
    }
    size = w.close(meta)
    pack_s = time.perf_counter() - t0
    os.replace(tmp, args.out)
    summary = {"out": args.out, "bytes": size, "pack_s": round(pack_s, 1), "identical": len(identical),
               "codecs": by_codec}
    print(json.dumps(summary), flush=True)
    if not args.no_verify:
        run_verify(args, hb, db, ht, dt, device)


def run_verify(args, hb, db, ht, dt, device) -> None:
    warm = np.zeros(64, dtype=np.uint8)  # compile the numba table kernel outside the timed region
    codec.apply_fast2_cpu(warm, codec.encode_int8(torch.zeros(64, dtype=torch.int8), torch.ones(64, dtype=torch.int8),
                                                  chunk=64), +1)
    t0 = time.perf_counter()
    stats = verify(container.Reader(args.out), args.base, args.target, hb, db, ht, dt, device, args.cpu_threads)
    stats["verify_s"] = round(time.perf_counter() - t0, 1)
    stats["gpu_s"], stats["cpu_s"] = round(stats["gpu_s"], 2), round(stats["cpu_s"], 2)
    stats["cpu_path"] = "numba" if codec._numba_kernel() is not None else "numpy"  # fast2-nib4 trunk only
    print(json.dumps({"verify": stats}), flush=True)
    if stats["mismatch"]:
        raise SystemExit(f"{len(stats['mismatch'])} tensors do not rebuild exactly")

if __name__ == "__main__":
    main()
