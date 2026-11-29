"""The colour card (cf_colour.py) and its JavaScript twin (editor/cf-colour.js). Run: python test_cf_colour.py"""
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cf_colour  # noqa: E402

CROSSING = {"approach": "one", "main": "cold slate blue", "accent": "small warm amber points", "saturation": "low",
            "contrast": "medium", "black": "lifted", "highlights": "soft"}


def test_words_write_results_not_sources_or_cameras():
    text = cf_colour.words(cf_colour.clean(CROSSING))
    assert text.startswith("One colour rules the frame: cold slate blue")
    # An accent outside "clash" is never written: "small warm amber points" drew a glowing amber eye (SH067, 2026-11-28).
    assert "amber" not in text and "Apart from it" not in text
    assert "Blacks slightly lifted" in text and text.endswith("Fine film grain. Real film photography texture.")
    assert "skin stays natural" in text
    for never in ("ARRI", "Kodak", "sodium", "LUT", "HDR"):
        assert never.lower() not in text.lower(), never


def test_light_comes_first():
    card = cf_colour.clean(dict(CROSSING, light="overcast storm light at dusk, flat cold daylight, no sun."))
    text = cf_colour.words(card)
    assert text.startswith("The only light: overcast storm light at dusk, flat cold daylight, no sun. One colour rules")
    assert cf_colour.words(cf_colour.clean(CROSSING)).startswith("One colour rules")   # no light, no line
    inside = cf_colour.style({"cf_colour": card}, {"cf_colour": {"light": "the grey storm light from the windows, a small lamp"}})
    assert inside.startswith("The only light: the grey storm light from the windows, a small lamp.")
    assert len(cf_colour.clean({"light": "x " * 200})["light"]) <= 240


def test_clash_keeps_its_second_colour():
    text = cf_colour.words(cf_colour.clean(dict(CROSSING, approach="clash", main="deep red", accent="deep green")))
    assert "deep green meets it only in a few key places" in text


def test_no_card_leaves_the_style_alone():
    assert cf_colour.style({"style": "Live-action, cinematic"}) == "Live-action, cinematic"
    with_card = cf_colour.style({"style": "Live-action, cinematic", "cf_colour": CROSSING})
    assert with_card.startswith("Live-action, cinematic. One colour rules") and not with_card.endswith(".")


def test_a_shot_beat_changes_its_colour_only():
    project = {"cf_colour": dict(CROSSING, approach="story")}
    beat = {"cf_colour": {"main": "the first warm light of the deck lamps"}}
    assert "the first warm light" in cf_colour.style(project, beat)
    assert "cold slate blue" in cf_colour.style(project, {})


DINER = {"approach": "clash", "light": "warm pendant lamps over the diner counter at night", "main": "warm diner amber",
         "accent": "cold night blue in the window", "saturation": "high", "contrast": "medium", "black": "clean", "highlights": "soft"}
FIRST = {"file": "stadium.jpg", "subfolder": "h3take_projects/x/assets"}


def test_a_first_frame_keeps_its_own_light_and_colour():
    # User 2026-11-28, CF_Genre_Test Clip 6: the card's diner turned a stadium first frame into a diner.
    shot = cf_colour.style({"cf_colour": DINER}, {"first": FIRST, "cf_colour": {"light": "neon diner"}})
    for place in ("diner", "pendant", "window", "amber", "dominates", "The only light"):
        assert place not in shot, place
    assert shot.startswith("Rich saturated colours. Medium contrast. Clean blacks") and shot.endswith("Real film photography texture")
    whole = cf_colour.style({"cf_colour": DINER}, {"first": FIRST, "cf_colour": {"frame": False}})
    assert whole.startswith("The only light: warm pendant lamps over the diner counter")
    assert "diner" in cf_colour.style({"cf_colour": DINER}, {"first": {}})   # no picture, no first frame


def test_the_card_can_be_switched_off():
    assert cf_colour.style({"style": "Live-action", "cf_colour": DINER, "cf_colour_off": True}, {}) == "Live-action"


def test_bad_values_fall_back():
    card = cf_colour.clean({"approach": "neon", "black": "crushed", "main": "  cold   blue  "})
    assert card["approach"] == "natural" and card["black"] == "lifted" and card["main"] == "cold blue"


def test_finish_follows_the_card_but_never_adds():
    f = cf_colour.finish_fields(cf_colour.clean(CROSSING))
    assert f["lift"] == 0.04 and f["saturation"] == 0.92 and f["warmth"] < 0
    loud = cf_colour.finish_fields(cf_colour.clean(dict(CROSSING, saturation="high", contrast="high", black="deep")))
    assert loud["saturation"] == 1.0 and loud["contrast"] == 1.0 and loud["lift"] == 0.0
    assert cf_colour.finish_fields(None) == {}


def test_javascript_writes_the_same_words():
    cards = [CROSSING, dict(CROSSING, approach="clash", accent="deep green"), dict(CROSSING, approach="natural", accent=""),
             dict(CROSSING, light="overcast storm light at dusk, no sun."),
             dict(CROSSING, approach="contrast", saturation="high", black="faded", highlights="glow"), {}]
    script = ("import('file:///' + process.argv[1].replace(/\\\\/g, '/')).then((m) => console.log(JSON.stringify("
              + json.dumps(cards) + ".map((c) => m.style({style: 'Live-action, cinematic', cf_colour: c})))))")
    out = subprocess.run(["node", "-e", script, os.path.join(HERE, "editor", "cf-colour.js")], capture_output=True, text=True)
    assert out.returncode == 0, out.stderr
    js = json.loads(out.stdout)
    py = [cf_colour.style({"style": "Live-action, cinematic", "cf_colour": c}) for c in cards]
    assert js == py, (js, py)
    # The same with a shot: from its first frame, with the whole card again, and with the card switched off.
    shots = [({"cf_colour": DINER}, {"first": FIRST}), ({"cf_colour": DINER}, {"first": FIRST, "cf_colour": {"frame": False, "main": "red"}}),
             ({"cf_colour": DINER, "cf_colour_off": True}, {}), ({"cf_colour": dict(DINER, saturation="low")}, {"first": FIRST})]
    script = ("import('file:///' + process.argv[1].replace(/\\\\/g, '/')).then((m) => console.log(JSON.stringify("
              + json.dumps(shots) + ".map(([p, c]) => m.style(p, c)))))")
    out = subprocess.run(["node", "-e", script, os.path.join(HERE, "editor", "cf-colour.js")], capture_output=True, text=True)
    assert out.returncode == 0, out.stderr
    assert json.loads(out.stdout) == [cf_colour.style(p, c) for p, c in shots]


if __name__ == "__main__":
    for name, test in sorted(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
