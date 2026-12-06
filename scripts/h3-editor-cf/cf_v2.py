"""CreativeField: the Film Studio's second picture track, V2 (user 2026-11-30, Premiere-style), export side.

project["cf_v2"] holds items with the timeline items' shape: {id, clip, start, in, out, speed?, muted?}. A V2 item is a
full-frame, opaque picture that covers the V1 cut for its span on the timeline; its sound plays at its place (unless
muted) and the V1 sound keeps playing underneath. The V1 cut still sets the film's length: a V2 item that runs past
its end is cut there, and one that starts after it is left out. A V2 item whose clip has no take is skipped.

Layer order in the export: V1 (with each clip's grade), then V2 (graded the same way), then the VFX clips, which draw
over whatever picture is below them, then the whole-cut look (lift, soft finish, film, grain), so the look covers V2
too. Transitions and edge fades (`transition`, `cf_edge`) belong to V1; a V2 item is laid as a hard cut.

The editor's own export (project.export_command) calls lay() through a hook in hooks_v2.py; `store` is that project
module, so speed, tempo, sound format and grade come from the one place V1 uses them. Absent or empty cf_v2 changes
nothing in the export command. GPL-3.0, like the editor.
"""
import asyncio
import os
import subprocess

try:
    from . import cf_audio
    from . import cf_studio   # a placed clip's frame (item_crop)
except ImportError:
    import cf_audio
    import cf_studio

FIELD = "cf_v2"
_AUDIO_PROBE_CACHE = {}


def _has_audio_file(path):
    """True if `path` does not exist on disk (synthetic unit test) or contains an audio stream (cached by mtime)."""
    try:
        mtime = os.stat(path).st_mtime_ns
    except OSError:
        return True
    hit = _AUDIO_PROBE_CACHE.get(path)
    if hit and hit[0] == mtime:
        return hit[1]
    try:
        res = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", path],
            capture_output=True, text=True, timeout=15,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        ok = bool(res.stdout.strip()) if res.returncode == 0 else False
    except (OSError, subprocess.SubprocessError):
        ok = True
    _AUDIO_PROBE_CACHE[path] = (mtime, ok)
    return ok


def items(project):
    """The V2 items in timeline order, without malformed ones (the project file comes from the client). None while
    Picture 2 is hidden (its eye in the track names, cf_hide_v2): a hidden line is left out of the export."""
    if (project or {}).get("cf_hide_v2"):
        return []
    out = []
    for item in (project or {}).get(FIELD) or []:
        if not isinstance(item, dict) or not item.get("clip"):
            continue
        try:
            start, first, last = int(item["start"]), int(item["in"]), int(item["out"])
        except (KeyError, TypeError, ValueError):
            continue
        if start >= 0 and last > first >= 0:
            out.append(item)
    return sorted(out, key=lambda i: int(i["start"]))



def below_rows(project, effect, active_take, length_of, clean_speed):
    """The V2 items under a VFX clip, for the stamp of its take (project.effect_below): a VFX take is drawn over the
    picture V2 shows, so it is out of date when V2 changes there. The rows have V1's shape, with "v2" where a
    transition's type goes; editor/cf-v2.js below() makes the same rows, so client and server agree on staleness.
    A project without V2 adds none, so its stamps stay as they were."""
    first, last = effect["start"], effect["start"] + effect["frames"]
    clips = {c["id"]: c for c in project.get("clips", [])}
    rows = []
    for item in items(project):
        start = int(item["start"])
        if start < last and first < start + length_of(item):
            take = active_take(clips.get(item["clip"]) or {})
            rows.append([item["clip"], take["id"] if take else None, start, int(item["in"]), int(item["out"]),
                         clean_speed(item.get("speed")), "v2", None])
    if project.get("cf_hide_v1"):   # a VFX take drawn over hidden Picture differs from one drawn over it
        rows.append(["v1", None, 0, 0, 0, 1.0, "hidden", None])
    return rows


def kept(item, cursor, length):
    """Frames of a V2 item that land on the cut: its length on the timeline, cut where the V1 cut ends."""
    return max(0, min(length, int(cursor) - int(item["start"])))


# Labels start with cf2 so they never meet the editor's own (v0, a0, g0v, j0v, x0v, s3, e4, o4, mix, cflift...).

def picture_chain(number, item, speed, finish, grade, keep):
    """[number:v] trimmed to the item's in/out at its speed, through the cut's frame rate, size and time base (finish)
    and the clip's grade, like a V1 item; then cut to keep frames and moved to its start. The time base is 1/fps after
    finish, so the start is added as whole frames: a start in seconds (as the VFX clips use) can truncate a frame early."""
    return "[%s:v]trim=start_frame=%s:end_frame=%s,setpts=(PTS-STARTPTS)/%.5f,%s%s,trim=end_frame=%d,setpts=PTS-STARTPTS+%d[cf2v%s]" % (
        number, int(item["in"]), int(item["out"]), speed, finish, grade, keep, int(item["start"]), number)


def overlay_chain(video, number, start, keep, fps):
    """V2 over the cut. Before its first frame and after its last (eof_action=pass) the cut shows; enable holds it to
    its own frames, with half a frame of margin each side so it never depends on rounding."""
    return "[%s][cf2v%s]overlay=eof_action=pass:enable='between(t,%.5f,%.5f)',settb=1/%s[cf2o%s]" % (
        video, number, (start - 0.5) / float(fps), (start + keep - 0.5) / float(fps), fps, number)


def sound_chain(number, item, tempo, keep, fps, sound):
    """[number:a] trimmed to the item's in/out like a V1 item's sound, at its speed, cut to keep frames, then placed at
    its start. The delay is in samples (48 kHz after sound), so it lands on the frame exactly."""
    start = int(item["start"])
    return "[%s:a]atrim=start=%.5f:end=%.5f,asetpts=PTS-STARTPTS,%satrim=end=%.5f,%s,adelay=%dS:all=1[cf2a%s]" % (
        number, int(item["in"]) / float(fps), int(item["out"]) / float(fps), tempo + "," if tempo else "",
        keep / float(fps), sound, start * 48000 // int(fps), number)


def lay(project, store, args, chains, paths, video, cursor, finish, number):
    """Lays the V2 items over the cut [video], which ends at frame cursor. Adds each one's file to args (as input
    number, number + 1, ...) and its filters to chains. Returns (picture label, sound labels to mix, inputs added).
    paths maps a clip id to its active take's file, the same map the V1 items use."""
    clips = {c["id"]: c for c in project.get("clips", [])}
    sounds, inputs = [], 0
    if project.get("cf_hide_v1"):   # Picture is hidden (its eye): black under Picture 2; its sound plays on
        chains.append("[%s]drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill[cf1h]" % video)
        video = "cf1h"
    for item in items(project):
        if item["clip"] not in paths or item["clip"] not in clips:
            continue
        speed = store.clean_speed(item.get("speed"))
        keep = kept(item, cursor, store.item_length(item))
        if keep < 1:
            continue
        at = number + inputs
        args += ["-i", paths[item["clip"]]]
        inputs += 1
        grade = store.cf_grade.item_chain(project, clips[item["clip"]])
        chains.append(picture_chain(at, item, speed, cf_studio.item_crop(item, finish, project) + finish, grade, keep))   # its frame (cf_frame)
        chains.append(overlay_chain(video, at, int(item["start"]), keep, store.FPS))
        video = "cf2o%s" % at
        if not item.get("muted") and _has_audio_file(paths[item["clip"]]):
            clean_a = cf_audio.clean(paths[item["clip"]], clips[item["clip"]]) if os.path.exists(paths[item["clip"]]) else ""
            chains.append(sound_chain(at, item, store.tempo_chain(speed), keep, store.FPS, clean_a + store.SOUND_FORMAT))
            sounds.append("cf2a%s" % at)
    return video, sounds, inputs


def plan(project, store, end):
    """What the export plan says about V2, for the cut ending at frame end: clips laid, drafts among them, and clips
    with no take (left out). Empty when the project has no V2 items, so its plan stays as it was."""
    if not (project or {}).get(FIELD):
        return {}
    rows = [i for i in items(project) if int(i["start"]) < end]
    clips = {c["id"]: c for c in project.get("clips", [])}
    laid = drafts = 0
    for item in rows:
        clip = clips.get(item["clip"]) or {}
        take = store.active_take(clip)
        if take:
            laid += 1
            drafts += take.get("quality") == "draft" and clip.get("kind") != "footage"
    return {"v2": laid, "v2_drafts": drafts, "v2_missing": len(rows) - laid}


def slice_items(project, store, first, last):
    """The V2 items in frames first..last, moved to start at 0 and trimmed at both ends, like slice_project does with
    the timeline (a rated range of the cut keeps its V2)."""
    out = []
    for item in items(project):
        start, end = int(item["start"]), int(item["start"]) + store.item_length(item)
        if end <= first or start >= last:
            continue
        speed = store.clean_speed(item.get("speed"))
        head, tail = max(0, first - start), max(0, end - last)
        new = dict(item)
        in0, out0 = int(item["in"]), int(item["out"])
        new_in = min(out0 - 1, in0 + int(round(head * speed)))
        new_out = max(new_in + 1, out0 - int(round(tail * speed)))
        slice_len = max(1, min(end, last) - max(start, first))
        while new_out - new_in > 1 and int(round((new_out - new_in) / speed)) > slice_len:
            new_out -= 1
        new["in"] = new_in
        new["out"] = new_out
        new["start"] = max(start, first) - first
        if new["out"] - new["in"] >= 1:
            out.append(new)
    return out


async def nle_rows(project, store, api, place, sound_of):
    """V2 rows for cf_nle.build(v2=...), with concurrent cached audio probing."""
    clips = {c["id"]: c for c in project.get("clips", [])}
    candidates = []
    need_probe = []
    for item in items(project):
        clip = clips.get(item["clip"])
        take = store.active_take(clip) if clip else None
        if not take:
            continue
        path = api.output_path(take.get("subfolder"), take["file"])
        if not os.path.exists(path):
            continue
        candidates.append((item, clip, take, path))
        if path not in sound_of and path not in need_probe:
            need_probe.append(path)

    async def probe(path):
        try:
            await api.run_bytes(["ffmpeg", "-v", "error", "-i", path, "-map", "0:a:0", "-t", "0.05", "-f", "null", "-"])
            sound_of[path] = True
        except Exception:
            sound_of[path] = False

    if need_probe:
        await asyncio.gather(*(probe(p) for p in need_probe))
    return [{"name": clip.get("name") or clip["id"], "path": place(path), "frames": int(take.get("frames") or item["out"]),
             "start": int(item["start"]), "in": int(item["in"]), "out": int(item["out"]),
             "speed": float(item.get("speed") or 1.0), "has_audio": sound_of[path] and not item.get("muted")}
            for item, clip, take, path in candidates]
