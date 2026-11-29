"""The prompt interpreter (cf_interpret.py, editor/cf-interpret.js). Run: python test_cf_interpret.py"""
import asyncio
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cf_craft  # noqa: E402
import cf_interpret  # noqa: E402

CLIP6 = {"id": "c6", "action": "animate the lcd background.  camera stays in place and is static and not moving", "camera": "",
         "first": {"file": "stadium.jpg", "subfolder": "x"}}
ANSWER6 = ('{\n"camera": "The camera is locked off and must not pan, tilt, zoom, dolly, orbit, or shake.",\n'
           '"keep": "The character stays on the same spot",\n"motion": "The lcd graphics scroll sideways.",\n"words": "",\n"plain": true\n}')


def test_the_definition_is_the_shared_file():
    d = cf_interpret.definition()
    assert d["version"] == 3 and "never replace a name" in d["system"] and "{text}" in d["user"]
    assert cf_interpret.user_text(CLIP6).startswith("Starts from a given first frame: yes\nShot text:\nanimate the lcd background. camera")


def test_lines_from_an_answer():
    data = cf_interpret.parse("Sure! ```json\n" + ANSWER6 + "\n```")
    assert cf_interpret.lines(data) == ["The camera is locked off and must not pan, tilt, zoom, dolly, orbit, or shake.",
                                        "The character stays on the same spot."]          # plain English: no motion line
    german = cf_interpret.parse('{"camera": "The camera orbits slowly halfway around @Woman", "keep": "", '
                                '"motion": "@Woman drinks coffee", "words": "\\"OPEN\\"", "plain": false}')
    assert cf_interpret.lines(german) == ["The camera orbits slowly halfway around @Woman.", "@Woman drinks coffee.",
                                          'The words "OPEN" appear written on screen exactly as quoted.']
    assert cf_interpret.parse("no json here") is None and cf_interpret.lines(None) == []
    # The camera is named, a handheld camera is never told it must not shake (SH080, 2026-11-28), sentences start upper case.
    assert cf_interpret.camera_line("locked off and must not pan, tilt, zoom, dolly, orbit, or shake") ==         "Camera: locked off and must not pan, tilt, zoom, dolly, orbit, or shake."
    assert cf_interpret.camera_line("The handheld camera drifts with the ship, and must not be locked off, pan, tilt or shake.") ==         "The handheld camera drifts with the ship."
    assert cf_interpret.lines({"camera": "", "keep": "the character stays in place", "motion": "", "words": "", "plain": True}) ==         ["The character stays in place."]


def test_fresh_only_for_the_same_text():
    clip = dict(CLIP6, cf_says={"for": cf_interpret.source(CLIP6), "lines": ["x."], "version": 3})
    assert cf_interpret.fresh(clip) == ["x."]
    assert cf_interpret.fresh(dict(clip, action=CLIP6["action"] + " Smoke.")) is None
    assert cf_interpret.fresh(dict(clip, camera="Slow push in")) is None
    assert cf_interpret.fresh(dict(clip, cf_says=dict(clip["cf_says"], version=2))) is None


def run(coro):
    return asyncio.run(coro)


def fake_comfy(answer):
    calls = []

    async def queue_prompt(graph):
        calls.append(graph)
        return "p1"

    async def history(prompt_id):
        return {"outputs": {"4": {"text": [answer]}}, "status": {"status_str": "success"}}
    return queue_prompt, history, calls


def test_a_render_reads_the_text_when_the_queue_is_empty_and_not_while_busy():
    models = ["qwen3.5_9b_w4a8_gptq.safetensors", "other.safetensors"]
    q, h, calls = fake_comfy(ANSWER6)
    clip = dict(CLIP6)
    assert run(cf_interpret.ensure(clip, lambda: ({"render"}, set()), q, h, models)) == "busy" and not calls
    assert run(cf_interpret.ensure(clip, lambda: (set(), set()), q, h, models)) == "read"
    assert calls[0]["1"]["inputs"]["clip_name"] == "qwen3.5_9b_w4a8_gptq.safetensors"
    assert calls[0]["3"]["inputs"]["prompt"] == cf_interpret.user_text(CLIP6)
    assert clip["cf_says"]["for"] == cf_interpret.source(CLIP6) and len(clip["cf_says"]["lines"]) == 2
    assert run(cf_interpret.ensure(clip, lambda: (set(), set()), q, h, models)) == "fresh" and len(calls) == 1
    assert run(cf_interpret.ensure(dict(CLIP6), lambda: (set(), set()), q, h, ["none.safetensors"])) == "skipped"
    assert run(cf_interpret.ensure(dict(CLIP6), lambda: (set(), set()), q, h, models, "upscale")) == "skipped"


def test_render_words_use_the_lines_instead_of_the_keyword_rules():
    clip = dict(CLIP6, cf_says={"for": cf_interpret.source(CLIP6), "lines": ["The camera is locked off."], "version": 3})
    out = cf_craft.render_words({}, clip, CLIP6["action"])
    assert out.endswith("The camera is locked off.") and cf_craft.STILL_LINE not in out
    # Text changed since the reading: the keyword rule again.
    assert cf_craft.render_words({}, dict(clip, action=CLIP6["action"] + " now"), CLIP6["action"] + " now").endswith(cf_craft.STILL_LINE)


def test_javascript_reads_the_same_text():
    clips = [CLIP6, {"action": " a  b\n c ", "camera": " Slow  push in "}, {"action": "", "camera": ""}, {}]
    script = ("import('file:///' + process.argv[1].replace(/\\\\/g, '/')).then((m) => console.log(JSON.stringify("
              + json.dumps(clips) + ".map((c) => m.source(c)))))")
    out = subprocess.run(["node", "-e", script, os.path.join(HERE, "editor", "cf-interpret.js")], capture_output=True, text=True)
    assert out.returncode == 0, out.stderr
    assert json.loads(out.stdout) == [cf_interpret.source(c) for c in clips]


if __name__ == "__main__":
    for name, test in sorted(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
