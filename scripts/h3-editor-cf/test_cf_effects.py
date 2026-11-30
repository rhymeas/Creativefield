"""The effects panel's export side (cf_effects). Run with any Python 3: python scripts/h3-editor-cf/test_cf_effects.py"""
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cf_effects  # noqa: E402


def test_the_editors_own_transitions_keep_their_ffmpeg_names():
    assert cf_effects.TRANSITIONS["dissolve"] == "fade"
    assert cf_effects.TRANSITIONS["black"] == "fadeblack"
    assert cf_effects.TRANSITIONS["wipe"] == "wipeleft"


def test_the_panel_and_the_export_list_the_same_effects():
    text = open(os.path.join(HERE, "editor", "cf-effects.js"), encoding="utf-8").read()
    ids = re.findall(r'\{ id: "(\w+)"', text)
    assert ids and set(ids) == set(cf_effects.TRANSITIONS)


def test_edge_fades_from_black_and_to_white():
    item = {"cf_edge": {"in": {"type": "black", "frames": 24}, "out": {"type": "white", "frames": 12}}}
    assert cf_effects.edge_chain(item, 100, 24) == (",fade=t=in:st=0.00000:d=1.00000:c=black"
                                                    ",fade=t=out:st=3.66667:d=0.50000:c=white")
    assert cf_effects.edge_audio(item, 100, 24) == "afade=t=in:st=0.00000:d=1.00000,afade=t=out:st=3.66667:d=0.50000,"


def test_no_edge_no_filter_and_a_fade_never_outlasts_the_clip():
    assert cf_effects.edge_chain({}, 100, 24) == "" and cf_effects.edge_audio({"cf_edge": None}, 100, 24) == ""
    assert cf_effects.edge_chain({"cf_edge": {"in": {"type": "magic", "frames": 24}}}, 100, 24) == ""
    assert cf_effects.edge_chain({"cf_edge": {"out": {"type": "black", "frames": 48}}}, 24, 24) == ",fade=t=out:st=0.00000:d=1.00000:c=black"


if __name__ == "__main__":
    for name, test in sorted(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
