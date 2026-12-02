"""Experiment round 1 (user 2026-11-27: experimenting for consistency, but one thing at a time): how the blockout
enters the first frame. Everything else is fixed: the master wheelhouse and the cast sheets as references, the set
words, the storm block, the colour card, seed 4242, MiniMax H3 Image at 4 MP.

  A  blob map as Picture 1 (keyframes_from_blockout.py, already in keyframes3)
  B  the blockout as a noisy start: encoded and sampled from sigma 0.85, not shown as a reference
  C  no picture of the blockout at all: its camera and frame positions written as words

    python scripts/blockout/experiment_round1.py B|C <blockout folder> <out folder> SH030 SH066 SH069
"""
import json
import os
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))
import keyframes_from_blockout as kf  # noqa: E402  the same shots, sets, storm block, roles and upload

NAMES = {"lamp_shade": "the black desk lamp", "wheel": "the wooden ship's wheel", "bow_ramp": "the raised steel bow ramp"}


def frame_words(facts):
    """The blockout's camera and where things sit in its frame, as words."""
    tilt = facts["tilt"]
    look = "level" if abs(tilt) < 5 else ("tilted %d degrees down" % -tilt if tilt < 0 else "tilted %d degrees up" % tilt)
    words = ["CAMERA: %.1f m above the floor, %d mm lens, %s." % (facts["camera_height"], facts["lens"], look)]
    for t in facts["things"]:
        if t["distance"] > 25 and t["name"] in ("lamp_shade", "wheel"):
            continue
        who = NAMES.get(t["name"]) or t["name"].split("_")[0].capitalize() + ("'s face" if t["name"].endswith("face") else "")
        side = "left third" if t["x"] < 0.33 else "centre" if t["x"] < 0.66 else "right third"
        height = "upper part" if t["y"] > 0.66 else "middle" if t["y"] > 0.33 else "lower part"
        near = "near the camera" if t["distance"] < 2.5 else "a few metres away" if t["distance"] < 8 else "far away"
        words.append("%s: in the %s of the frame, %s height, %s." % (who[0].upper() + who[1:], side, height, near))
    return " ".join(words)


def run(variant, shot, blockout, out, seed=4242, start=0.85):
    action, who, place = kf.SHOTS[shot]
    project = json.load(urllib.request.urlopen(kf.HOST + "/h3take/api/project/" + kf.PROJECT))
    look = kf.cf_colour.style(project, None)
    refs = [(f if ("/" in f or os.sep in f) else kf.ASSETS + f, n, d) for n, f, d in who if not (os.environ.get("NO_MASTER") and n == "the master wheelhouse")][:4]

    def role(i, n, d):
        if n == "the master wheelhouse":
            return "<Picture %d> is this exact wheelhouse: keep its console, instruments, wheel, lamp, window frames, walls and colours exactly, seen from this shot's camera. " % i
        if n == "the ferry":
            return "<Picture %d> gives only the ferry's design, never its framing. " % i
        return "<Picture %d> gives only %s's identity, face, hair and clothes, never pose or framing. " % (i, n)
    roles = "".join(role(i + 1, n, d) for i, (_, n, d) in enumerate(refs))
    facts = json.load(open(os.path.join(blockout, shot + ".json"))) if variant == "C" else None
    prompt = roles + kf.SETS[place] + action + " " + (frame_words(facts) + " " if facts else "") + \
        kf.ATMOS["inside" if place == "wheelhouse" else "outside"] + look + "."
    g = json.load(open(os.path.join(kf.WF, "template.api.json")))
    g["5"]["inputs"]["prompt"] = prompt
    g["1"]["inputs"].update({"aspect_ratio": "16:9 (Widescreen)", "megapixels": 4})
    g["7"]["inputs"]["noise_seed"] = g["7y"]["inputs"]["noise_seed"] = seed
    for i, node in enumerate(("10", "11", "12", "13")):
        if i < len(refs):
            g[node]["inputs"]["image"] = kf.upload(refs[i][0], "%s_%s_%d.png" % (shot, variant, i))
        else:
            g.pop(node)
            g["5"]["inputs"].pop("images.image_%d" % (i + 1))
    if variant == "B":
        g["900"] = {"class_type": "LoadImage", "inputs": {"image": kf.upload(os.path.join(blockout, shot + ".png"), shot + "_B_start.png")}}
        g["901"] = {"class_type": "ImageScale", "inputs": {"image": ["900", 0], "upscale_method": "lanczos", "width": ["1", 0], "height": ["1", 1], "crop": "center"}}
        g["902"] = {"class_type": "VAEEncode", "inputs": {"pixels": ["901", 0], "vae": ["4", 0]}}
        g["7x"]["inputs"]["latent_image"] = ["902", 0]
        # first pass from `start` to 0.8875 (the original split point), then the original second pass
        g["7s1"]["inputs"]["sigmas"] = "%s, 0.8875485062599182" % start
        g["7s2"]["inputs"]["sigmas"] = "0.8875485062599182, 0.75, 0.5327739119529724, 0.23200887441635132, 0"
    tag = (variant if variant != "B" or start == 0.85 else "B%02d" % round(start * 100)) + ("_nomaster" if os.environ.get("NO_MASTER") else "")
    g["9"]["inputs"]["filename_prefix"] = "cf_exp/%s_%s" % (shot, tag)
    pid = json.loads(urllib.request.urlopen(urllib.request.Request(kf.HOST + "/prompt", json.dumps({"prompt": g}).encode(), {"Content-Type": "application/json"})).read())["prompt_id"]
    t0 = time.time()
    while True:
        time.sleep(2)
        h = json.loads(urllib.request.urlopen(kf.HOST + "/history/" + pid).read()).get(pid)
        if h and h.get("outputs", {}).get("9"):
            im = h["outputs"]["9"]["images"][0]
            dst = os.path.join(out, "%s_%s.png" % (shot, tag))
            open(dst, "wb").write(open(kf.WORKER_DIR + "output/" + im["subfolder"] + "/" + im["filename"], "rb").read())
            json.dump({"prompt": prompt, "refs": [r[1] for r in refs]}, open(dst[:-4] + ".json", "w"), indent=1)
            return round(time.time() - t0)
        if h and h.get("status", {}).get("status_str") == "error":
            raise SystemExit(json.dumps(h["status"])[:900])


if __name__ == "__main__":
    variant, blockout, out = sys.argv[1], sys.argv[2], sys.argv[3]
    os.makedirs(out, exist_ok=True)
    starts = [float(x) for x in os.environ.get("STARTS", "0.85").split(",")]
    for shot in sys.argv[4:]:
        for start in starts:
            print(variant, shot, start, run(variant, shot, blockout, out, start=start), "s", flush=True)
