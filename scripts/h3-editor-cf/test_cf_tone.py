"""Checks for the Film Studio shadow pass. Run with any Python 3: python scripts/h3-editor-cf/test_cf_tone.py"""
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cf_tone  # noqa: E402


def test_same_curve_as_the_app():
    # The app's approved curve (server/still-tone.ts); Film Studio must not drift from it.
    app = open(os.path.join(HERE, "..", "..", "server", "still-tone.ts"), encoding="utf-8").read()
    curve = re.search(r"STILL_TONE_FILTER = \"([^\"]+)\"", app).group(1)
    assert curve.startswith(cf_tone.CURVE) and cf_tone.CRUSHED_BLACK_SHARE == 0.015


def test_never_twice():
    assert cf_tone.wanted({"quality": "draft"}) and cf_tone.wanted({"quality": "final"})
    assert not cf_tone.wanted({"quality": "upscale"})            # an upscale of a take that was opened
    assert not cf_tone.wanted({"quality": "final", "upscaled": "t1"})   # as the editor queues an upscale (plan_upscale)
    assert not cf_tone.wanted({"quality": "draft", "cf_hold_toned": True})   # a notes render holding an opened take


def test_a_crushed_take_is_opened_then_finished():
    """The curve first (Film Studio takes are crushed from frame 0), then the app's toe hold and Cinema Clean (cf_finish)."""
    import asyncio, shutil, subprocess, tempfile
    if not shutil.which("ffmpeg"):
        return
    folder = tempfile.mkdtemp()
    try:
        path = os.path.join(folder, "take.mp4")
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x256:d=2:r=24",
                        "-f", "lavfi", "-i", "sine=f=440:d=2", "-vf", "curves=all='0/0 0.12/0.02 1/1',format=yuv420p",
                        "-c:v", "libx264", "-c:a", "aac", "-shortest", path], check=True)
        before = asyncio.run(cf_tone.black_share(path))
        done = asyncio.run(cf_tone.tone_take(path, {"quality": "draft"}))
        after = asyncio.run(cf_tone.black_share(path))
        assert done["black"] and done["black"] >= cf_tone.CRUSHED_BLACK_SHARE and done["finish"]["frames"] >= 40, done
        assert after < before * 0.8, (before, after)      # crushed shadows came back (the curve lifts 0 to 9/255)
        assert asyncio.run(cf_tone.tone_take(path, {"quality": "upscale"})) is None
    finally:
        shutil.rmtree(folder, ignore_errors=True)


if __name__ == "__main__":
    for name, test in sorted(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
