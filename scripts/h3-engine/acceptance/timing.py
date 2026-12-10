"""Switch timing: one prompt holds all three branches (FL2VA, Ref2VA via engine, stock Ref2VA), so ComfyUI keeps
every loader / conditioning output cached and a timed run is only model (re)load + 3 sampling steps. Only the
wanted branch has a save node. No LoRAs (bit-identity with LoRAs is covered by driver.py).
usage: timing.py RUN[,RUN...]   runs: F (FL2VA), R (Ref2VA via engine), S (stock Ref2VA); a digit suffix = repeat
"""
import json
import sys
import time

sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.abspath(__file__)))
import driver as d  # noqa: E402

SIG = ["1.0, 0.75, 0.4, 0.0", "1, 0.75, 0.4, 0", "1.00, 0.750, 0.40, 0.00", "1.0, 0.750, 0.4, 0.0", "1.00, 0.75, 0.4, 0",
       "1, 0.750, 0.40, 0", "1.0, 0.75, 0.40, 0.0", "1.000, 0.75, 0.4, 0.0", "1, 0.75, 0.4, 0.00", "1.0, 0.7500, 0.4, 0"]


def graph(branch, k, name):
    g = d.base_nodes()
    g["1"] = {"class_type": "UNETLoader", "inputs": {"unet_name": "minimax_h3_fl2va_pruned_int8_convrot.safetensors", "weight_dtype": "default"}}
    g["101"] = {"class_type": "UNETLoader", "inputs": {"unet_name": "minimax_h3_ref2va_pruned_int8_convrot.safetensors", "weight_dtype": "default"}}
    g["30"] = {"class_type": "CreativeFieldH3Engine", "inputs": {"model": ["1", 0], "engine": "ref2va", "package": d.PKG}}
    g["131"] = {"class_type": "MiniMaxH3ImageToVideo", "inputs": {"prompt": d.PROMPT, "width": d.W, "height": d.H, "length": d.LEN,
                                                                  "clip": ["2", 0], "vae": ["4", 0]}}
    d.ref_cond(g)
    g["8"] = {"class_type": "RandomNoise", "inputs": {"noise_seed": d.SEED}}
    g["9"] = {"class_type": "KSamplerSelect", "inputs": {"sampler_name": "euler"}}
    model, cond = {"F": (["1", 0], "131"), "R": (["30", 0], "6"), "S": (["101", 0], "6")}[branch]
    g["10"] = {"class_type": "ManualSigmas", "inputs": {"sigmas": SIG[k]}}
    g["11"] = {"class_type": "BasicGuider", "inputs": {"model": model, "conditioning": [cond, 0]}}
    g["12"] = {"class_type": "SamplerCustomAdvanced", "inputs": {"noise": ["8", 0], "guider": ["11", 0], "sampler": ["9", 0],
                                                                "sigmas": ["10", 0], "latent_image": [cond, 1]}}
    g["90"] = {"class_type": "CFH3TestSaveAV", "inputs": {"samples": ["12", 0], "name": name}}
    return g


if __name__ == "__main__":
    for i, run in enumerate(sys.argv[1].split(",")):
        d.run(run, graph(run[0], i % len(SIG), run))
        time.sleep(1)
