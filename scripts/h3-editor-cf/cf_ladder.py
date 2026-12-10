"""The one video ladder in the Film Studio (, user 2026-12-05: "holistisch, dass ist alles das gleiche, damit
wir es nicht wieder an mehreren orten anpassen muessen").

Every number comes from native-workflows/video-tiers.json, the file Create Video, the chat and Canvas read
(src/capabilities/finish-size.ts, video-tiers.ts). apply.py copies it beside the editor; the repository copy is the
fallback for tests. Nothing here may write a size or a sigma of its own.

    Draft 480p   the ladder's draft pixels at the project's shape (832x480 at 16:9), drawn straight
    2K           that draft drawn again: its latent enlarged to the ladder's long side and redrawn over its sigmas;
                 Render final does it from the draft's kept latent (cf_fromdraft), a fresh final samples the draft's
                 size with the same steps first
    4K           the 2K final through the ladder's upscale step (the app's fast upscale pack)

The ladder also has 1080p (that 2K redraw scaled down) and draws 2K natively on engines that proved it (pi-H3,
video-tiers.json native). The Film Studio's engines have no native 2K yet, so its 2K is the ladder's fallback, the
redraw above; it keeps that 2K as the master and its export makes the delivery size.
"""
import json
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))
PLACES = (os.path.join(HERE, "editor", "cf-workflows", "video-tiers.json"),       # beside the editor
          os.path.join(HERE, "..", "..", "native-workflows", "video-tiers.json"))   # in the repository
SHAPES = {"16:9": (16, 9), "9:16": (9, 16), "1:1": (1, 1)}


def _load():
    for path in PLACES:
        if os.path.exists(path):
            with open(path, encoding="utf-8") as handle:
                return json.load(handle)
    raise RuntimeError("video-tiers.json is missing beside the editor; run scripts/h3-editor-cf/apply.py again")


LADDER = _load()
GRID = int(LADDER["grid"])
DRAFT_PIXELS = int(LADDER["draft"]["pixels"])
DRAFT_STEPS = int(LADDER["draft"]["steps"])        # how a HyperFlow draft samples, the app's too
DRAFT_SAMPLER = LADDER["draft"]["sampler"]
REDRAW_LONG_SIDE = int(LADDER["redraw"]["long_side"])
REDRAW_SIGMAS = str(LADDER["redraw"]["sigmas"])
TIERS = {tier["id"]: tier for tier in LADDER["tiers"]}
TEXT_ENCODER = LADDER["text_encoder"]      # {"class_type", "clip_name", "type"}: the one H3 text model


def _grid(value):
    """Nearest multiple of the grid, halves up, as JavaScript's Math.round does in finish-size.ts."""
    return GRID * int(math.floor(value / GRID + 0.5))


def draft_size(width, height):
    """The draft's size for a picture of this shape: the ladder's pixels, each side on the grid."""
    ratio = float(width) / height
    return _grid(math.sqrt(DRAFT_PIXELS * ratio)), _grid(math.sqrt(DRAFT_PIXELS / ratio))


def redraw_size(width, height):
    """The 2K size a draft of this size is drawn again at: the ladder's long side, the other side on the grid."""
    scale = float(REDRAW_LONG_SIDE) / max(width, height)
    return _grid(width * scale), _grid(height * scale)


def shape_draft(shape):
    """The draft size of a project format ("16:9", "9:16", "1:1")."""
    return draft_size(*SHAPES.get(shape, SHAPES["16:9"]))


def shape_final(shape):
    """The 2K size of a project format."""
    return redraw_size(*shape_draft(shape))


def first_sigma():
    """Where the redraw starts: a final's first pass above it is the draft's, so the final is the draft redrawn."""
    return float(REDRAW_SIGMAS.split(",")[0])


def adopt(formats, size_choices, profiles, qualities, draft_name):
    """Puts the ladder into the editor's own tables (one hook in project.py, after its profiles):
    a final comes out at the 2K size, every family redraws over the ladder's sigmas, the realism LoRA joins only in
    the redraw (so a fresh final's first pass is its draft's), HyperFlow samples the ladder's draft steps and sampler
    (the ladder's draft takes the final's steps, project.py hook), and the size menus offer the ladder alone. Older
    projects that chose another size fall back to these (project.size_name). The draft size of old takes without a
    recorded size (formats[...]["draft"], ["final"]) is left as it was, so they still measure right."""
    for shape in formats:
        formats[shape]["refine"] = shape_final(shape)
    size_choices["draft"] = (draft_name,)
    size_choices["final"] = ("full",)
    for profile in profiles.values():
        profile["refine_sigmas"] = REDRAW_SIGMAS
    if "hyperflow" in profiles:
        profiles["hyperflow"]["steps"]["final"] = DRAFT_STEPS
        profiles["hyperflow"]["sampler"] = DRAFT_SAMPLER
    if qualities.get("final", {}).get("lora"):
        qualities["final"]["lora_start_sigma"] = first_sigma()


def adopt_encoder(model_choices, projection_order):
    """Puts the one H3 text model first for clip renders (one hook in project.py, after its PROJECTION_ORDER): its file
    heads MODEL_CHOICES["clip"], so text_encoder_node loads it with ComfyUI's CLIPLoader, as every app template does. A machine without it takes the next file of h3-text-encoders.json, which the list already holds; a
    project that names its own encoder keeps it (project_models). A projection, when the ladder names one, heads the
    projection order; without one the editor's order stays (it only serves a small encoder a project names itself)."""
    name = TEXT_ENCODER["clip_name"]
    model_choices["clip"] = [name] + [n for n in model_choices["clip"] if n != name]
    projection = TEXT_ENCODER.get("projection")
    if projection:
        projection_order[:] = [projection] + [p for p in projection_order if p != projection]


# 4K: the ladder's upscale step, the same pack Create Video adds (src/capabilities/video-tiers.ts tierUpscaleStep):
# among the packs whose finish role is an upscale with the tier's option, the best ranked one this worker can run, at
# the tier's scale or the nearest the pack offers above it. Its template and settings are the app's own; only its
# video input becomes the take's frames and sound, and its save goes beside the take.
PACK_ROOTS = (os.path.join(HERE, "editor", "cf-workflows"), os.path.join(HERE, "..", "..", "native-workflows"))


_PACK_JSON_CACHE = {}


def _load_json_cached(path):
    mtime = os.stat(path).st_mtime_ns
    hit = _PACK_JSON_CACHE.get(path)
    if hit and hit[0] == mtime:
        return hit[1]
    with open(path, encoding="utf-8-sig") as handle:
        data = json.load(handle)
    _PACK_JSON_CACHE[path] = (mtime, data)
    return data


def upscale_packs():
    """Every pack with an upscale finish role: (manifest, template), from beside the editor, else the repository."""
    for root in PACK_ROOTS:
        if not os.path.isdir(root):
            continue
        found = []
        for name in sorted(os.listdir(root)):
            manifest_path, template_path = (os.path.join(root, name, file) for file in ("manifest.json", "template.api.json"))
            if not (os.path.exists(manifest_path) and os.path.exists(template_path)):
                continue
            manifest = _load_json_cached(manifest_path)
            role = manifest.get("role") or {}
            if role.get("tool") == "upscale" and role.get("task") == "upscale":
                found.append((manifest, _load_json_cached(template_path)))
        if found:
            return found
    return []


def upscale_step(classes=None, tier_id="4k"):
    """The tier's upscale step: {"pack", "manifest", "template", "controls"}, or None when no pack can run here.
    classes, when given, is the set of node classes this ComfyUI has; a pack needing another is not ready."""
    wanted = (TIERS.get(tier_id) or {}).get("upscale")
    if not wanted:
        return None
    ready = [(m, t) for m, t in upscale_packs() if m["role"].get("option") == wanted["option"]
             and (classes is None or all(node.get("class_type") in classes for node in t.values()))]
    if not ready:
        return None
    manifest, template = min(ready, key=lambda pair: pair[0]["role"].get("rank", 99))
    allowed = sorted(float(v) for v in next((c.get("options") or [] for c in manifest["controls"] if c["id"] == "scale"), []))
    scale = next((v for v in allowed if v >= wanted["scale"]), allowed[-1] if allowed else float(wanted["scale"]))
    controls = {c["id"]: c["default"] for c in manifest["controls"] if "default" in c}
    controls.update(manifest["role"].get("controls") or {}, scale=scale)
    return {"pack": manifest["id"], "manifest": manifest, "template": template, "controls": controls}


def upscale_graph(step, clip_file, prefix, fps, save_id="19"):
    """The pack's own graph for one take: its video input fed by the take's frames and sound, saved at prefix by node
    save_id (the editor reads a render's file from node 19)."""
    graph = json.loads(json.dumps(step["template"]))
    for node in graph.values():
        node.pop("_meta", None)
    graph["cf_load"] = {"class_type": "H3LoadClip", "inputs": {"file": clip_file, "first": 0, "last": 0}}
    for port in step["manifest"]["inputs"]:
        if port.get("type") == "video" and port.get("binding"):
            graph[port["binding"]["node"]] = {"class_type": "CreateVideo", "inputs": {
                "images": ["cf_load", 0], "audio": ["cf_load", 1], "fps": float(fps)}}
    for control in step["manifest"]["controls"]:
        binding = control.get("binding")
        if binding and control["id"] in step["controls"] and binding["node"] in graph:
            graph[binding["node"]]["inputs"][binding["field"]] = step["controls"][control["id"]]
    saves = [key for key, node in graph.items() if node["class_type"] == "SaveVideo"]
    if len(saves) != 1 or (save_id in graph and save_id not in saves):
        raise ValueError("%s has no single Save Video node the editor can read" % step["pack"])
    graph[save_id] = dict(graph.pop(saves[0]))
    graph[save_id]["inputs"]["filename_prefix"] = prefix
    return graph
