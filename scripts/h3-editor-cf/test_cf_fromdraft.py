"""A final keeps the approved draft (cf_fromdraft). Run with any Python 3: python scripts/h3-editor-cf/test_cf_fromdraft.py"""
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "..", "..", "..", "..", "AI", "CreativeField", "HyperFlowWorker", "worker", "custom_nodes", "comfyui-h3-editor"))
import cf_fromdraft  # noqa: E402


def active(clip):
    return next((t for t in clip["takes"] if t["id"] == clip.get("active")), clip["takes"][-1])


def setup():
    root = tempfile.mkdtemp()
    os.makedirs(os.path.join(root, "p", "clips"))
    open(os.path.join(root, "p", "clips", "c1_t1.hold.safetensors"), "w").close()
    saved = {"action": "@Ingrid steers", "camera": "Medium", "cast": ["pingrid", "pwheel"]}
    take = {"id": "t1", "quality": "draft", "file": "c1_t1_00001_.mp4", "subfolder": "p/clips", "saved": dict(saved)}
    clip = {"id": "c1", "action": "@Ingrid steers", "camera": "Medium", "cast": ["pwheel", "pingrid"], "takes": [take]}
    return root, clip, take


def test_a_final_keeps_an_unchanged_draft():
    root, clip, take = setup()
    kept = cf_fromdraft.source_take({}, clip, "final", active, root)
    assert kept["id"] == take["id"] and kept["cf_used"] == 0 and "cf_used" not in take   # a copy that knows what the cut shows
    assert cf_fromdraft.source_take({}, clip, "draft", active, root) is None          # a draft is a new draft


def test_a_changed_shot_gets_a_fresh_final():
    root, clip, _ = setup()
    clip["action"] = "@Ingrid steers into the storm"
    assert cf_fromdraft.source_take({}, clip, "final", active, root) is None
    root, clip, _ = setup()
    clip["cast"] = ["pingrid"]
    assert cf_fromdraft.source_take({}, clip, "final", active, root) is None


def test_only_drafts_with_their_latents():
    root, clip, take = setup()
    take["quality"] = "final"
    assert cf_fromdraft.source_take({}, clip, "final", active, root) is None
    root, clip, take = setup()
    take["upscaled"] = "t0"
    assert cf_fromdraft.source_take({}, clip, "final", active, root) is None
    root, clip, take = setup()
    os.remove(os.path.join(root, "p", "clips", "c1_t1.hold.safetensors"))
    assert cf_fromdraft.source_take({}, clip, "final", active, root) is None
    root, clip, _ = setup()
    clip["link"] = {"mode": "extend"}
    assert cf_fromdraft.source_take({}, clip, "final", active, root) is None


def test_route_replaces_the_first_pass():
    graph = {k: {"class_type": "X", "inputs": {}} for k in ("13", "15", "16", "17", "20", "80", "82", "83", "87", "90", "91")}
    graph["82"]["inputs"]["samples"] = ["15", 0]
    graph["90"]["inputs"]["sigmas"] = ["87", 1]
    _, _, take = setup()
    out = cf_fromdraft.route(graph, take)
    assert out["700"] == {"class_type": "H3HoldLatent", "inputs": {"file": "p/clips/c1_t1_00001_.mp4", "which": "final", "frames": 0}}   # 0: the whole take
    assert out["82"]["inputs"]["samples"] == ["700", 0] and out["90"]["inputs"]["sigmas"] == ["87", 0]
    assert out["87"] == {"class_type": "ManualSigmas", "inputs": {"sigmas": cf_fromdraft.TAIL}}
    assert out["17"]["inputs"]["samples"] == ["90", 0] and out["20"]["inputs"] == {"latent": ["700", 0], "final": ["90", 0]}
    assert not {"13", "15", "16"} & set(out)
    assert cf_fromdraft.route({"10": {}}, take) == {"10": {}}                            # no refine: left alone


def test_a_final_from_its_draft_stays_within_the_gpu():
    """The 8 s heist D1 crashed the worker in the redraw at 1920 (2026-11-29); 5 s at 1920 rendered. A final from its
    draft is never sent above that budget: the whole 8 s is drawn smaller instead of refused (2026-11-30)."""
    graph = {k: {"class_type": "X", "inputs": {}} for k in ("80", "82", "83", "90", "91")}
    graph["80"]["inputs"].update(width=1920, height=1088)
    _, _, take = setup()
    take["frames"] = 192
    out = cf_fromdraft.route(graph, take)
    size = out["80"]["inputs"]
    assert 192 * size["width"] * size["height"] <= cf_fromdraft.FINAL_BUDGET and size["width"] < 1920
    graph["80"]["inputs"].update(width=1920, height=1088)
    take["frames"] = 121
    out = cf_fromdraft.route(graph, take)
    assert out["700"]["class_type"] == "H3HoldLatent" and out["80"]["inputs"]["width"] == 1920   # 5 s keeps 1920
    cf_fromdraft.check_length(192, 1280, 720)                                          # smaller finals may run longer
    try:
        cf_fromdraft.check_length(192, 1920, 1088, "v11 D1")                           # the budget itself is unchanged
    except ValueError as e:
        assert "8.0 s" in str(e)
    else:
        raise AssertionError("192 frames at 1920 is over the budget")


def test_any_final_graph_is_checked():
    """An extension renders a fresh final (no draft kept): its refine take is checked too."""
    graph = {"10": {"inputs": {"width": 1344, "height": 768, "length": 193}},
             "80": {"inputs": {"width": 1920, "height": 1088, "length": 193}}}
    try:
        cf_fromdraft.check_graph(graph, "v11 D1")
    except ValueError as e:
        assert str(e).startswith("v11 D1 is 8.0 s")
    else:
        raise AssertionError("an 8 s fresh final at 1920 must be refused")
    graph["80"]["inputs"]["length"] = 121
    cf_fromdraft.check_graph(graph)                                                    # 5 s renders
    cf_fromdraft.check_graph({"10": {"inputs": {"width": 1472, "height": 832, "length": 193}}})   # a draft-sized take fits


def test_only_what_the_cut_shows_is_redrawn():
    """Heist v11 D1 (user 2026-11-30): a 192-frame draft shown 30-102 on V1 and 102-138 inside Nest 1 (the nest shows
    its first 36 frames). The final redraws frames 0-141, the first legal length that covers 138, at a size that fits."""
    project = {"timeline": [{"clip": "d1", "in": 30, "out": 102},
                            {"clip": "d1", "in": 102, "out": 156, "cf_nest": {"use": "u"}}],   # a nest's piece: counted via its use
               "cf_nests": [{"id": "n", "items": [{"clip": "d1", "start": 0, "in": 102, "out": 156}]}],
               "cf_nest_uses": [{"id": "u", "nest": "n", "in": 0, "out": 36}]}
    assert cf_fromdraft.used_end(project, "d1") == 138
    assert cf_fromdraft.used_end(project, "other") == 0
    assert cf_fromdraft.used_end({"cf_v2": [{"clip": "d1", "in": 0, "out": 60}]}, "d1") == 60
    assert cf_fromdraft.window(138, 192) == 141
    assert cf_fromdraft.window(0, 192) == 192 and cf_fromdraft.window(192, 192) == 192 and cf_fromdraft.window(190, 192) == 192
    w, h = cf_fromdraft.fit(141, 1920, 1088)
    assert (w, h) != (1920, 1088) and w % 32 == 0 and h % 32 == 0 and 141 * w * h <= cf_fromdraft.FINAL_BUDGET
    assert abs(w / h - 1920 / 1088) < 0.03                                             # same shape
    assert cf_fromdraft.fit(121, 1920, 1088) == (1920, 1088)                           # 5 s fits as it is


def test_route_cuts_and_fits():
    graph = {key: {"inputs": {}} for key in ("10", "13", "15", "16", "82", "83", "90", "91")}
    graph["80"] = {"inputs": {"width": 1920, "height": 1088, "length": 145}}
    graph["10"]["inputs"]["length"] = 145
    take = {"clip": "v11 D1", "file": "a.mp4", "subfolder": "p", "frames": 192, "cf_used": 138}
    out = cf_fromdraft.route(graph, take)
    assert out[cf_fromdraft.LOADER]["inputs"]["frames"] == 141
    assert out["80"]["inputs"]["length"] == 141 and out["10"]["inputs"]["length"] == 141
    assert out["80"]["inputs"]["width"] == out["82"]["inputs"]["width"] < 1920


def test_a_fresh_final_is_cut_and_fitted_when_its_end_holds_nothing():
    """Heist v11 D1 is an extension (it never keeps its draft): its fresh 8 s final is cut to frames 0-141 and fitted."""
    project = {"timeline": [{"clip": "d1", "in": 30, "out": 102}]}
    graph = lambda: {"10": {"inputs": {"length": 192, "width": 1344, "height": 768}},
                     "80": {"inputs": {"length": 192, "width": 1920, "height": 1088}}, "82": {"inputs": {"width": 1920, "height": 1088}}}
    clip = {"id": "d1", "name": "v11 D1", "link": {"mode": "extend_after", "hold": 39}}
    out = cf_fromdraft.fit_fresh(graph(), project, clip)
    assert out["80"]["inputs"]["length"] == out["10"]["inputs"]["length"] == 107          # covers 102
    assert out["80"]["inputs"]["width"] == 1920                                          # 107 frames fit at 1920
    project["timeline"][0]["out"] = 20                                                   # shows less than it holds
    assert cf_fromdraft.fit_fresh(graph(), project, clip)["80"]["inputs"]["length"] == 39
    # A bridge, a backwards extension or a pinned last frame keeps its whole length and is drawn a little smaller instead
    # of refused (user 2026-12-06: "Bridge from SA is 8.0 s ..."; "as a user you just want it to work").
    for held_at_end in ({"id": "d1", "link": {"mode": "bridge", "hold": 39}}, {"id": "d1", "link": {"mode": "extend_before", "hold": 39}},
                        {"id": "d1", "last": {"file": "x"}}):
        out = cf_fromdraft.fit_fresh(graph(), {"timeline": [{"clip": "d1", "in": 0, "out": 50}]}, held_at_end)
        size = out["80"]["inputs"]
        assert size["length"] == out["10"]["inputs"]["length"] == 192                    # left whole
        assert size["width"] < 1920 and size["width"] == out["82"]["inputs"]["width"]     # smaller, and not refused
        assert 192 * size["width"] * size["height"] <= cf_fromdraft.FINAL_BUDGET
        assert abs(size["width"] / size["height"] - 1920 / 1088) < 0.03                    # same shape


if __name__ == "__main__":
    for name, test in sorted(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
