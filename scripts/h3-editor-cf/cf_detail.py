"""The Detail pass in the Film Studio (CONVE-2707: one product, one pipeline). Faces, logos and text are too small in a
render to come out right; the pass tracks them, enlarges them into one canvas, redraws it and pastes it back
(, 2500, 2503). Create Video and the Film Studio read the SAME definition:
scripts/detail-pass/segment.api.json, deployed beside its custom nodes (custom_nodes/creativefield_detail_pass).

segment(bind, prompt, seed) gives the nodes, a link ["$name", 0] bound to the caller's node, exactly as detailSegment()
in src/capabilities/hyperflow-quality.ts does.
"""
import copy
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
PLACES = (
    os.path.join(HERE, "..", "creativefield_detail_pass", "segment.api.json"),        # beside the editor on the worker
    os.path.join(HERE, "..", "detail-pass", "segment.api.json"),                       # in the repository
)
NEEDS = ("frames", "reference", "model", "clip", "vae", "audio_vae", "sampler")


_TPL_CACHE = {}


def template():
    for path in PLACES:
        try:
            mtime = os.stat(path).st_mtime_ns
        except OSError:
            continue
        hit = _TPL_CACHE.get(path)
        if hit and hit[0] == mtime:
            return hit[1]
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        _TPL_CACHE[path] = (mtime, data)
        return data
    raise FileNotFoundError("the Detail pass definition (creativefield_detail_pass/segment.api.json) is not installed")


def segment(bind, prompt, seed):
    missing = [k for k in NEEDS if k not in bind]
    if missing:
        raise ValueError("the Detail pass needs " + ", ".join(missing))

    def fill(value):
        if isinstance(value, list) and len(value) == 2 and isinstance(value[0], str) and value[0].startswith("$"):
            return [bind[value[0][1:]], value[1]]
        if value == "$seed":
            return int(seed)
        if isinstance(value, str) and value.startswith("$prompt"):
            return prompt + value[len("$prompt"):]
        return value

    return {key: {"class_type": node["class_type"], "inputs": {k: fill(copy.deepcopy(v)) for k, v in node["inputs"].items()}}
            for key, node in template().items() if not key.startswith("_")}


def apply(graph, quality):
    """A Film Studio final with the Detail pass after its decode. Its letter reference, in order:
    - the shot's start still (the Create Video case, with its frame-0 anchor);
    - one pictured person: that person's cast picture laid out where the person stands in the first frame
      (CreativeFieldReferenceLayout), without the anchor, whose crops would not line up with the clip;
    - otherwise the clip's own first frame: the pass only sharpens.
    Drafts and upscales are left alone. Returns the graph (changed in place)."""
    if quality != "final" or "18" not in graph or any(k.startswith("detail:") for k in graph):
        return graph
    if not all(k in graph for k in ("1", "2", "3", "4", "11", "14")):
        return graph
    frames = graph["18"]["inputs"]["images"][0]
    encodes = {k: n for k, n in graph.items() if n.get("class_type") == "BExplainsH3EncodeImages"}
    roles = {n["inputs"]["refpack"][0]: n["inputs"].get("role") for n in graph.values()
             if n.get("class_type") == "BExplainsAddRefPack" and isinstance(n["inputs"].get("refpack"), list)}
    start = next((n["inputs"]["images"][0] for n in encodes.values() if n["inputs"].get("name") == "first frame"), None)
    people = [n["inputs"]["images"][0] for k, n in encodes.items() if roles.get(k) == "character"]
    prompt = str((graph.get("10") or {}).get("inputs", {}).get("prompt") or "")
    seed = graph["14"]["inputs"].get("noise_seed", 0)
    bind = {"frames": frames, "reference": start or frames, "model": "1", "clip": "2", "vae": "3", "audio_vae": "4", "sampler": "11"}
    graph.update(segment(bind, prompt, seed))
    if not start:
        if len(people) == 1:
            graph.update({
                "detail:ptext": {"class_type": "CLIPTextEncode", "inputs": {"text": "person", "clip": ["detail:sam", 1]}},
                "detail:ptrack": {"class_type": "SAM3_VideoTrack", "inputs": {"images": ["detail:small", 0], "model": ["detail:sam", 0],
                                                                              "detection_threshold": 0.3, "max_objects": 1, "detect_interval": 1,
                                                                              "conditioning": ["detail:ptext", 0]}},
                "detail:pmask": {"class_type": "SAM3_TrackToMask", "inputs": {"track_data": ["detail:ptrack", 0], "object_indices": ""}},
                "detail:layout": {"class_type": "CreativeFieldReferenceLayout", "inputs": {"frames": [frames, 0], "mask": ["detail:pmask", 0],
                                                                                          "picture": [people[0], 0]}},
            })
            graph["detail:box"]["inputs"]["reference"] = ["detail:layout", 0]
        graph["detail:sample"]["inputs"]["positive"] = ["detail:cond", 0]
        graph.pop("detail:anchor")
    graph["18"]["inputs"]["images"] = [template().get("_output", "detail:paste"), 0]
    return graph
