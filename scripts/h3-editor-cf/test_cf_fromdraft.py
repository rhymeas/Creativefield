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
    assert cf_fromdraft.source_take({}, clip, "final", active, root) is take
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
    assert out["700"] == {"class_type": "H3HoldLatent", "inputs": {"file": "p/clips/c1_t1_00001_.mp4", "which": "final"}}
    assert out["82"]["inputs"]["samples"] == ["700", 0] and out["90"]["inputs"]["sigmas"] == ["87", 0]
    assert out["87"] == {"class_type": "ManualSigmas", "inputs": {"sigmas": cf_fromdraft.TAIL}}
    assert out["17"]["inputs"]["samples"] == ["90", 0] and out["20"]["inputs"] == {"latent": ["700", 0], "final": ["90", 0]}
    assert not {"13", "15", "16"} & set(out)
    assert cf_fromdraft.route({"10": {}}, take) == {"10": {}}                            # no refine: left alone


def test_a_final_too_long_for_the_gpu_is_refused():
    """The 8 s heist D1 crashed the worker in the redraw (2026-11-29); 5 s at 1920 rendered."""
    graph = {k: {"class_type": "X", "inputs": {}} for k in ("80", "82", "83", "90", "91")}
    graph["80"]["inputs"].update(width=1920, height=1088)
    _, _, take = setup()
    take["frames"] = 192
    try:
        cf_fromdraft.route(graph, take)
    except ValueError as e:
        assert "8.0 s" in str(e) and "keep the draft" in str(e)
    else:
        raise AssertionError("an 8 s final at 1920 must be refused")
    take["frames"] = 121
    assert cf_fromdraft.route(graph, take)["700"]["class_type"] == "H3HoldLatent"     # 5 s still renders
    cf_fromdraft.check_length(192, 1280, 720)                                          # smaller finals may run longer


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


if __name__ == "__main__":
    for name, test in sorted(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
