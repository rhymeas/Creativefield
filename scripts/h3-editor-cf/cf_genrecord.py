"""Every generation keeps its data (user 2026-11-27): "deswegen ist es wichtig dass wir alle daten zu generierungen
behalten und mitliefern, selbst wenn sie dupliziert werden". We could not say what the approved v7 shots were made
from, because neither the texts sent to the models nor the graphs were kept.

A render writes <clip>_<take>.gen.json beside its video in the project's clips folder. That file holds the complete
graph ComfyUI received, every text sent to a model, every picture file that went in, the seed, the models, the
project's style and colour card, and the clip's fields at that moment. The take itself also carries the record's
file name and the main text, so the record survives when the project is copied, and the sidecar survives when the
clip is copied.
"""
import copy
import json
import os
import time

VERSION = 1
TEXT_KEYS = ("prompt", "text", "positive", "negative", "system_prompt", "sigmas")
FILE_KEYS = ("image", "file", "video", "audio", "lora_name", "unet_name", "ckpt_name", "vae_name", "clip_name")


def texts(graph):
    """Every text input in the graph: node id, class and the input's name, longest first."""
    found = []
    for key, node in (graph or {}).items():
        for name, value in (node.get("inputs") or {}).items():
            if isinstance(value, str) and (name in TEXT_KEYS or len(value) > 80):
                found.append({"node": key, "class": node.get("class_type"), "input": name, "value": value})
    return sorted(found, key=lambda t: -len(t["value"]))


def files(graph):
    """Every file the graph reads: pictures, clips, sounds, model weights."""
    out = []
    for key, node in (graph or {}).items():
        for name, value in (node.get("inputs") or {}).items():
            if name in FILE_KEYS and isinstance(value, str) and value:
                out.append({"node": key, "class": node.get("class_type"), "input": name, "value": value})
    return out


def record(project, folder, job, graph, clip=None):
    """Write the take's record beside its video. Returns what the take keeps: the record's name and the main text."""
    name = "%s_%s.gen.json" % (job["clip"], job["take"])
    said = texts(graph)
    data = {
        "creativefield_generation": VERSION,
        "time": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "project": project.get("name"),
        "style": project.get("style"),
        "colour_card": copy.deepcopy(project.get("cf_colour")),
        "clip": {k: copy.deepcopy(v) for k, v in (clip or {}).items() if k not in ("takes",)},
        "job": {k: copy.deepcopy(v) for k, v in job.items() if k != "gen"},
        "texts": said,
        "files": files(graph),
        "graph": graph,
    }
    clips = os.path.join(folder, "clips")
    try:
        os.makedirs(clips, exist_ok=True)
        with open(os.path.join(clips, name), "w", encoding="utf-8") as out:
            json.dump(data, out, indent=1, ensure_ascii=False)
    except OSError:
        name = None   # a full or read-only disk must not stop the render; the take still keeps the text
    return {"file": name, "prompt": said[0]["value"] if said else ""}
