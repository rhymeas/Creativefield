"""CreativeField routes for the H3 Editor: upload a .cube LUT, house looks, match every clip to a reference shot,
and Finish (match, look, soft finish, film detail and grain in one click).

Registered beside the editor's own routes by a hook in editor_api.py (scripts/h3-editor-cf/apply.py).
The editor module is imported when a request comes in, not at load time: editor_api imports this module.
"""
import asyncio
import copy
import json
import os

from aiohttp import web

from . import cf_colour
from . import cf_gpu
from . import cf_interpret
from . import cf_grade
from . import cf_looks
from . import cf_nle
from . import cf_packs
from . import cf_region
from . import cf_scorecache
from . import cf_sfx
from . import cf_studio
from . import cf_v2

_STATS_CACHE = cf_scorecache.Store("grade_stats")

ROUTES = (
    ("POST", "/h3take/api/project/{name}/lut", "upload_lut"),
    ("POST", "/h3take/api/project/{name}/match_grade", "match_grade"),
    ("POST", "/h3take/api/project/{name}/house_look", "house_look"),
    ("POST", "/h3take/api/project/{name}/finish", "finish"),
    ("POST", "/h3take/api/project/{name}/export_nle", "export_nle"),
    ("POST", "/h3take/api/project/{name}/grade_preview", "grade_preview"),
    ("POST", "/h3take/api/project/{name}/open_exports", "open_exports"),
    ("GET", "/h3take/api/ref-packs", "ref_packs"),
    ("POST", "/h3take/api/ref-packs/save", "save_ref_pack"),
    ("POST", "/h3take/api/ref-packs/remove", "remove_ref_pack"),
    ("POST", "/h3take/api/project/{name}/render_notes", "render_notes"),
    ("GET", "/h3take/api/gpu", "gpu"),
    ("POST", "/h3take/api/gpu", "gpu_change"),
    ("POST", "/h3take/api/project/{name}/interpret", "interpret"),
    ("POST", "/h3take/api/project/{name}/clip_sfx", "clip_sfx"),
    ("GET", "/h3take/api/thumb", "thumb"),
)
HANDLERS = ("upload_lut", "match_grade", "house_look", "finish", "export_nle", "grade_preview", "open_exports",
            "ref_packs", "save_ref_pack", "remove_ref_pack", "render_notes", "gpu", "gpu_change", "interpret", "clip_sfx", "thumb")
SAMPLES = (0.2, 0.5, 0.8)    # where in each clip's part on the timeline its colours are measured
SAMPLE_WIDTH = 96


def _api():
    from . import editor_api
    return editor_api


async def upload_lut(request):
    """Keep a 3D .cube LUT with the project. Returns the asset, as set_grade's look takes it, and its size."""
    api = _api()
    form = await request.post()
    part = form.get("file")
    if part is None or not hasattr(part, "file"):
        return api.refused("choose a .cube LUT to upload")
    if os.path.splitext(part.filename or "")[1].lower() != ".cube":
        return api.refused("use a 3D LUT in the .cube format")
    text = part.file.read().decode("utf-8", errors="replace")
    try:
        size, _ = cf_grade.read_cube(text)
    except ValueError as error:
        return api.refused(str(error))
    target, asset = api.asset_target(request.match_info["name"], ".cube")
    with open(target, "w", encoding="utf-8") as f:
        f.write(text)
    return web.json_response(dict(asset, size=size, name=os.path.splitext(os.path.basename(part.filename))[0][:60]))


async def _clip_stats(api, store, clip, item):
    """Lab mean and spread of a clip, from three small frames inside the part the timeline shows (cached + single ffmpeg)."""
    take = store.active_take(clip)
    source = api.output_path(take.get("subfolder"), take["file"])
    first, last = int(item["in"]), int(item["out"])
    try:
        mtime = os.stat(source).st_mtime_ns
    except OSError:
        mtime = 0
    cache_key = ("stats", source, mtime, first, last)
    hit = _STATS_CACHE.get(cache_key)
    if hit is not None:
        return hit
    args = ["ffmpeg", "-v", "error"]
    for share in SAMPLES:
        second = (first + (last - first) * share) / float(store.FPS)
        args += ["-ss", "%.3f" % second, "-i", source]
    args += ["-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0,scale=%d:-2" % SAMPLE_WIDTH,
             "-frames:v", "3", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    raw = await api.run_bytes(args)
    result = cf_grade.stats(cf_grade.np.frombuffer(raw, dtype=cf_grade.np.uint8).reshape(-1, 3))
    _STATS_CACHE[cache_key] = result
    return result


async def _measure(api, store, data, keep=None):
    """(shown, measured): bounded concurrent Lab stats across clips."""
    clips = {c["id"]: c for c in data.get("clips", [])}
    shown = {}
    for item in sorted(data.get("timeline", []), key=lambda i: i["start"]):
        own = clips[item["clip"]].get("grade") or {}
        if item["clip"] not in shown and store.active_take(clips[item["clip"]]) and (not own.get("skip_match") or item["clip"] == keep):
            shown[item["clip"]] = item
    sem = asyncio.Semaphore(min(8, os.cpu_count() or 4))

    async def measure_one(clip_id, item):
        async with sem:
            try:
                return clip_id, await _clip_stats(api, store, clips[clip_id], item)
            except (web.HTTPException, ValueError):
                return clip_id, None

    results = await asyncio.gather(*(measure_one(cid, it) for cid, it in shown.items()))
    measured = {cid: val for cid, val in results if val is not None}
    return shown, measured


def _match_luts(api, store, folder, data, measured, reference, strength, colour=1.0, spread=(0.5, 2.0)):
    """{clip: asset}: a match LUT for every measured clip but the reference, kept in the project's assets. colour is
    how much of the reference's colour each clip takes, spread how far contrast and saturation may shrink and grow
    (cf_grade.match_cube); lightness follows strength."""
    clips = {c["id"]: c for c in data.get("clips", [])}
    directory = os.path.join(api.root(), folder, "assets")
    os.makedirs(directory, exist_ok=True)
    luts = {}
    for clip_id, values in measured.items():
        if clip_id == reference:
            continue
        name = cf_grade.cube_name(clip_id, reference, strength, store.active_take(clips[clip_id])["id"], colour, spread[1], spread[0])
        path = os.path.join(directory, name)
        if not os.path.exists(path):
            with open(path, "w", encoding="utf-8") as f:
                f.write(cf_grade.match_cube(values, measured[reference], float(strength), colour=colour, spread_min=spread[0], spread_max=spread[1]))
        # The takes it was measured on: a new take of the clip or of the reference makes it stale (cf_grade.settings).
        luts[clip_id] = {"file": name, "subfolder": "%s/%s/assets" % (store.ROOT, folder),
                         "take": store.active_take(clips[clip_id])["id"], "reference_take": store.active_take(clips[reference])["id"]}
    return luts


async def _commit_grade(api, folder, fields, reference, luts, client, source):
    """set_grade fields and the clips' match LUTs in one revision."""
    async with api.lock(folder):
        work = copy.deepcopy(api.read_project(folder))
        cf_grade.apply_op(work, {"op": "set_grade", "fields": fields}, None)
        for clip in work.get("clips", []):
            if clip["id"] in luts or clip["id"] == reference:
                grade = dict(clip.get("grade") or {})
                grade.pop("match_lut", None)
                if clip["id"] in luts:
                    grade["match_lut"] = luts[clip["id"]]
                clip["grade"] = grade
        api.commit(folder, work, source, client)
    return work


async def match_grade(request):
    """{reference: clip, strength: 0..1}: give every other clip on the timeline a LUT that matches the reference's
    colours and values. One revision; set_grade with match null turns it off again."""
    api, store = _api(), _api().store
    if cf_grade.np is None:
        return api.refused("matching needs numpy in the worker")
    folder = store.slug(request.match_info["name"])
    body = await request.json()
    data = api.read_project(folder)
    clips = {c["id"]: c for c in data.get("clips", [])}
    reference = body.get("reference")
    if reference not in clips:
        return api.refused("reference is a clip of this project")
    strength = body.get("strength", 0.8)
    if isinstance(strength, bool) or not isinstance(strength, (int, float)) or not 0 <= strength <= 1:
        return api.refused("strength is a number from 0 to 1")
    shown, measured = await _measure(api, store, data, reference)
    if reference not in shown:
        return api.refused("the reference clip has to be on the timeline with a take")
    if reference not in measured:
        return api.refused("the reference clip's file could not be read")
    luts = _match_luts(api, store, folder, data, measured, reference, strength)
    work = await _commit_grade(api, folder, {"match": {"reference": reference, "strength": strength}}, reference, luts,
                               body.get("client"), "match grade")
    return web.json_response({"reference": reference, "strength": strength, "matched": len(luts),
                              "skipped": len(shown) - len(measured), "revision": work.get("revision", 0)})


def _house_look(api, store, folder, name):
    """A house look (cf_looks) kept with the project, as set_grade's look takes it; rewritten when the look changed."""
    text = cf_looks.look_cube(name)
    directory = os.path.join(api.root(), folder, "assets")
    os.makedirs(directory, exist_ok=True)
    path = os.path.join(directory, cf_looks.file_name(name))
    old = None
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            old = f.read()
    if old != text:
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)
    return {"file": cf_looks.file_name(name), "subfolder": "%s/%s/assets" % (store.ROOT, folder), "name": cf_looks.LOOKS[name][0]}


async def house_look(request):
    """{look}: one of the house looks, ready for set_grade's look."""
    api, store = _api(), _api().store
    if cf_grade.np is None:
        return api.refused("house looks need numpy in the worker")
    body = await request.json()
    try:
        return web.json_response(_house_look(api, store, store.slug(request.match_info["name"]), body.get("look")))
    except ValueError as error:
        return api.refused(str(error))


# Finish (user 2026-11-27: "one click final post processing with one consistent colour grade touch up, subtle final
# film grain"). The shots are pulled part of the way to one reference, so a night deck keeps some of its night; the
# house look lies on top below full strength; then the soft finish, a little film detail and a fine grain over the cut.
# Lightness and contrast match at FINISH_MATCH, colour only at FINISH_COLOUR of that: each shot keeps its motivated
# light (Natural Epic), so a lamp-lit close-up stays warm beside the blue deck.
FINISH_MATCH = 0.35   # a touch-up: 0.6 pulled the dark warm eyes close-up toward the pale chain insert (2026-11-27)
FINISH_COLOUR = 0.4
FINISH_SPREAD = (0.85, 1.0)   # Finish never adds contrast or saturation (user 2026-11-27: "ramped up and saturated")
                              # and takes away at most 15 % (v4 turned the warm eyes close-up grey)
FINISH = {"look_strength": 0.8, "soft": 0.10, "film": 0.2, "grain": 0.2, "lift": 0.04}   # lift: cf_grade.lift_graph


async def finish_project(api, store, folder, look=None, reference=None, client=None, source="finish"):
    """Finish in one revision: match every shot to the reference (the most typical one when none is given: its average
    colour lies nearest the middle of all shots, cf_grade.typical), the house look and FINISH. Returns (work, reference,
    matched, skipped). Raises ValueError with what is missing."""
    look = look or cf_looks.NATURAL
    if look not in cf_looks.LOOKS:
        raise ValueError("look is one of %s" % ", ".join(cf_looks.LOOKS))
    data = api.read_project(folder)
    clips = {c["id"]: c for c in data.get("clips", [])}
    if reference is not None and reference not in clips:
        raise ValueError("reference is a clip of this project")
    shown, measured = await _measure(api, store, data, reference)
    if not measured:
        raise ValueError("there is no rendered clip on the timeline to finish")
    if reference is None:
        reference = cf_grade.typical(measured)
    elif reference not in measured:
        raise ValueError("the reference clip has to be on the timeline with a take")
    luts = _match_luts(api, store, folder, data, measured, reference, FINISH_MATCH, FINISH_COLOUR, FINISH_SPREAD)
    # The colour card sets the black level, the saturation and contrast it allows, warmth and the highlights (cf_colour).
    fields = dict(FINISH, **cf_colour.finish_fields(cf_colour.card_of(data)))
    fields.update(look=_house_look(api, store, folder, look), match={"reference": reference, "strength": FINISH_MATCH})
    work = await _commit_grade(api, folder, fields, reference, luts, client, source)
    return work, reference, len(luts), len(shown) - len(measured)


async def finish(request):
    """{look?: a house look (natural), reference?: clip}: Finish in one revision (finish_project)."""
    api, store = _api(), _api().store
    if cf_grade.np is None:
        return api.refused("finishing needs numpy in the worker")
    folder = store.slug(request.match_info["name"])
    try:
        body = await request.json()
    except ValueError:
        body = {}
    body = body if isinstance(body, dict) else {}
    try:
        work, reference, matched, skipped = await finish_project(api, store, folder, body.get("look"), body.get("reference"),
                                                                 body.get("client"))
    except ValueError as error:
        return api.refused(str(error))
    clip = next((c for c in work.get("clips", []) if c["id"] == reference), {})
    look = body.get("look") or cf_looks.NATURAL
    return web.json_response({"reference": reference, "name": clip.get("name") or reference,
                              "look": cf_looks.LOOKS[look][0], "matched": matched, "skipped": skipped,
                              "grade": work.get("grade"), "revision": work.get("revision", 0)})


async def auto_finish(folder):
    """Export's one click (user 2026-11-27: every project gets this quality out of the box). A project never graded
    gets the whole Finish; a finished one whose matches no longer fit its takes gets only its match LUTs measured
    again, with its own reference and strength, and keeps every other setting. Returns the project as it is now, or
    None when nothing changed or finishing is not possible."""
    api, store = _api(), _api().store
    if cf_grade.np is None:
        return None
    data = api.read_project(folder)
    if not cf_grade.finish_needed(data, store.active_take):
        return None
    match = (data.get("grade") or {}).get("match")
    try:
        if not match:
            return (await finish_project(api, store, folder, source="finish (export)"))[0]
        reference = match.get("reference")
        shown, measured = await _measure(api, store, data, reference)
        if reference not in measured:
            return (await finish_project(api, store, folder, source="finish (export)"))[0]
        strength = float(match.get("strength", FINISH_MATCH))
        finished = abs(strength - FINISH_MATCH) < 1e-6
        luts = _match_luts(api, store, folder, data, measured, reference, strength,
                           FINISH_COLOUR if finished else 1.0, FINISH_SPREAD if finished else (0.5, 2.0))
        return await _commit_grade(api, folder, {"match": match}, reference, luts, None, "match (export)")
    except ValueError:
        return None


# The cut in another shape (user 2026-11-30: "portrait and square export with the frames", editor/cf-reframe.js):
# project.cf_shape names it; each clip's frame places the window (cf_studio.item_crop). Absent: the project's own size.
SHAPE_SIZES = {"portrait": (1080, 1920), "square": (1080, 1080)}


def shape_size(project):
    """The export's width and height for the project's cut shape, as export_command takes them, or {}. Pure."""
    size = SHAPE_SIZES.get((project or {}).get("cf_shape"))
    return {"width": size[0], "height": size[1]} if size else {}


def export_range(project, store):
    """The cut between the ruler's In and Out (user 2026-11-30: "a clip in and clip out definer which adjusts
    automatically to the clip length but can be defined before export"), as its own project from frame 0
    (store.slice_project trims clips, Picture 2, sounds and VFX at the ends). project.cf_export_range holds what was set:
    {"in": frame?, "out": frame?}; a missing end follows the cut (0 and its end). The whole cut, or no range, comes back
    as it is. The result carries no range, so applying it twice changes nothing."""
    chosen = project.get("cf_export_range") if isinstance(project.get("cf_export_range"), dict) else {}
    end = store.scene_end(project)
    try:
        first = max(0, int(chosen.get("in") or 0))
        last = min(end, int(chosen["out"])) if chosen.get("out") is not None else end
    except (TypeError, ValueError):
        return project
    if last - first < 1 or (first <= 0 and last >= end):
        return project
    part = store.slice_project(project, first, last)
    part.pop("cf_export_range", None)
    return part


async def export_nle(request):
    """An editable copy of the cut for DaVinci Resolve and Premiere Pro: FCP 7 XML, the media it uses and the clips'
    grading LUTs in one folder under the project's exports, and the same folder as a zip. {name?, copy_media?: true}"""
    import shutil
    import zipfile
    api, store = _api(), _api().store
    folder = store.slug(request.match_info["name"])
    try:
        body = await request.json()
    except ValueError:
        body = {}
    body = body if isinstance(body, dict) else {}
    data = export_range(api.read_project(folder), store)  # the ruler's In and Out
    clips = {c["id"]: c for c in data.get("clips", [])}
    stem = store.slug(body["name"]) if str(body.get("name") or "").strip() else folder
    exports = os.path.join(api.root(), folder, "exports")
    number = 1
    while os.path.exists(os.path.join(exports, "%s_nle_%03d" % (stem, number))):
        number += 1
    out = os.path.join(exports, "%s_nle_%03d" % (stem, number))
    media = os.path.join(out, "media")
    os.makedirs(media)
    copy = body.get("copy_media", True) is not False

    def place(path):
        if not copy:
            return path
        target = os.path.join(media, os.path.basename(path))
        if not os.path.exists(target):
            shutil.copy2(path, target)
        return target

    rows, luts, sound_of = [], {}, {}
    ordered_v1 = []
    probe_paths = []
    for item in sorted(data.get("timeline", []), key=lambda i: i["start"]):
        clip = clips.get(item["clip"])
        take = store.active_take(clip) if clip else None
        if not take:
            continue
        path = api.output_path(take.get("subfolder"), take["file"])
        if not os.path.exists(path):
            continue
        ordered_v1.append((item, clip, take, path))
        if path not in probe_paths:
            probe_paths.append(path)

    async def probe_audio(p):
        try:
            await api.run_bytes(["ffmpeg", "-v", "error", "-i", p, "-map", "0:a:0", "-t", "0.05", "-f", "null", "-"])
            sound_of[p] = True
        except web.HTTPException:
            sound_of[p] = False

    if probe_paths:
        await asyncio.gather(*(probe_audio(p) for p in probe_paths))
    for item, clip, take, path in ordered_v1:
        notes = []
        s = cf_grade.settings(data, clip)
        for label, asset in (("match", s["match_lut"]), ("look", s["look"])):
            if asset:
                source = cf_grade.output_file(asset)
                if os.path.exists(source):
                    os.makedirs(os.path.join(out, "luts"), exist_ok=True)
                    shutil.copy2(source, os.path.join(out, "luts", os.path.basename(source)))
                    notes.append("%s LUT: luts/%s" % (label, os.path.basename(source)))
        rows.append({"name": clip.get("name") or clip["id"], "path": place(path), "frames": int(take.get("frames") or item["out"]),
                     "start": int(item["start"]), "in": int(item["in"]), "out": int(item["out"]),
                     "speed": float(item.get("speed") or 1.0), "has_audio": sound_of[path] and not item.get("muted"), "note": "; ".join(notes)})
    if not rows:
        shutil.rmtree(out, ignore_errors=True)
        return api.refused("there are no rendered clips on the timeline to export")
    sounds = []
    for row in data.get("sounds") or []:
        try:
            path = api.output_path(row.get("subfolder"), row["file"])
        except web.HTTPException:
            continue
        if os.path.exists(path):
            sounds.append({"name": row.get("name") or "Sound", "path": place(path), "frames": int(round(row["seconds"] * store.FPS)),
                           "start": int(row.get("start", 0)), "offset": float(row.get("offset") or 0.0), "length": int(row["frames"]),
                           "gain": float(row.get("gain", 1.0)), "lane": int(row.get("lane", 0)),
                           "fade_in": float(row.get("fade_in") or 0.0), "fade_out": float(row.get("fade_out") or 0.0)})
    effects = []
    for effect in data.get("effects") or []:
        take = store.active_take(effect)
        if not take:
            continue
        path = api.output_path(take.get("subfolder"), take["file"])
        if os.path.exists(path):
            frames = int(take.get("frames") or effect["frames"])
            eff_len = min(int(effect["frames"]), frames - int(effect.get("skip") or 0))
            if eff_len > 0:
                effects.append({"name": effect.get("name") or "VFX", "path": place(path), "frames": frames,
                                "start": int(effect["start"]), "length": eff_len})
    xml = cf_nle.build(data, data.get("name") or stem, rows, sounds, effects,
                       v2=await cf_v2.nle_rows(data, store, api, place, sound_of))  # CreativeField: Picture 2 on video track 2
    with open(os.path.join(out, stem + ".xml"), "w", encoding="utf-8") as f:
        f.write(xml)
    with open(os.path.join(out, "README.txt"), "w", encoding="utf-8") as f:
        f.write("Open %s.xml in DaVinci Resolve (File > Import > Timeline) or Premiere Pro (File > Import).\n"
                "The media is in media/. Each clip's notes name its grading LUTs in luts/; apply them in the colour page.\n" % stem)
    archive = out + ".zip"

    def _zip_dir():
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_STORED) as zf:
            for base, _, names in os.walk(out):
                for name in names:
                    full = os.path.join(base, name)
                    zf.write(full, os.path.join(os.path.basename(out), os.path.relpath(full, out)))

    await asyncio.to_thread(_zip_dir)
    sub = "%s/%s/exports" % (store.ROOT, folder)
    return web.json_response({"xml": {"file": stem + ".xml", "subfolder": "%s/%s" % (sub, os.path.basename(out))},
                              "zip": {"file": os.path.basename(archive), "subfolder": sub}, "folder": out,
                              "clips": len(rows), "sounds": len(sounds), "effects": len(effects)})


async def grade_preview(request):
    """{frame, grade?}: the timeline frame as it is and as the export will grade it, two JPEG assets side by side.
    grade, when sent, is set_grade fields tried on a copy of the project, so a change can be seen before it is applied."""
    api, store = _api(), _api().store
    folder = store.slug(request.match_info["name"])
    body = await request.json()
    data = copy.deepcopy(api.read_project(folder))
    if isinstance(body.get("grade"), dict):
        try:
            cf_grade.apply_op(data, {"op": "set_grade", "fields": body["grade"]}, None)
        except (ValueError, KeyError) as error:
            return api.refused(str(error))
    frame = int(body.get("frame") or 0)
    clips = {c["id"]: c for c in data.get("clips", [])}
    item = next((i for i in sorted(data.get("timeline", []), key=lambda i: i["start"])
                 if i["start"] <= frame < i["start"] + int(round((i["out"] - i["in"]) / float(i.get("speed") or 1)))), None)
    clip = clips.get(item["clip"]) if item else None
    take = store.active_take(clip) if clip else None
    if not take:
        return api.refused("there is no rendered clip at that frame")
    source = api.output_path(take.get("subfolder"), take["file"])
    second = (item["in"] + (frame - item["start"]) * float(item.get("speed") or 1)) / float(store.FPS)
    directory = os.path.join(api.root(), folder, "assets")
    os.makedirs(directory, exist_ok=True)
    filters = cf_grade.item_filters(data, clip)
    chains = ["[0:v]scale=960:544,split[before][after_in]", "[after_in]null%s[g]" % filters]
    last = cf_grade.finish_video(data, chains, "g", 960, 544)
    graph = ";".join(chains + ["[%s]null[after]" % last])
    before_path = os.path.join(directory, "cf-preview-before.jpg")
    after_path = os.path.join(directory, "cf-preview-after.jpg")
    await api.run_bytes([
        "ffmpeg", "-y", "-v", "error", "-ss", "%.3f" % second, "-i", source, "-filter_complex", graph,
        "-map", "[before]", "-frames:v", "1", "-q:v", "3", before_path,
        "-map", "[after]", "-frames:v", "1", "-q:v", "3", after_path,
    ])
    out = {
        "before": {"file": "cf-preview-before.jpg", "subfolder": "%s/%s/assets" % (store.ROOT, folder)},
        "after": {"file": "cf-preview-after.jpg", "subfolder": "%s/%s/assets" % (store.ROOT, folder)},
    }
    return web.json_response(dict(out, clip=clip["id"], name=clip.get("name") or ""))


async def open_exports(request):
    """Open the project's exports folder in the file manager of the computer that runs the worker.

    The editor's worker is a local one (ComfyField finds it among the workspace's local workers), so this is the
    person's own machine. Only the project's own exports folder is opened; the client names no path."""
    import subprocess
    import sys
    api, store = _api(), _api().store
    folder = store.slug(request.match_info["name"])
    exports = os.path.join(api.root(), folder, "exports")
    if not os.path.isdir(exports):
        return api.refused("nothing has been exported for this project yet")
    if sys.platform.startswith("win"):
        os.startfile(exports)  # noqa: S606 - a fixed folder under the editor's own output root
    elif sys.platform == "darwin":
        subprocess.Popen(["open", exports])
    else:
        subprocess.Popen(["xdg-open", exports])
    return web.json_response({"folder": exports})


# Reference packs: named sets of catalog entries in _cast/packs.json, beside the catalog.
def _packs_file(api):
    return os.path.join(api.catalog_folder(), "packs.json")


def _read_packs(api):
    try:
        with open(_packs_file(api), encoding="utf-8") as f:
            rows = json.load(f).get("packs", [])
        return rows if isinstance(rows, list) else []
    except (OSError, ValueError):
        return []


async def ref_packs(request):
    api = _api()
    return web.json_response({"packs": cf_packs.view(_read_packs(api), api.read_catalog())})


async def save_ref_pack(request):
    """Body: name, members (catalog ids), and for a pack that exists its id and mode overwrite, extend or rename."""
    api = _api()
    body = await request.json()
    async with api.lock(api.CATALOG):
        catalog = api.read_catalog()
        try:
            packs, pack = cf_packs.save_pack(_read_packs(api), catalog, body.get("name"), body.get("members"),
                                             body.get("id"), body.get("mode") or ("overwrite" if body.get("id") else "new"))
        except KeyError as error:
            return api.refused(api.plain(error), 404)
        except ValueError as error:
            return api.refused(str(error))
        api.write_json(_packs_file(api), {"packs": packs})
    return web.json_response({"pack": pack["id"], "packs": cf_packs.view(packs, catalog)})


async def remove_ref_pack(request):
    """Take a pack out. Its members stay in the catalog and in every project that took them."""
    api = _api()
    body = await request.json()
    async with api.lock(api.CATALOG):
        try:
            packs = cf_packs.remove_pack(_read_packs(api), body.get("id"))
        except KeyError as error:
            return api.refused(api.plain(error), 404)
        api.write_json(_packs_file(api), {"packs": packs})
    return web.json_response({"packs": cf_packs.view(packs, api.read_catalog())})


# Render a clip again from its notes (IDEA-2616): the open notes with a box, pin or drawing on the clip's shown take
# become cf_region for this one render only, so the clip itself never carries it.
async def render_notes(request):
    api = _api()
    store = api.store
    folder = store.slug(request.match_info["name"])
    body = await request.json()
    async with api.lock(folder):
        data = api.read_project(folder)
        try:
            clip = store.find_clip(data, body.get("clip"))
            take = store.active_take(clip)
            if take is None:
                raise ValueError("%s has no render yet" % clip["name"])
            edit = cf_region.from_notes(data, clip, take)
            if edit is None:
                raise ValueError("%s has no open note with a box, pin or drawing on its shown take" % clip["name"])
            if clip.get("kind") == "footage":
                # Imported footage renders from its notes too: it becomes a shot, the footage stays as its take.
                cf_studio.shot_from_footage(data, clip["id"])
            seconds, action = clip.get("seconds"), clip.get("action")
            clip["cf_region"] = edit
            clip["seconds"] = edit["frames"] / 24.0     # the same length as the take it holds
            if not str(action or "").strip():
                clip["action"] = cf_region.shot_text(edit)   # the notes say what happens; route() writes the prompt
            try:
                job = await api.start_render(data, folder, clip["id"], body.get("quality") or "draft", None, body.get("client_id"))
                if take.get("cf_tone"):
                    # The held source is already opened (cf_tone); opening the new take again would lift it twice.
                    for pending in data.get("pending") or []:
                        if pending.get("id") == job.get("id"):
                            pending["cf_hold_toned"] = True
            finally:
                clip.pop("cf_region", None)
                clip["seconds"] = seconds
                if action is None:
                    clip.pop("action", None)
                else:
                    clip["action"] = action
        except (ValueError, KeyError) as error:
            return api.refused(api.plain(error))
        except api.Refused as error:
            return api.refused(api.plain(error), 502)
        api.commit(folder, data, "render", body.get("client_id"))
    return web.json_response({"job": job, "notes": edit["notes"], "revision": data["revision"], "project": data})


async def gpu(request):
    """Who holds the GPU (cf_gpu.py): this worker, other programs, Ollama's models; and the install's setting."""
    import asyncio
    found = await asyncio.to_thread(cf_gpu.status)
    return web.json_response({**found, "unload_ollama": cf_gpu.pause_on(_api().root()), "paused": sorted(cf_gpu.PAUSED)})


async def gpu_change(request):
    """Body: {"unload": true} pauses Ollama's models now (back when the queue is empty); {"auto": true|false} sets pausing Ollama for every render."""
    import asyncio
    body = await request.json()
    out = {}
    if body.get("unload"):   # paused like before a render: loaded again once the queue is empty
        out["unloaded"] = await cf_gpu.pause_now(_api().comfy_queue)
    if "auto" in body:
        out["unload_ollama"] = bool(cf_gpu.save_settings(_api().root(), unload_ollama=bool(body["auto"])).get("unload_ollama"))
    return web.json_response(out)


async def interpret(request):
    """{clip, client?}: the prompt interpreter reads the shot (cf_interpret.py) and stores its lines on the clip.
    The project is locked only to store them; the reading may wait behind a running render. Replies {lines} (null
    when there is nothing to read or no model answered) and whether they were already fresh."""
    api, store = _api(), _api().store
    folder = store.slug(request.match_info["name"])
    body = await request.json()
    clip = store.find_clip(api.read_project(folder), body.get("clip"))
    if clip is None:
        return api.refused("clip is a clip of this project")
    if not cf_interpret.needs_reading(clip):
        return web.json_response({"lines": None})
    lines = cf_interpret.fresh(clip)
    if lines is not None:
        return web.json_response({"lines": lines, "fresh": True})
    queue_prompt, history = cf_interpret.comfy_calls(api)
    says = await cf_interpret.read(clip, queue_prompt, history, cf_interpret.installed_models())
    if not says:
        return web.json_response({"lines": None})
    async with api.lock(folder):
        work = copy.deepcopy(api.read_project(folder))
        live = store.find_clip(work, clip["id"])
        if live is not None and cf_interpret.source(live) == says["for"]:   # the text was not changed meanwhile
            live["cf_says"] = says
            api.commit(folder, work, "prompt interpreter", body.get("client"))
    return web.json_response({"lines": says["lines"], "fresh": False})


async def clip_sfx(request):
    """{clip, item?, prompt?, steps?, cfg_scale?, seed?, client?}: generate 48 kHz SFX for a clip on a free lane."""
    api, store = _api(), _api().store
    folder = store.slug(request.match_info["name"])
    body = await request.json()
    try:
        result = await cf_sfx.generate_clip_sfx(api, store, folder, body)
    except (ValueError, KeyError, FileNotFoundError) as error:
        return api.refused(api.plain(error))
    except api.Refused as error:
        return api.refused(api.plain(error), 502)
    return web.json_response(result)


async def thumb(request):
    """A tile-sized copy of an output picture (cf_thumb.py): ?filename=&subfolder=&w=. The browser keeps it (ETag)."""
    import asyncio
    import folder_paths
    from . import cf_thumb
    query = request.query
    path = _api().output_path(query.get("subfolder"), query.get("filename") or "")
    if not os.path.exists(path):
        raise web.HTTPNotFound(text="no such picture")
    try:
        found = await asyncio.to_thread(cf_thumb.thumb_path, path, cf_thumb.width_for(query.get("w")), folder_paths.get_output_directory())
    except ValueError as error:
        raise web.HTTPBadRequest(text=str(error))
    kind = {".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg"}[os.path.splitext(found)[1].lower()]
    return web.FileResponse(found, headers={"Cache-Control": "private, no-cache", "Content-Type": kind})
