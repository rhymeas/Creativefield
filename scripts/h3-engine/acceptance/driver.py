"""Bit-identity + no-op + timing checks for the CreativeField H3 engine switch, against a test ComfyUI on :8329.

Order (one ComfyUI process, the FL2VA model stays cached between prompts so switching is in place):
  F1 FL2VA (plain loader, pi-H3 LoRA, T2V cond)            -> reference FL2VA latent
  R1 FL2VA loader -> engine ref2va (swap + pi LoRAs, R2V cond) -> switch FL2VA -> Ref2VA
  R2 same, sigmas spelled differently                     -> same engine again: no-op (log "switched": false)
  F2 FL2VA again                                          -> switch back, F2 == F1
  R3 Ref2VA again                                         -> switch again, R3 == R1
  S1 stock Ref2VA file (own loader, same LoRA and cond)   -> S1 == R2 (no LoRAs: NS1 == NR1)
  SX, S4 stock file through the same prior prompt as R1   -> S4 == R1 (with LoRAs ComfyUI depends on the prior prompt)
  S2 stock again                                          -> S2 != S1 with LoRAs (stock, same cause); NS2 == NS1
The sigma strings differ only in spelling ("1.0" vs "1"), so ComfyUI re-runs the sampler but every value is equal.

Negative controls: each check below must be seen to fail once, or it may be vacuous.
  B1  the R1 graph on the plain FL2VA model (no engine node)  -> R1 != B1: the delta is applied at all (R1 != F1 is
      weaker: F1 has other conditioning). With R1 == stock S1 this also shows the output is not the base model's.
  XS1, XS2  engine runs in a server started with CF_H3_ENGINE_DEBUG_SKIP_DIRTY=1 (the first switch is not marked
      dirty)                                               -> stale_hits > 0 in both probes, the take_stats warning
      in the server log (CF_H3_ACCEPT_LOG), XS1 != R1. A later normal switch clears it: F2 == F1, stale_hits 0.
  XV1 engine run in a server with CF_H3_ENGINE_VERIFY=<stock file> and CF_H3_ENGINE_DEBUG_FLIP=<tensor>
                                                           -> verify post_bad > 0, and only that tensor; XV1 != R1.
Every run is also held to the normal expectation: stale_hits 0 and verify 0 bad (verify mode), except where a
control's env says otherwise (set the same CF_H3_ENGINE_DEBUG_* values for the driver as for the server).
Exit code 1 when an expectation fails. Pairs are compared only when one of them ran in this call.
"""
import json
import os
import tempfile
import sys
import time
import urllib.request

import torch
from safetensors.torch import load_file

URL = "http://127.0.0.1:8329"
OUT = os.environ.get("CF_H3_ACCEPT_OUT") or os.path.join(tempfile.gettempdir(), "cf-h3-accept", "latents")
PKG = os.environ.get("CF_H3_ACCEPT_PKG") or "minimax_h3_ref2va_pruned_int8_convrot.h3delta"
LOG = os.environ.get("CF_H3_ACCEPT_LOG")  # the test server's log file: checked for the stale-hit warning
SKIP_DIRTY = int(os.environ.get("CF_H3_ENGINE_DEBUG_SKIP_DIRTY") or 0)
FLIP = os.environ.get("CF_H3_ENGINE_DEBUG_FLIP") or None
STALE_WARNING = "read VRAM copies from before the last engine switch"
W, H, LEN, SEED = 512, 288, 22, 424242
SIGMAS = {"a": "1.0, 0.75, 0.4, 0.0", "b": "1, 0.75, 0.4, 0", "c": "1.00, 0.750, 0.40, 0.00"}
SWAP_LORA = "h3_character_swap_v1.5.safetensors"
PI_LORA = "minimax_pi_h3_1_5_4step_fl2va_pruned_rank_64_fp16.safetensors"
PROMPT = "A woman in a red coat walks through a sunlit market, turns to the camera and smiles."


def common(model_ref, cond_ref, latent_ref, sig, name):
    return {
        "8": {"class_type": "RandomNoise", "inputs": {"noise_seed": SEED}},
        "9": {"class_type": "KSamplerSelect", "inputs": {"sampler_name": "euler"}},
        "10": {"class_type": "ManualSigmas", "inputs": {"sigmas": SIGMAS[sig]}},
        "11": {"class_type": "BasicGuider", "inputs": {"model": model_ref, "conditioning": cond_ref}},
        "12": {"class_type": "SamplerCustomAdvanced", "inputs": {"noise": ["8", 0], "guider": ["11", 0], "sampler": ["9", 0],
                                                                "sigmas": ["10", 0], "latent_image": latent_ref}},
        "90": {"class_type": "CFH3TestSaveAV", "inputs": {"samples": ["12", 0], "name": name}},
    }


def base_nodes():
    return {
        "2": {"class_type": "ClipProjLoader", "inputs": {"clip_name": "qwen3vl_4b_int8_convrot.safetensors", "type": "auto",
                                                         "projection": "mmh3-4b-ClipProj-celeb-mlp.safetensors",
                                                         "device": "cuda:0", "mode": "streaming"}},
        "4": {"class_type": "VAELoader", "inputs": {"vae_name": "minimax_h3_video_vae_fp16.safetensors"}},
        "5": {"class_type": "VAELoader", "inputs": {"vae_name": "minimax_h3_audio_vae_fp32.safetensors"}},
    }


def p_fl2va(sig, name):
    g = base_nodes()
    g["1"] = {"class_type": "UNETLoader", "inputs": {"unet_name": "minimax_h3_fl2va_pruned_int8_convrot.safetensors", "weight_dtype": "default"}}
    g["134"] = {"class_type": "LoraLoaderModelOnly", "inputs": {"lora_name": PI_LORA, "strength_model": 1, "model": ["1", 0]}}
    model = ["134", 0] if not name.startswith("N") else ["1", 0]
    g["131"] = {"class_type": "MiniMaxH3ImageToVideo", "inputs": {"prompt": PROMPT, "width": W, "height": H, "length": LEN,
                                                                  "clip": ["2", 0], "vae": ["4", 0]}}
    g.update(common(model, ["131", 0], ["131", 1], sig, name))
    return g


def p_stock_fl(sig, name):
    """The FL2VA graph (pi LoRA @1.0, T2V cond) on the stock Ref2VA file: puts stock in the state R1 starts from."""
    g = p_fl2va(sig, name)
    del g["1"]
    g["101"] = {"class_type": "UNETLoader", "inputs": {"unet_name": "minimax_h3_ref2va_pruned_int8_convrot.safetensors", "weight_dtype": "default"}}
    g["134"]["inputs"]["model"] = ["101", 0]
    return g


def ref_loras(g, model_ref):
    """Two live LoRAs: character swap (int8 trunk lora_A/B) and pi-H3 at 0.5 (diffs on F16 AdaLN, F32 heads, a norm)."""
    g["142"] = {"class_type": "LoraLoaderModelOnly", "inputs": {"lora_name": SWAP_LORA, "strength_model": 1, "model": model_ref}}
    g["143"] = {"class_type": "LoraLoaderModelOnly", "inputs": {"lora_name": PI_LORA, "strength_model": 0.5, "model": ["142", 0]}}


def ref_cond(g):
    g["50"] = {"class_type": "LoadImage", "inputs": {"image": "cf-boy.png"}}
    g["6"] = {"class_type": "MiniMaxH3ReferenceToVideo", "inputs": {"prompt": PROMPT.replace("A woman in a red coat", "<Picture 1>"),
                                                                    "width": W, "height": H, "length": LEN, "ref_image_size": "match",
                                                                    "clip": ["2", 0], "vae": ["4", 0], "audio_vae": ["5", 0],
                                                                    "ref_images.ref_image_0": ["50", 0]}}


def p_engine(sig, name):
    g = base_nodes()
    g["1"] = {"class_type": "UNETLoader", "inputs": {"unet_name": "minimax_h3_fl2va_pruned_int8_convrot.safetensors", "weight_dtype": "default"}}
    g["30"] = {"class_type": "CreativeFieldH3Engine", "inputs": {"model": ["1", 0], "engine": "ref2va", "package": PKG}}
    ref_loras(g, ["30", 0])
    ref_cond(g)
    g.update(common(["143", 0] if not name.startswith("N") else ["30", 0], ["6", 0], ["6", 1], sig, name))
    return g


def p_base_ref(sig, name):
    """The R1 graph (same LoRAs and R2V cond) on the plain FL2VA model: what R1 would give if no delta were applied."""
    g = p_engine(sig, name)
    del g["30"]
    if name.startswith("N"):
        del g["142"], g["143"]
        g["11"]["inputs"]["model"] = ["1", 0]
    else:
        g["142"]["inputs"]["model"] = ["1", 0]
    return g


def p_stock(sig, name):
    g = base_nodes()
    g["101"] = {"class_type": "UNETLoader", "inputs": {"unet_name": "minimax_h3_ref2va_pruned_int8_convrot.safetensors", "weight_dtype": "default"}}
    ref_loras(g, ["101", 0])
    ref_cond(g)
    g.update(common(["143", 0] if not name.startswith("N") else ["101", 0], ["6", 0], ["6", 1], sig, name))
    return g


def post(path, body):
    req = urllib.request.Request(URL + path, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def get(path):
    with urllib.request.urlopen(URL + path, timeout=60) as r:
        return json.loads(r.read())


def run(name, graph):
    t0 = time.time()
    pid = post("/prompt", {"prompt": graph, "client_id": "cf-h3-engine-test"})["prompt_id"]
    while True:
        time.sleep(1)
        h = get(f"/history/{pid}")
        if pid in h and h[pid].get("status", {}).get("completed") is not None:
            st = h[pid]["status"]
            if st.get("status_str") != "success":
                raise SystemExit(f"{name} failed: {json.dumps(st)[:3000]}")
            msgs = {m[0]: m[1] for m in st.get("messages", [])}
            wall = (msgs["execution_success"]["timestamp"] - msgs["execution_start"]["timestamp"]) / 1000
            cached = msgs.get("execution_cached", {}).get("nodes", [])
            probe = json.load(open(f"{OUT}/{name}.json"))
            print(json.dumps({"run": name, "exec_s": round(wall, 2), "client_s": round(time.time() - t0, 1),
                              "cached_nodes": len(cached), **probe}), flush=True)
            return wall


def same(x, y):
    a, b = load_file(f"{OUT}/{x}.safetensors"), load_file(f"{OUT}/{y}.safetensors")
    return a.keys() == b.keys() and all(torch.equal(a[k], b[k]) for k in a)


PLAN = {"F1": (p_fl2va, "a"), "R1": (p_engine, "a"), "R2": (p_engine, "b"), "F2": (p_fl2va, "b"),
        "R3": (p_engine, "c"), "S1": (p_stock, "a"), "S2": (p_stock, "b"), "S3": (p_stock, "a"),
        "SX": (p_stock_fl, "a"), "S4": (p_stock, "a"),
        "B1": (p_base_ref, "c"),                          # control: R1's graph without the engine
        "XS1": (p_engine, "a"), "XS2": (p_engine, "b"),   # control: stale hits (server: SKIP_DIRTY=1)
        "XV1": (p_engine, "c")}                           # control: verify (server: VERIFY + FLIP)
PLAN.update({"N" + k: v for k, v in list(PLAN.items())})  # N* = same run without LoRAs

# (x, y, expected torch.equal): None = reported only. With LoRAs the stock runs depend on the prior prompt.
PAIRS = [("R2", "R1", True), ("F2", "F1", True), ("R3", "R1", True), ("S1", "R1", None), ("S2", "S1", None),
         ("S2", "R2", None), ("S3", "R1", None), ("S4", "R1", None), ("R1", "F1", False), ("R1", "B1", False),
         ("XS1", "R1", False), ("XV1", "R1", False)]
PAIRS += [("N" + x, "N" + y, True if x[0] == "S" else e) for x, y, e in PAIRS]  # no LoRAs: stock == engine


def core(name):
    return name[1:] if name.startswith("N") and name[1:] in PLAN else name


def expectations(ran):
    """[(what, ok or None, details)] for every check that applies to the runs of this call."""
    out = []
    for name in ran:
        p = json.load(open(f"{OUT}/{name}.json"))
        st, vf = p.get("h3_stats"), p.get("h3_verify")
        if st is not None:
            stale = st["stale_hits"]
            want = core(name) in ("XS1", "XS2") and SKIP_DIRTY
            out.append((f"{name} stale_hits {'> 0 (control)' if want else '== 0'}", (stale > 0) == bool(want),
                        {"stale_hits": stale, "stale_examples": p.get("h3_stale_examples")}))
        if vf is not None:
            bad = sorted({b.split(":")[0] for b in vf["bad"]})
            if core(name) == "XV1" and FLIP:
                ok = vf["post_bad"] > 0 and vf["pre_bad"] == 0 and bad == [FLIP]
                out.append((f"{name} verify post_bad > 0, only {FLIP} (control)", ok, vf))
            elif FLIP:  # cumulative counts: earlier transforms of the flipped tensor may already be counted
                out.append((f"{name} verify bad only {FLIP}", vf["pre_bad"] == 0 and set(bad) <= {FLIP}, vf))
            else:
                out.append((f"{name} verify 0 bad", vf["post_bad"] == 0 and vf["pre_bad"] == 0, vf))
            if core(name)[0] in "RX":
                out.append((f"{name} verify checked > 0", vf["checked"] > 0, {"checked": vf["checked"]}))
    for x, y, e in PAIRS:
        if (x in ran or y in ran) and all(os.path.exists(f"{OUT}/{z}.safetensors") for z in (x, y)):
            got = same(x, y)
            out.append((f"{x} {'==' if e is not False else '!='} {y}", None if e is None else got == e,
                        {"torch_equal": got}))
    if LOG:
        with open(LOG, encoding="utf-8", errors="replace") as f:
            warned = STALE_WARNING in f.read()
        want = bool(SKIP_DIRTY) and any(core(n) in ("XS1", "XS2") for n in ran)
        out.append((f"server log {'has' if want else 'has no'} the stale-hit warning", warned == want, {"log": LOG}))
    return out


def main(which):
    for name in which:
        fn, sig = PLAN[name]
        run(name, fn(sig, name))
    failed = []
    for what, ok, details in expectations(which):
        print(json.dumps({"check": what, "ok": ok, **details}), flush=True)
        if ok is False:
            failed.append(what)
    print(json.dumps({"summary": {"runs": which, "failed": failed}}), flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1].split(",") if len(sys.argv) > 1 else ["F1", "R1", "R2", "F2", "R3", "S1", "S2"]))
