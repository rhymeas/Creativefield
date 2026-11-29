"""Checks for linked clips saying how they join. Run with any Python 3: python scripts/h3-editor-cf/test_cf_link.py"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cf_link  # noqa: E402

PROJECT = {"clips": [
    {"id": "a", "action": "A seagull lands on the balcony railing next to Kip."},
    {"id": "b", "action": "Maya sits at her desk and builds an armband."},
    {"id": "f", "kind": "footage", "action": ""},
]}


def test_bridge_frames_both_sides_and_keeps_apart():
    clip = {"action": "Maya at her desk", "link": {"mode": "bridge", "a": {"clip": "a"}, "b": {"clip": "b"}}}
    text = cf_link.linked_action(PROJECT, clip, clip["action"])
    assert text.startswith("It begins where the previous shot ends: A seagull lands")
    assert "Maya at her desk It arrives where the next shot begins: Maya sits" in text
    assert text.endswith(cf_link.KEEP_APART)


def test_extends_and_footage():
    after = {"link": {"mode": "extend_after", "a": {"clip": "a"}}}
    assert "begins where" in cf_link.linked_action(PROJECT, after, "") and "arrives" not in cf_link.linked_action(PROJECT, after, "")
    before = {"link": {"mode": "extend_before", "a": {"clip": "b"}}}
    assert "arrives where the next shot begins: Maya sits" in cf_link.linked_action(PROJECT, before, "x")
    # a neighbour without words (imported footage) adds nothing but the rule
    footage = {"link": {"mode": "bridge", "a": {"clip": "f"}, "b": {"clip": "f"}}}
    assert cf_link.linked_action(PROJECT, footage, "go") == "go " + cf_link.KEEP_APART


def test_short_source_holds_what_there_is():
    # V9 N7 trimmed to 16 frames: 25 up to the cut with the handover, so a 22-frame hold on the picture only
    project = {"timeline": [{"id": "i", "clip": "br", "start": 674, "in": 30, "out": 191}]}
    clip = {"id": "br", "link": {"mode": "bridge", "hold": 39, "handover": 9, "a": {"first": 0, "last": 25}}}
    assert cf_link.fit_hold(project, clip) == 22 and clip["link"]["hold"] == 22
    assert project["timeline"][0]["in"] == 13 and cf_link.align_for(22) == "video" and cf_link.align_for(39) == "av"
    # long enough again: back to 39
    clip["link"]["a"]["last"] = 70
    assert cf_link.fit_hold(project, clip) == 39 and project["timeline"][0]["in"] == 30


def test_middle_picture_guides_each_pass():
    graph = {"10": {"class_type": "H3Take", "inputs": {"length": 175, "width": 1024, "height": 576, "mid_frames": ""}},
             "80": {"class_type": "H3Take", "inputs": {"length": 175, "width": 1472, "height": 832, "mid_frames": ""}}}
    clip = {"cf_mid": {"file": "m.png", "subfolder": "a"}, "link": {"mode": "bridge", "hold": 22}}
    assert cf_link.add_mid(graph, clip)
    assert graph["10"]["inputs"]["mid_frames"] == "98" and graph["10"]["inputs"]["mid_images.mid_image_0"] == ["1211", 0]
    assert graph["1212"]["inputs"]["width"] == 1472   # the refine pass gets the picture at its own size
    assert not cf_link.add_mid({"10": {"class_type": "H3Take", "inputs": {}}}, {"link": {"mode": "bridge"}})
    # a plain shot: its middle frame, no hold
    plain = {"10": {"class_type": "H3Take", "inputs": {"length": 124, "width": 1024, "height": 576, "mid_frames": ""}}}
    assert cf_link.add_mid(plain, {"cf_mid": {"file": "m.png"}}) and plain["10"]["inputs"]["mid_frames"] == "62"
    assert not cf_link.add_mid(plain, {"cf_mid": {"file": "m.png"}, "link": {"mode": "extend_after"}})


def test_plain_clip_unchanged():
    assert cf_link.linked_action(PROJECT, {"action": "x"}, "x") == "x"


if __name__ == "__main__":
    for name, test in sorted(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
