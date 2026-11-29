"""apply.py must run twice on the same editor (2026-11-29: a second run stopped at hooks a later hook had rewritten,
and at stamped module imports). Run: python -m pytest scripts/h3-editor-cf/test_apply_hooks.py"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apply  # noqa: E402


def test_every_hook_has_a_sign():
    for _, hook, old, new in apply.HOOKS:
        assert apply.hook_sign(old, new), hook


def test_a_rewritten_hook_counts_as_applied():
    names = [h for _, h, _, _ in apply.HOOKS]
    file, hook, old, new = apply.HOOKS[names.index("render off in item menu")]
    sign = apply.hook_sign(old, new)
    later = next(h for h in apply.HOOKS[names.index(hook) + 1:] if h[0] == file and sign in h[2])
    assert apply.superseded(file, hook, sign, "..." + apply.hook_sign(later[2], later[3]) + "...")
    assert not apply.superseded(file, hook, sign, "nothing of it here")


def test_grade_per_clip_upgrades_the_old_two_line_form():
    old = apply.UPGRADES["grade per clip"][0]
    assert "item_filters" in old and old.endswith("\n")
    _, _, base, new = next(h for h in apply.HOOKS if h[1] == "grade per clip")
    assert "cf_grade.item_chain" in apply.hook_sign(base, new)
