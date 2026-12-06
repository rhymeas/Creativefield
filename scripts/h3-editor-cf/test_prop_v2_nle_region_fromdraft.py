"""Property-based tests for cf_v2, cf_nle, cf_region, and cf_fromdraft (BUG-2.1, 3.1-3.3, 8.1-8.3, 8.7, 8.9-8.11, 11.7)."""
import os
import re
import types
import cf_fromdraft
import cf_grade
import cf_nle
import cf_region
import cf_v2
from _prop import bools, floats, given, ints, lists


@given(ints(5, 240), ints(1, 200), ints(1, 240), floats(0.25, 4.0))
def test_prop_fromdraft_used_end_with_nest_speed_bug_2_1_8_2_8_7(item_in, dur, use_len, speed):
    """BUG-2.1, 8.2 & 8.7: used_end accounts for speed & bridge/extend hold bounds inside nests."""
    item_out = item_in + dur
    use_out = min(2000, use_len)
    proj = {
        "timeline": [],
        "cf_v2": [],
        "cf_nests": [{"id": "n1", "items": [{"clip": "c1", "in": item_in, "out": item_out, "start": 0, "speed": speed}]}],
        "cf_nest_uses": [{"nest": "n1", "in": 0, "out": use_out}],
    }
    got = cf_fromdraft.used_end(proj, "c1")
    assert 0 <= got <= item_out


@given(ints(5, 240), ints(5, 240), ints(640, 2560), ints(360, 1440))
def test_prop_fromdraft_window_and_fit_bug_8_1_8_3(used, total, w, h):
    """BUG-8.1 & 8.3: window is legal H3 length <= total; fit reduces size in 32px steps when over budget."""
    total = max(5, 5 + ((total - 5) // 17) * 17)
    win = cf_fromdraft.window(used, total)
    assert win <= total
    if used and used < total and win < total:
        assert (win - 5) % 17 == 0
    fw, fh = cf_fromdraft.fit(total, w, h)
    assert fw > 0 and fh > 0
    if total * w * h > cf_fromdraft.FINAL_BUDGET:
        assert fh % 32 == 0 and fw % 32 == 0


@given(ints(40, 400), ints(0, 300), ints(2, 100))
def test_prop_region_context_cut_and_box_bounds_bug_8_9_8_10_8_11(total, start, span):
    """BUG-8.9, 8.10 & 8.11: context_cut stays inside [0, total] on H3 grid covering [a, b]; static mask uses batch 0."""
    total = 5 + ((total - 5) // 17) * 17
    a = min(start, max(0, total - 5))
    b = min(total, a + span)
    res = cf_region.context_cut({"window": [a, b], "frames": total}, total)
    if res is not None:
        first, count = res
        assert (count - 5) % 17 == 0
        assert 0 <= first and first + count <= total
        assert first <= a and b <= first + count
        assert count + 17 <= total
    # Static mask (follow=False, window=None) indexes batch_index: 0 regardless of edit frame
    g = {"10": {"class_type": "H3Take", "inputs": {"width": 832, "height": 480}},
         "80": {"class_type": "H3Take", "inputs": {"width": 1280, "height": 736}}}
    edit = {"boxes": [{"x": -0.2, "y": 1.3, "w": 2.0, "h": 0.5, "instruction": "fix"}], "follow": False}
    cf_region.mask_nodes(g, edit, 832, 480)
    assert 0 <= g["930"]["inputs"]["x"] <= 832 - 8
    assert 0 <= g["930"]["inputs"]["y"] <= 480 - 8
    assert 8 <= g["910"]["inputs"]["width"] <= 832
    assert 8 <= g["910"]["inputs"]["height"] <= 480
    cf_region.anchor_nodes(g, edit, "p.mp4", min(b, 20), ["r", 0])
    assert g["979"]["inputs"]["batch_index"] == 0


@given(ints(1, 100), floats(0.0, 4.0), floats(0.0, 4.0), floats(0.01, 2.0))
def test_prop_nle_fade_filter_monotone_bug_11_7(frames, fi, fo, gain):
    """BUG-11.7: _level_filter emits strictly non-decreasing fade keyframe times inside [0, frames]."""
    xml = cf_nle._level_filter(gain, fade_in=fi, fade_out=fo, frames=frames)
    assert "<effectid>audiolevels</effectid>" in xml
    whens = [int(m) for m in re.findall(r"<when>(\d+)</when>", xml)]
    assert whens == sorted(whens)
    assert all(0 <= w <= frames for w in whens)


def _dummy_store():
    return types.SimpleNamespace(
        FPS=24,
        SOUND_FORMAT="aformat=sample_rates=48000",
        clean_speed=lambda s: float(s or 1.0),
        item_length=lambda i: max(1, int(round((int(i["out"]) - int(i["in"])) / float(i.get("speed") or 1.0)))),
        tempo_chain=lambda s: f"atempo={s:.3f}" if abs(s - 1.0) > 1e-4 else "",
        cf_grade=types.SimpleNamespace(item_chain=lambda p, c: ""),
        active_take=lambda c: {"id": "t1", "file": "clip.mp4", "frames": 100},
    )


@given(lists(ints(1, 200), min_len=1, max_len=6), bools(), bools())
def test_prop_v2_lay_and_slice_bounds_bug_3_1_3_2_3_3(durs, mute_second, hide_v1):
    """BUG-3.1, 3.2 & 3.3: lay builds valid overlay/audio chains, below_rows tracks V2+V1-hidden, slice_items bounds."""
    items = []
    pos = 0
    for i, d in enumerate(durs):
        items.append({"clip": f"c{i}", "start": pos, "in": 0, "out": d, "speed": 1.0, "muted": (i == 1 and mute_second)})
        pos += d + 2
    clips = [{"id": f"c{i}", "file": f"nonexistent_{i}.mp4", "subfolder": ""} for i in range(len(durs))]
    paths = {f"c{i}": f"nonexistent_{i}.mp4" for i in range(len(durs))}
    store = _dummy_store()
    proj = {"clips": clips, "cf_v2": items, "cf_hide_v1": hide_v1}
    args, chains = [], []
    vid, sounds, inputs = cf_v2.lay(proj, store, args, chains, paths, "v0", pos, "fps=24", 1)
    assert inputs == len(durs)
    assert vid == f"cf2o{len(durs)}"
    if hide_v1:
        assert any("color=black:t=fill[cf1h]" in c for c in chains)
    if len(durs) >= 2 and mute_second:
        assert "cf2a2" not in sounds
    # BUG-3.2: below_rows includes overlapping V2 clip and hidden-V1 marker
    rows = cf_v2.below_rows(proj, {"start": 0, "frames": max(1, pos)}, store.active_take, store.item_length, store.clean_speed)
    assert any(r[6] == "v2" for r in rows)
    if hide_v1:
        assert any(r[6] == "hidden" for r in rows)
    # Slow speed slicing stays strictly >= 1 frame output length
    slices = cf_v2.slice_items(
        {"cf_v2": [{"clip": "c0", "start": 0, "in": 0, "out": 1, "speed": 0.25}]},
        store, 0, 10,
    )
    assert slices[0]["out"] >= 1
