"""Film Studio takes get the app's shadow fix (user 2026-11-26: "das Schwarz und Farbcrushen ist wieder ein Problem").

H3 crushes its blacks: hair, cloth and faces in shade lose detail and dark colours clip. The app opens them on every
H3-Image still (server/still-tone.ts,/2457); Film Studio renders went around it, and measured 2.7 to 5.6 %
pure black against 1.1 % for app renders. Each finished take is measured on a few frames; a crushed one is
re-encoded with the same toe-only curve in 16-bit RGB: black stays dark, shadow detail and dark colours come back,
mid-tones and highlights stay as made. Sound is copied. A take that is already open is left alone, and so are
upscales and notes renders of a take that was opened, so the curve is never applied twice.

Then every take gets the app's per-clip finish (cf_finish.py,): the toe hold keeps later frames from sinking
below the opening, and Cinema Clean takes out shimmer. The curve has to come first: Film Studio takes are crushed from
their first frame (16-31 % pure black on 2026-12-06, output/experiments/video-ladder/finishq), and the hold alone only
lifts frames that sink below the opening, so it left them at 16-30 %; the app opens its start picture before the video
for the same reason (server/still-tone.ts).
"""
import asyncio
import os

import numpy as np

try:
    from . import cf_finish
except ImportError:
    import cf_finish

_OPEN = cf_finish.config()["open"]   # native-workflows/video-finish.json, shared with the app (server/video-toe-hold.ts)
CURVE = cf_finish.open_filter()      # the points of the approved still curve (server/still-tone.ts)
BLACK_LUMA = _OPEN["black_luma"]
CRUSHED_BLACK_SHARE = _OPEN["crushed_share"]


async def _run(args, capture=False):
    process = await asyncio.create_subprocess_exec(*args, stdout=asyncio.subprocess.PIPE if capture else asyncio.subprocess.DEVNULL,
                                                   stderr=asyncio.subprocess.PIPE)
    out, err = await process.communicate()
    if process.returncode != 0:
        raise RuntimeError((err or b"").decode("utf-8", "replace")[-400:])
    return out


async def black_share(path):
    """Share of pure-black pixels over one frame a second, from small grey copies (server/video-toe-hold.ts blackShare)."""
    view = "select='not(mod(n\\,%d))',scale=%d:-2,format=gray" % (_OPEN["every_frames"], _OPEN["measure_width"])
    out = await _run(["ffmpeg", "-v", "error", "-i", path, "-vf", view,
                      "-fps_mode", "passthrough", "-f", "rawvideo", "-"], capture=True)
    gray = np.frombuffer(out, np.uint8)
    return float((gray <= BLACK_LUMA).mean()) if gray.size else 0.0


def wanted(job):
    """Whether this job's take may be opened: not an upscale of a take, not a hold of an opened take."""
    # The editor queues an upscale as quality "final" with "upscaled" naming its source take, so both are checked
    # (an approved draft upscaled on 2026-11-27 was opened twice: black 23.6 % -> 3.4 %, milky).
    return job.get("quality") != "upscale" and not job.get("upscaled") and not job.get("cf_hold_toned")


async def open_take(path):
    """The shadow curve on a crushed take, in place. Returns the black share it had, else None."""
    share = await black_share(path)
    if share < CRUSHED_BLACK_SHARE:
        return None
    temporary = os.path.splitext(path)[0] + ".tone.mp4"
    try:
        await _run(["ffmpeg", "-y", "-v", "error", "-i", path, "-map", "0:v:0", "-map", "0:a?", "-vf", CURVE + ",format=yuv420p",
                    "-c:v", "libx264", "-crf", "12", "-preset", "medium", "-color_range", "tv", "-c:a", "copy",
                    "-movflags", "+faststart", temporary])
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.remove(temporary)
    return round(share, 4)


async def finish_take(path):
    """The app's toe hold and Cinema Clean, in place. Returns {"lift": 1/255, "held": bool, "frames": n}."""
    temporary = os.path.splitext(path)[0] + ".finish.mp4"
    try:
        result = await asyncio.to_thread(cf_finish.finish_file, path, temporary)
        os.replace(temporary, path)
        return result
    finally:
        if os.path.exists(temporary):
            os.remove(temporary)


async def tone_take(path, job):
    """Opens a crushed take, then finishes it the app's way. Returns what was done ({"black": share or None,
    "finish": {...}}), else None. A failed step keeps the take as it was after the step before."""
    if not wanted(job):
        return None
    done = {}
    for key, step in (("black", open_take), ("finish", finish_take)):
        try:
            done[key] = await step(path)
        except Exception as error:   # a failed pass keeps the take as made
            print("[CreativeField] %s pass skipped for %s: %s" % (key, os.path.basename(path), error))
    return done if done.get("black") or done.get("finish") else None
