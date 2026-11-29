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


if __name__ == "__main__":
    for name, test in sorted(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
