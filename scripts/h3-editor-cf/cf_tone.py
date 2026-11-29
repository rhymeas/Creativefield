"""Film Studio takes get the app's shadow fix (user 2026-11-26: "das Schwarz und Farbcrushen ist wieder ein Problem").

H3 crushes its blacks: hair, cloth and faces in shade lose detail and dark colours clip. The app opens them on every
H3-Image still (server/still-tone.ts,/2457); Film Studio renders went around it, and measured 2.7 to 5.6 %
pure black against 1.1 % for app renders. Each finished take is measured on a few frames; a crushed one is
re-encoded with the same toe-only curve in 16-bit RGB: black stays dark, shadow detail and dark colours come back,
mid-tones and highlights stay as made. Sound is copied. A take that is already open is left alone, and so are
upscales and notes renders of a take that was opened, so the curve is never applied twice.
"""
import asyncio
import os

import numpy as np

CURVE = "format=gbrp16le,curves=master='0/0.035 0.08/0.11 0.25/0.265 0.5/0.5 0.75/0.75 1/1'"   # = STILL_TONE_FILTER
BLACK_LUMA = 15
CRUSHED_BLACK_SHARE = 0.015


async def _run(args, capture=False):
    process = await asyncio.create_subprocess_exec(*args, stdout=asyncio.subprocess.PIPE if capture else asyncio.subprocess.DEVNULL,
                                                   stderr=asyncio.subprocess.PIPE)
    out, err = await process.communicate()
    if process.returncode != 0:
        raise RuntimeError((err or b"").decode("utf-8", "replace")[-400:])
    return out


async def black_share(path):
    """Share of pure-black pixels over one frame a second, from 512 px wide grey copies."""
    out = await _run(["ffmpeg", "-v", "error", "-i", path, "-vf", "select='not(mod(n\\,24))',scale=512:-2,format=gray",
                      "-fps_mode", "passthrough", "-f", "rawvideo", "-"], capture=True)
    gray = np.frombuffer(out, np.uint8)
    return float((gray <= BLACK_LUMA).mean()) if gray.size else 0.0


def wanted(job):
    """Whether this job's take may be opened: not an upscale of a take, not a hold of an opened take."""
    # The editor queues an upscale as quality "final" with "upscaled" naming its source take, so both are checked
    # (an approved draft upscaled on 2026-11-27 was opened twice: black 23.6 % -> 3.4 %, milky).
    return job.get("quality") != "upscale" and not job.get("upscaled") and not job.get("cf_hold_toned")


async def tone_take(path, job):
    """Open a crushed take in place. Returns the black share it had when it was opened, else None."""
    if not wanted(job):
        return None
    try:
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
    except Exception as error:   # a failed tone pass keeps the take as made
        print("[CreativeField] tone pass skipped for %s: %s" % (os.path.basename(path), error))
        return None
