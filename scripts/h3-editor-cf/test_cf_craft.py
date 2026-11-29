"""Checks for the shot craft lines. Run with any Python 3: python scripts/h3-editor-cf/test_cf_craft.py"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cf_craft  # noqa: E402

PROJECT = {"cast": [
    {"id": "k", "name": "Kip", "description": "A small robot exactly the size of a golf ball: a glossy yellow sphere"},
    {"id": "l", "name": "Lina", "description": "A freckled young woman"},
]}


def test_scale_from_the_description():
    clip = {"cast": ["k", "l"]}
    out = cf_craft.render_words(PROJECT, clip, "@Lina runs, @Kip zips ahead.")
    assert out.endswith("@Kip is exactly the size of a golf ball, small next to people and hands.")
    assert "Lina is" not in out
    # not chosen in the clip, or not in the text: nothing
    assert cf_craft.render_words(PROJECT, {"cast": ["l"]}, "@Lina runs, @Kip zips ahead.") == "@Lina runs, @Kip zips ahead."


def test_words_and_still_camera():
    out = cf_craft.render_words(PROJECT, {"camera": "Static wide shot"}, 'A sign reads "LAST TRAIN".')
    assert cf_craft.SPELLED in out and cf_craft.STILL_LINE in out
    assert cf_craft.render_words(PROJECT, {}, "Rain falls.") == "Rain falls."
    # Said only in the text, with an empty Camera field (CF_Genre_Test Clip 6, 2026-11-28).
    clip6 = ("animate the lcd background. character stays in place, camera stays where she is. "
             "subtle smoke on the ground. camera stays in place and is static and not moving")
    assert cf_craft.render_words(PROJECT, {"camera": ""}, clip6).endswith(cf_craft.STILL_LINE)
    assert cf_craft.STILL_LINE in cf_craft.render_words(PROJECT, {}, "A locked-off shot of the harbour at dawn.")
    # Not the camera: no line. A Camera field that asks for a move wins over the text.
    assert cf_craft.render_words(PROJECT, {}, "The door is locked and the hall is still.") == "The door is locked and the hall is still."
    assert cf_craft.STILL_LINE not in cf_craft.render_words(PROJECT, {"camera": "Slow push in"}, "The camera is static at first.")


def test_size_words():
    assert cf_craft.size_of({"description": "a coin-sized beetle"}) == "coin-sized"
    assert cf_craft.size_of({"description": "a lamp 30 cm tall, brass"}) == "30 cm tall"
    assert cf_craft.size_of({"description": "a red car"}) is None


def test_lora_trigger_words():
    lora = {"file": "camera_motion_h3_lora_v1_3000_pruned.safetensors", "strength": 0.9}
    out = cf_craft.lead({"loras": [lora]}, {}, "The shot takes place in <Location 1>. Slow push-in on the platform.")
    assert out == "camera motion, The shot takes place in <Location 1>. Slow push-in on the platform."
    assert cf_craft.render_words({"loras": [lora]}, {}, "Rain.") == "Rain."   # the action itself stays as written
    # the clip switches the project's LoRA off; another LoRA has no words; never twice
    off = dict(lora, on=False)
    assert cf_craft.lead({"loras": [lora]}, {"loras": [off]}, "Rain.") == "Rain."
    assert cf_craft.lead({}, {"loras": [{"file": "sulphur3.safetensors"}]}, "Rain.") == "Rain."
    assert cf_craft.lead({}, {"loras": [lora]}, "camera motion, rain.") == "camera motion, rain."


if __name__ == "__main__":
    for name, test in sorted(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
