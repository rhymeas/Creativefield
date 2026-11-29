"""The Detail pass segment read by the Film Studio (cf_detail.py) from the one shared definition. Run: python test_cf_detail.py"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cf_detail  # noqa: E402

BIND = {"frames": "91", "reference": "50", "model": "1", "clip": "2", "vae": "3", "audio_vae": "4", "sampler": "11"}


def links(nodes):
    for node in nodes.values():
        for value in node["inputs"].values():
            if isinstance(value, list) and len(value) == 2 and isinstance(value[0], str):
                yield value[0]


def test_every_placeholder_is_bound():
    seg = cf_detail.segment(BIND, "Squarehead in the alley.", 4242)
    assert "detail:paste" in seg and "detail:colour" not in seg and "detail:dlss" not in seg and not any(k.startswith("_") for k in seg)
    assert seg["detail:box"]["inputs"]["max_area"] == 0.04
    assert all(not str(v).startswith("$") for n in seg.values() for v in n["inputs"].values() if not isinstance(v, list))
    for target in links(seg):
        assert target in seg or target in BIND.values(), target
    assert seg["detail:sample"]["inputs"]["noise_seed"] == 4242
    assert seg["detail:cond"]["inputs"]["prompt"].startswith("Squarehead in the alley. Sharp, natural faces")
    assert seg["detail:box"]["inputs"]["images"] == ["91", 0] and seg["detail:box"]["inputs"]["reference"] == ["50", 0]


def test_the_definition_is_the_shared_file():
    shared = json.load(open(os.path.join(HERE, "..", "detail-pass", "segment.api.json"), encoding="utf-8"))
    seg = cf_detail.segment(BIND, "x", 1)
    assert set(seg) == {k for k in shared if not k.startswith("_")}


def test_a_missing_binding_is_refused():
    try:
        cf_detail.segment({k: v for k, v in BIND.items() if k != "vae"}, "x", 1)
    except ValueError as error:
        assert "vae" in str(error)
    else:
        raise AssertionError("no error")


def film_graph(first=False, people=1):
    """The node ids a Film Studio render graph uses (project.render_graph)."""
    g = {k: {"class_type": c, "inputs": {}} for k, c in (("1", "H3HyperFlowLoader"), ("2", "CLIPLoader"), ("3", "VAELoader"),
                                                          ("4", "VAELoader"), ("11", "KSamplerSelect"), ("91", "VAEDecode"))}
    g["14"] = {"class_type": "RandomNoise", "inputs": {"noise_seed": 4242}}
    g["10"] = {"class_type": "BExplainsRefPackToH3", "inputs": {"prompt": "<Character 1> in the alley."}}
    g["18"] = {"class_type": "CreateVideo", "inputs": {"images": ["91", 0]}}
    for i in range(people):
        g["5%d" % i] = {"class_type": "H3LoadStill", "inputs": {"file": "p%d.png" % i}}
        g["30%d" % i] = {"class_type": "BExplainsH3EncodeImages", "inputs": {"images": ["5%d" % i, 0], "name": "P%d" % i}}
        g["32%d" % i] = {"class_type": "BExplainsAddRefPack", "inputs": {"refpack": ["30%d" % i, 0], "role": "character"}}
    if first:
        g["40"] = {"class_type": "H3LoadStill", "inputs": {"file": "first.png"}}
        g["340"] = {"class_type": "BExplainsH3EncodeImages", "inputs": {"images": ["40", 0], "name": "first frame"}}
        g["345"] = {"class_type": "BExplainsAddRefPack", "inputs": {"refpack": ["340", 0], "role": "reference"}}
    return g


def test_drafts_are_left_alone():
    g = film_graph()
    assert cf_detail.apply(g, "draft") == film_graph()


def test_a_start_still_anchors_the_letters_as_in_create_video():
    g = cf_detail.apply(film_graph(first=True), "final")
    assert g["18"]["inputs"]["images"] == ["detail:paste", 0]
    assert g["detail:box"]["inputs"]["reference"] == ["40", 0] and "detail:anchor" in g and "detail:layout" not in g
    assert g["detail:cond"]["inputs"]["prompt"].startswith("<Character 1> in the alley.")


def test_one_person_without_a_start_still_gets_the_layout():
    g = cf_detail.apply(film_graph(), "final")
    assert g["detail:layout"]["inputs"]["picture"] == ["50", 0] and g["detail:box"]["inputs"]["reference"] == ["detail:layout", 0]
    assert "detail:anchor" not in g and g["detail:sample"]["inputs"]["positive"] == ["detail:cond", 0]
    for target in links(g):
        assert target in g, target


def test_two_people_only_sharpen():
    g = cf_detail.apply(film_graph(people=2), "final")
    assert "detail:layout" not in g and g["detail:box"]["inputs"]["reference"] == ["91", 0] and "detail:anchor" not in g


if __name__ == "__main__":
    for name, test in sorted(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
