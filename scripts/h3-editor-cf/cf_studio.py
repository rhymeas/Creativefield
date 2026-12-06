"""CreativeField additions to the H3 Editor's sound: fade in and fade out on extra sounds.

Installed beside the editor by scripts/h3-editor-cf/apply.py, which adds small checked hooks to project.py.
Kept in its own module so the upstream files change as little as possible (GPL-3.0, like the editor).
"""
import copy
try:
    from . import cf_ladder
except ImportError:
    import cf_ladder


FADE_FIELDS = ("fade_in", "fade_out", "echo_out", "echo_delay")
FADE_LIMIT = 30.0   # seconds
ECHO_LIMIT = 10.0   # seconds of echo tail
ECHO_DELAY = 375    # ms between repeats when a sound sets none (a beat at 160 BPM, half a beat at 80)


def clean_fades(fields, seconds):
    """fade_in and fade_out are seconds, from 0 up to 30 and never longer than the file."""
    out = {}
    for key in FADE_FIELDS:
        if key not in fields:
            continue
        value = fields[key]
        if key == "echo_out":
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= ECHO_LIMIT:
                raise ValueError("echo_out is seconds of echo after the sound, from 0 to %g" % ECHO_LIMIT)
            out[key] = round(float(value), 2)
            continue
        if key == "echo_delay":
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not 60 <= value <= 2000:
                raise ValueError("echo_delay is milliseconds between repeats, from 60 to 2000 (one beat is 60000 / BPM)")
            out[key] = int(round(value))
            continue
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= min(FADE_LIMIT, float(seconds)):
            raise ValueError("%s is seconds, from 0 to %g and no longer than the sound" % (key, min(FADE_LIMIT, float(seconds))))
        out[key] = round(float(value), 2)
    return out


def fade_chain(row, fps):
    """The ffmpeg filters for a sound's fades, to follow its volume filter. Empty when it has none.

    The two fades together never take more than the part of the file that plays: each is cut down to fit.
    """
    playing = max(0.0, float(row.get("frames") or 0) / float(fps))
    fade_in = float(row.get("fade_in") or 0.0)
    fade_out = float(row.get("fade_out") or 0.0)
    if fade_in + fade_out > playing:   # shared out in the ratio they were asked for
        share = playing / (fade_in + fade_out)
        fade_in, fade_out = fade_in * share, fade_out * share
    chain = ""
    if fade_in > 0:
        chain += ",afade=t=in:st=0:d=%.3f" % fade_in
    if fade_out > 0:
        chain += ",afade=t=out:st=%.3f:d=%.3f" % (playing - fade_out, fade_out)
    echo = float(row.get("echo_out") or 0.0)
    if echo <= 0 or playing <= 0:
        return chain
    return echo_graph(row, playing, fade_out, echo, chain)


def echo_graph(row, playing, fade_out, echo, dry):
    """An echo fade-out (user 2026-11-29): delays & repeats the sound's end; skips aecho when no tap fits."""
    delay = int(row.get("echo_delay") or ECHO_DELAY)
    seg = min(playing, max(fade_out, 2 * delay / 1000.0, 0.2))
    start = playing - seg
    raw_id = str(row.get("id") or "x")
    clean_id = "".join(ch for ch in raw_id if ch.isalnum()) or "x"
    if clean_id != raw_id:
        import hashlib
        clean_id = "%s_%s" % (clean_id, hashlib.sha1(raw_id.encode("utf-8")).hexdigest()[:4])
    label = "e%s" % clean_id
    taps = [delay * k for k in range(1, 9) if delay * k <= (seg + echo) * 1000]
    if not taps:
        return dry
    decays = ["%.3f" % (0.62 ** k) for k in range(1, len(taps) + 1)]
    wet = ("atrim=start=%.3f,asetpts=PTS-STARTPTS,apad=pad_dur=%.3f,aecho=0:1:%s:%s,atrim=end=%.3f,afade=t=out:st=0:d=%.3f,adelay=%d:all=1"
           % (start, echo, "|".join(str(t) for t in taps), "|".join(decays), seg + echo, seg + echo, int(round(start * 1000))))
    return (",asplit=2[%sa][%sb];[%sa]%s[%sd];[%sb]%s[%sw];[%sd][%sw]amix=inputs=2:duration=longest:normalize=0"
            % (label, label, label, dry.lstrip(",") or "anull", label, label, wet, label, label, label))


def fade_summary(row):
    """The fades as the project summary lists them."""
    out = {key: row.get(key, 0.0) for key in ("fade_in", "fade_out")}
    if row.get("echo_out"):
        out.update(echo_out=row["echo_out"], echo_delay=row.get("echo_delay") or ECHO_DELAY)
    return out


def latent_upscaler(name, available=None):
    """The installed copy of the editor's latent upscaler: it asks for the bf16 file, ComfyUI installs may hold the
    same model as fp16. None when neither is installed; the name itself when nothing is known (as the editor does)."""
    if not name:
        return None
    if available is None or name in available:
        return name
    for other in (name.replace("_bf16.", "_fp16."), name.replace("_fp16.", "_bf16.")):
        if other in available:
            return other
    return None


# The standard draft is the one video ladder's draft (, native-workflows/video-tiers.json through cf_ladder):
# the ladder's draft pixels at the project's shape (832x480 at 16:9), drawn straight with the final's steps, so Render
# final draws that same video again at 2K, as Create Video's 2K does. Until 2026-12-05 it was sampled at about 1024 px
# and refined to 1472x832 from 0.42; the user moved every surface to one ladder.
STANDARD = "standard"
STANDARD_SIZES = {shape: (cf_ladder.shape_draft(shape),) * 2 for shape in cf_ladder.SHAPES}   # format: (sampled at, comes out at)
# Only a refined draft read this; ladder drafts are drawn straight. Kept so the editor's hook still resolves.
STANDARD_TAIL = cf_ladder.REDRAW_SIGMAS


def standard_out(project):
    """The size a standard draft comes out at in this project's format (the ladder's draft size)."""
    shape = project.get("format") if project.get("format") in STANDARD_SIZES else "16:9"
    return STANDARD_SIZES[shape][1]


# Inputs that make a take hold something at its own size (pinned pictures, held video or sound, a carried latent).
# The refine needs those again at the larger size, so a take with any of them keeps its second take.
HELD_INPUTS = ("start_image", "end_image", "mid_images", "mid_image", "source_video", "end_video", "end_audio",
               "source_hold", "end_hold", "carry", "source_audio", "ref_videos", "ref_video", "ref_video_audios",
               "ref_video_audio")


def reuse_first_encode(graph):
    """A refined draft whose take holds nothing redraws with the first pass's conditioning.

    add_refine builds a second take at the refine size, which encodes the prompt and pictures again and, with the
    32B text encoder and the video model not fitting together, reloads the video model twice. With nothing held,
    that take only gives the same conditioning and an empty latent, so it becomes an empty latent at that size and
    the redraw reads node 10's conditioning: the same picture (SSIM 0.98) about 20 s sooner. Returns True if used."""
    take, second = graph.get("10", {}), graph.get("80", {})
    if take.get("class_type") != "H3Take" or second.get("class_type") != "H3Take" or "88" not in graph:
        return False
    inputs = take["inputs"]
    # Growable inputs arrive dotted, as ref_images.ref_image_0 or mid_images.mid_image_0: the name before the dot counts.
    if any(name.split(".")[0] in HELD_INPUTS for name in inputs) or inputs.get("video_mode", "off") != "off":
        return False
    size = {name: second["inputs"][name] for name in ("width", "height", "length")}
    graph["80"] = {"class_type": "EmptyMiniMaxH3LatentAV", "inputs": size}
    graph["83"]["inputs"]["take"] = ["80", 0]
    graph["88"]["inputs"]["conditioning"] = ["10", 0]
    return True


def shot_from_footage(project, clip_id):
    """Imported footage becomes a shot that renders like any clip (user, 2026-11-25: "should always work").

    The footage stays as a take, marked footage, so it keeps playing until a render replaces it and the Takes list
    can always switch back. The editor puts the clip's first frame on the timeline into its "first" before the
    first render, so a re-render starts where the footage starts; prompt and cast are written like any shot's."""
    clip = next((c for c in project.get("clips", []) if c.get("id") == clip_id), None)
    if clip is None:
        raise ValueError("there is no clip %s" % clip_id)
    if clip.get("kind") != "footage":
        raise ValueError("%s is already a shot" % clip.get("name", "this clip"))
    for take in clip.get("takes", []):
        take["footage"] = True
    del clip["kind"]
    return {"clip": clip_id}


def sync_lock(project, frame, by):
    """Sounds and VFX clips from frame on move with the picture when the editor shifts the cut (a clip placed in the
    middle, a gap closed, a ripple trim), as with sync lock in an NLE. Before, only the clips moved: the heist film's
    title stayed in the middle of the climax after shots were inserted before its last shot (2026-11-29)."""
    for row in (project.get("sounds") or []) + (project.get("effects") or []):
        if row.get("start", 0) >= frame:
            row["start"] = max(0, row["start"] + by)


def same_stamp(old, new):
    """A VFX take is still current when it was made from the same clips and takes in the same places relative to its
    own start: a shift of the whole stretch (sync_lock) does not make it out of date."""
    if old == new:
        return True
    if not isinstance(old, dict) or not isinstance(new, dict) or old.get("rev") != new.get("rev"):
        return False
    def relative(stamp):
        return [[row[0], row[1], row[2] - stamp["start"]] + list(row[3:]) for row in stamp.get("below") or []]
    return relative(old) == relative(new)


def item_crop(item, finish="", project=None):
    """The ffmpeg crop that shows a placed clip's frame (user 2026-11-30, editor/cf-reframe.js: item.cf_frame = zoom 1-4,
    x and y -1..1), to go before the export's scaling to its output size; "" for the whole picture. Even sizes, so any
    pixel format takes it. The same visible part as the viewer's object-view-box.

    finish is the export's own chain; its crop=W:H gives the output's shape. Then the window is the largest of that
    shape in the picture (a 9:16 strip of a 16:9 take), divided by the zoom and placed by x and y, so a portrait or
    square cut shows each clip where its frame says. Each shape has its own frame (project["cf_shape"] names the cut's:
    item["cf_frames"][shape]; the project's own shape is item["cf_frame"])."""
    import re
    found = re.search(r"crop=(\d+):(\d+)", finish or "")
    out = int(found.group(1)) / float(found.group(2)) if found and int(found.group(2)) else None
    shape = (project or {}).get("cf_shape")
    frame = (((item or {}).get("cf_frames") or {}).get(shape) if shape in ("portrait", "square") else (item or {}).get("cf_frame")) or {}
    try:
        zoom = min(4.0, float(frame.get("zoom") or 1))
        x = max(-1.0, min(1.0, float(frame.get("x") or 0)))
        y = max(-1.0, min(1.0, float(frame.get("y") or 0)))
    except (TypeError, ValueError):
        return ""
    zoom = max(1.0, zoom)
    if zoom <= 1.001 and not x and not y:
        return ""   # the whole picture: the export's own centred crop is the same
    place = "x=(iw-ow)*%.4f:y=(ih-oh)*%.4f," % ((1 + x) / 2, (1 + y) / 2)
    if out:   # the commas inside min() are escaped: in a filter graph a bare one ends the filter
        return "crop=w=trunc(min(iw\\,ih*%.5f)/%.4f/2)*2:h=trunc(min(ih\\,iw/%.5f)/%.4f/2)*2:" % (out, zoom, out, zoom) + place
    if zoom <= 1.001:
        return ""
    return "crop=w=trunc(iw/%.4f/2)*2:h=trunc(ih/%.4f/2)*2:" % (zoom, zoom) + place


def frame_wanted(clip, side):
    """Whether a shot uses its first or last frame (user 2026-11-30, the "Start from" choice in Frames): "refs" uses
    neither and renders from its references and words; "first" uses only the first. Automatic and "both" use what the
    shot holds."""
    mode = (clip or {}).get("cf_start")
    if mode == "refs":
        return False
    return not (mode == "first" and side == "last")


def follow_pushes(project, moved, before):
    """settle() pushed clips aside to make room (a clip placed in the middle): each sound and VFX clip that starts on a
    pushed clip moves with it, by that clip's own push. The clip the user moved on purpose takes nothing along.
    before maps each timeline item's id to its start before settle()."""
    pushed = [(before[i["id"]], i["start"] - before[i["id"]], i) for i in project.get("timeline", [])
              if i is not moved and i.get("id") in before and i["start"] != before[i["id"]]]
    if not pushed:
        return
    def span(item, start):
        speed = float(item.get("speed") or 1) or 1
        return start, start + (item["out"] - item["in"]) / speed
    for row in (project.get("sounds") or []) + (project.get("effects") or []):
        for start, delta, item in pushed:
            a, b = span(item, start)
            if a <= row.get("start", 0) < b:
                row["start"] = max(0, row["start"] + delta)
                break


def adopt_ladder(formats, size_choices, profiles, qualities):
    """The editor's tables take the one video ladder (cf_ladder.adopt); called by one hook in project.py."""
    cf_ladder.adopt(formats, size_choices, profiles, qualities, STANDARD)


def ladder_final_draw(shape):
    """What a fresh final samples at before its 2K redraw: the ladder's draft size, so it is its draft drawn again."""
    return cf_ladder.shape_draft(shape)


# 4K in the Film Studio is the ladder's upscale step, the pack Create Video adds (cf_ladder.upscale_step). It is the
# first upscaler on offer; RelayVSR and SeedVR2 stay as choices. Two hooks in project.py use these.
LADDER_UPSCALER = "ladder-4k"


def _node_classes():
    try:
        import nodes
        return set(nodes.NODE_CLASS_MAPPINGS)
    except ImportError:
        return None


def ladder_upscaler_rows():
    """The 4K row for the editor's upscaler list, first; ready when the app's pack can run on this worker."""
    step = cf_ladder.upscale_step(_node_classes())
    title = cf_ladder.TIERS["4k"]["label"]
    return [{"id": LADDER_UPSCALER, "title": title, "detail": False, "installed": bool(step), "missing": [] if step else ["the app's fast upscale pack"],
             "about": "The 2K take upscaled at once, the same step as Create Video's 4K (%s)." % (step["manifest"]["role"].get("label") if step else "not ready"),
             "source": step["pack"] if step else "native-workflows"}]


def ladder_upscale_plan(editor, project, folder, clip, source):
    """The job and graph that make the 4K take of a clip's active take (editor is the project module)."""
    step = cf_ladder.upscale_step(_node_classes())
    if not step:
        raise ValueError("4K needs the app's fast upscale pack (ReCaVSR) on this worker")
    width, height = editor.take_size(project, source)
    scale = float(step["controls"]["scale"])
    size = [int(width * scale + 0.5), int(height * scale + 0.5)]
    if max(size) > editor.MAX_SIDE:
        raise ValueError("%s is %sx%s: %s that is larger than the editor handles" % (clip["name"], width, height, scale))
    take = editor.new_id("t")
    file = "%s/%s" % (source["subfolder"], source["file"]) if source.get("subfolder") else source["file"]
    prefix = "%s/%s/clips/%s_%s" % (editor.ROOT, folder, clip["id"], take)
    job = {"clip": clip["id"], "take": take, "quality": "final", "seed": int(source.get("seed") or 0),
           "saved": copy.deepcopy(source.get("saved")), "size": size, "upscaled": source["id"], "upscaler": LADDER_UPSCALER,
           "models": dict(source.get("models") or {}, video_upscaler=step["pack"]), "loads": step["pack"]}
    return job, cf_ladder.upscale_graph(step, file, prefix, editor.FPS)


def require_loras(rows, available, pick_file):
    """A LoRA a person switched on for a project or a shot that this worker does not have stops the render with a
    plain reason. Before, the editor left it out and the take came out with another look and no word about it (seen
    2026-12-06, when a clean-up removed sulphur3_s3_raw_lora_r128 for a few minutes). rows are project_loras(...,
    available=None, ...): the switched-on rows; available and pick_file as in project.py (available None: not checked)."""
    if available is None:
        return
    missing = [file for file, _strength, _start in rows if pick_file([file.replace("\\", "/")], available) is None]
    if missing:
        names = ", ".join(file.replace("\\", "/").rsplit("/", 1)[-1] for file in missing)
        one = len(missing) == 1
        raise ValueError("The LoRA %s %s not installed on this computer, so this shot would come out without %s. Put "
                         "the file back in models/loras, or switch the LoRA off for this shot."
                         % (names, "is" if one else "are", "it" if one else "them"))
