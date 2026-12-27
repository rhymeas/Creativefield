"""CreativeField's hooks add no failure toast and no browser dialog, and a failed render keeps its settings.
Run: python -m pytest scripts/h3-editor-cf/test_cf_problem.py"""
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apply  # noqa: E402

FORBIDDEN = re.compile(r"(?<![\w.])(?:alert|confirm)\(|\btoast\([^;]*(?:\berror\b|\.message\b|, true\))")


def test_no_hook_adds_a_failure_toast_or_a_browser_dialog():
    found = []
    for file, hook, old, new in apply.HOOKS:
        added = [line for line in new.splitlines() if line not in old.splitlines()]
        found += ["%s: %s: %s" % (file, hook, line.strip()) for line in added if FORBIDDEN.search(line)]
    assert found == []


def test_a_failed_render_keeps_its_settings_for_try_again():
    new = next(n for f, h, _, n in apply.HOOKS if h == "a failed render keeps its settings")
    body = "if True:\n" + new
    clip = {}
    # The job of an upscale says quality "final" (project.plan_upscale): the take it enlarges makes it an upscale.
    exec(body, {"clip": clip, "message": "boom", "job": {"quality": "final", "upscaled": "t1", "detail": 0, "upscaler": "seedvr2"}})
    assert clip["cf_failed"] == {"quality": "upscale", "detail": 0, "upscaler": "seedvr2"}
    exec(body, {"clip": clip, "message": "boom", "job": {"quality": "final", "detail": True, "upscaler": "sharp"}})
    assert clip["cf_failed"] == {"quality": "final"}
