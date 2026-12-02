"""Checks for rendering a clip again from its notes. Run with any Python 3: python scripts/h3-editor-cf/test_cf_region.py"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cf_region  # noqa: E402

TAKE = {"id": "t1", "file": "c_t1.mp4", "subfolder": "h3take_projects/p/clips", "frames": 124}
CLIP = {"id": "c1", "seed": 3}
NOTES = [
    {"id": "n2", "clip": "c1", "take": "t1", "frame": 40, "status": "open", "text": "a red door",
     "shape": {"type": "pin", "x": 0.5, "y": 0.5}},
    {"id": "n1", "clip": "c1", "take": "t1", "frame": 0, "status": "open", "text": "paint the cabin red",
     "shape": {"type": "rect", "x": 0.4, "y": 0.2, "w": 0.4, "h": 0.4}},
    {"id": "n3", "clip": "c1", "take": "t0", "frame": 0, "status": "open", "text": "older take", "shape": {"type": "pin", "x": 0.1, "y": 0.1}},
    {"id": "n4", "clip": "c1", "take": "t1", "frame": 0, "status": "resolved", "text": "done", "shape": {"type": "pin", "x": 0.1, "y": 0.1}},
    {"id": "n5", "clip": "c1", "take": "t1", "frame": 0, "status": "open", "text": "no mark", "shape": None},
]


def draft_graph():
    """The nodes a standard draft graph has around the take, with its refine chain (80 to 91)."""
    return {
        "10": {"class_type": "H3Take", "inputs": {"width": 1024, "height": 576, "length": 124, "prompt": "p",
                                                  "start_image": ["40", 0], "anchor": "start"}},
        "15": {"class_type": "SamplerCustomAdvanced", "inputs": {"latent_image": ["10", 1]}},
        "16": {"class_type": "VAEDecode", "inputs": {"samples": ["15", 0]}},
        "18": {"class_type": "CreateVideo", "inputs": {"images": ["91", 0]}},
        "20": {"class_type": "H3SaveHold", "inputs": {"latent": ["15", 0], "final": ["90", 0]}},
        "80": {"class_type": "EmptyMiniMaxH3LatentAV", "inputs": {"width": 1472, "height": 832, "length": 124}},
        "83": {"class_type": "H3RefineLatent", "inputs": {"take": ["80", 0]}},
        "88": {"class_type": "BasicGuider", "inputs": {"conditioning": ["10", 0]}},
        "90": {"class_type": "SamplerCustomAdvanced", "inputs": {"guider": ["88", 0], "latent_image": ["83", 0]}},
        "91": {"class_type": "VAEDecode", "inputs": {"samples": ["90", 0]}},
    }


def test_from_notes():
    edit = cf_region.from_notes({"notes": NOTES}, CLIP, TAKE)
    assert edit["notes"] == ["n1", "n2"] and edit["frame"] == 0 and edit["frames"] == 124
    assert edit["boxes"][0] == {"x": 0.4, "y": 0.2, "w": 0.4, "h": 0.4, "instruction": "paint the cabin red"}
    pin = edit["boxes"][1]
    assert abs(pin["x"] - 0.41) < 1e-9 and abs(pin["w"] - 0.18) < 1e-9   # a pin is a box around it
    assert cf_region.from_notes({"notes": NOTES[2:]}, CLIP, TAKE) is None   # nothing open and marked on this take


def test_route_holds_and_pastes_back():
    edit = cf_region.from_notes({"notes": NOTES}, CLIP, TAKE)
    graph = cf_region.route(draft_graph(), {"style": "Live-action"}, dict(CLIP, cf_region=edit))
    take = graph["10"]["inputs"]
    assert take["video_mode"] == "v2v" and take["keep"] == 0.0 and take["source_video"] == ["6", 0]
    assert take["region"][0] in graph and "Region 1: paint the cabin red." in take["prompt"]
    assert take["start_image"] == ["990", 0] and graph["990"]["inputs"]["width"] == 1024   # anchor at the take's size
    # the standard draft's refine chain is gone; the boxes go back into the source at its size
    assert not any(k in graph for k in cf_region.REFINE_CHAIN)
    assert graph["18"]["inputs"]["images"] == ["1000", 0]
    assert graph["1000"]["inputs"]["destination"] == ["6", 0] and "final" not in graph["20"]["inputs"]


def test_follows_the_marked_object():
    edit = cf_region.from_notes({"notes": NOTES}, CLIP, TAKE)
    edit["frame"] = 40
    graph = cf_region.route(draft_graph(), {}, dict(CLIP, cf_region=edit))
    kinds = [v["class_type"] for v in graph.values()]
    # one SAM3 detection per box on the note's frame, tracked forward and back from it
    assert kinds.count("SAM3_Detect") == 2 and kinds.count("SAM3_VideoTrack") == 2 and "ReverseImageBatch" in kinds
    assert graph["10"]["inputs"]["region"] == ["1112", 0] and graph["10"]["inputs"]["mid_frames"] == "40"
    # a fixed area stays a box
    edit["follow"] = False
    fixed = cf_region.route(draft_graph(), {}, dict(CLIP, cf_region=edit))
    assert "SAM3_VideoTrack" not in [v["class_type"] for v in fixed.values()]


def test_short_source_is_padded_to_the_take():
    # imported footage of 123 frames renders as a 124-frame take: v2v needs both of one length
    edit = cf_region.from_notes({"notes": NOTES}, CLIP, dict(TAKE, frames=123))
    graph = cf_region.route(draft_graph(), {}, dict(CLIP, cf_region=edit))
    src = graph["10"]["inputs"]["source_video"]
    assert src == ["1092", 0] and graph["1091"]["inputs"]["amount"] == 1
    assert graph["1000"]["inputs"]["destination"] == src


def test_range_retakes_only_those_frames():
    # I and O over frames 40 to 79 with no mark: the whole picture changes there, nothing is tracked
    notes = [{"id": "r1", "clip": "c1", "take": "t1", "frame": 40, "range": {"from": 40, "to": 79}, "status": "open",
              "text": "it starts to snow", "shape": None}]
    edit = cf_region.from_notes({"notes": notes}, CLIP, TAKE)
    assert edit["window"] == [40, 80] and edit["boxes"][0]["w"] == 1.0 and edit["follow"] is False
    graph = cf_region.route(draft_graph(), {}, dict(CLIP, cf_region=edit))
    region = graph["10"]["inputs"]["region"]
    assert graph[region[0]]["class_type"] == "ImageToMask"
    held = [v["inputs"]["amount"] for v in graph.values() if v["class_type"] == "RepeatImageBatch"]
    # only the range and a second each side render (90 frames, from 15): black, a soft ramp, the range, a ramp, black
    assert sum(held) == 90 and graph["6"]["inputs"] == {"file": "h3take_projects/p/clips/c_t1.mp4", "first": 15, "last": 105}
    assert graph["10"]["inputs"]["length"] == 90 and graph["10"]["inputs"]["hold_frames"] == 90
    # a range and a note without one: the whole take
    both = notes + [NOTES[1]]
    assert cf_region.from_notes({"notes": both}, CLIP, TAKE)["window"] is None


def test_range_renders_its_part_and_splices_it_in():
    take = dict(TAKE, frames=243)
    notes = [{"id": "r1", "clip": "c1", "take": "t1", "frame": 150, "range": {"from": 150, "to": 179}, "status": "open",
              "text": "she turns round", "shape": None}]
    edit = cf_region.from_notes({"notes": notes}, CLIP, take)
    graph = draft_graph()
    for node in ("10", "80"):
        graph[node]["inputs"]["length"] = 243
    graph = cf_region.route(graph, {}, dict(CLIP, cf_region=edit))
    assert cf_region.context_cut(edit, 243) == (120, 90)          # 30 frames + 2 x 24 = 78 -> 90 on the 5 + 17k grid
    assert graph["6"]["inputs"]["first"] == 120 and graph["6"]["inputs"]["last"] == 210
    assert graph["10"]["inputs"]["length"] == 90
    # the source's frames 0-119 and 210-242 around the rendered part, at its size, with the whole take's sound
    video = graph["18"]["inputs"]
    loads = sorted((v["inputs"]["first"], v["inputs"]["last"]) for k, v in graph.items()
                   if v["class_type"] == "H3LoadClip" and int(k) >= cf_region.SPLICE)
    assert loads == [(0, 120), (0, 243), (210, 243)]
    assert video["audio"] == [str(cf_region.SPLICE + 20), 1] and graph[video["images"][0]]["class_type"] == "ImageBatch"
    assert not any(v["class_type"] == "H3SaveHold" for v in graph.values())
    # the anchor frame is read where the note is in the take
    anchor = [v["inputs"] for k, v in graph.items() if v["class_type"] == "H3LoadClip" and k == str(cf_region.ANCHOR)]
    assert anchor == [{"file": "h3take_projects/p/clips/c_t1.mp4", "first": 150, "last": 151}]


def test_range_at_the_start_and_short_takes():
    at = lambda a, b, frames: cf_region.context_cut({"window": [a, b], "frames": frames}, frames)
    assert at(0, 20, 243) == (0, 73)            # nothing before it: the part starts at frame 0
    assert at(230, 243, 243) == (170, 73)       # at the end: the part ends on the last frame
    assert at(10, 100, 124) is None             # the cut would save less than a step: the whole take
    assert cf_region.context_cut({"window": None, "frames": 243}, 243) is None


def test_untouched_without_notes():
    graph = draft_graph()
    assert cf_region.route(graph, {}, CLIP) is graph and "80" in graph


if __name__ == "__main__":
    for name, test in sorted(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
