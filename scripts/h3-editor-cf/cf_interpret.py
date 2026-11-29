"""The prompt interpreter in the Film Studio (, user 2026-11-28: "whatever I write in my prompt, it should
interpret it and pass it on"). The local writer reads a shot's text as written and says what H3 must be told
explicitly: the camera's move or stillness, what stays in place, how things move, exact on-screen words. The user's
words stay; these lines follow them (cf_craft.render_words). One definition for every surface:
scripts/prompt-interpreter/interpreter.json, copied beside the editor as cf_interpreter.json (apply.py).

clip["cf_says"] = {"for": the text it was read from, "lines": [...], "model", "version"}. It counts only while the
shot's text is still the one it was read from (fresh()); an edited text is read again.

When it is read:
- the editor asks on leaving What happens (POST /interpret, routes in cf_api.py), so the lines are there and shown
  before a render; that request may wait behind a running render, the project is locked only to store the result;
- a render reads the text itself when nothing fresh is stored and ComfyUI's queue is empty (a few seconds); with a
  render running it does not wait and the keyword rules of cf_craft apply instead.
"""
import asyncio
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
PLACES = (
    os.path.join(HERE, "cf_interpreter.json"),                                          # beside the editor on the worker
    os.path.join(HERE, "..", "prompt-interpreter", "interpreter.json"),                  # in the repository
)
_definition = None


def definition():
    global _definition
    if _definition is None:
        for path in PLACES:
            if os.path.exists(path):
                with open(path, encoding="utf-8") as f:
                    _definition = json.load(f)
                break
        else:
            raise FileNotFoundError("the prompt interpreter (creativefield_prompt_interpreter/interpreter.json) is not installed")
    return _definition


def source(clip):
    """The text a shot's reading is made from: What happens and the Camera field, as written."""
    action = " ".join(str(clip.get("action") or "").split())
    camera = " ".join(str(clip.get("camera") or "").split())
    return action + ("\nCamera: " + camera if camera else "")


def needs_reading(clip, quality="draft"):
    return quality != "upscale" and clip.get("kind") != "footage" and bool(str(clip.get("action") or "").strip())


def user_text(clip):
    first = isinstance(clip.get("first"), dict) and bool(clip["first"].get("file"))
    return definition()["user"].replace("{first}", "yes" if first else "no").replace("{text}", source(clip))


def parse(answer):
    """The model's JSON answer as a dict, or None. Tolerates words around the JSON and a fenced block."""
    text = str(answer or "")
    text = re.sub(r"<think>[\s\S]*?</think>", "", text)
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        data = json.loads(text[start:end + 1])
    except ValueError:
        return None
    if not isinstance(data, dict):
        return None
    out = {key: " ".join(str(data.get(key) or "").split()) for key in ("camera", "keep", "motion", "words")}
    out["plain"] = data.get("plain") is not False and str(data.get("plain")).lower() != "false"
    return out


def _sentence(text):
    text = text.strip()
    if text:
        text = text[0].upper() + text[1:]
    return text if not text or text[-1] in ".!?" else text + "."


HANDHELD_NOT = re.compile(r",?\s*(?:and|but)?\s*must not\b.*$", re.IGNORECASE)


def camera_line(text):
    """The camera sentence as the video model reads it best: it names the camera, and a handheld camera is never told
    it must not move or shake (the 9B model still wrote that for SH080, 2026-11-28)."""
    text = text.strip()
    if "handheld" in text.lower():
        text = HANDHELD_NOT.sub("", text).strip()
    if text and "camera" not in text.lower():
        text = "Camera: " + text
    return _sentence(text)


def lines(data):
    """The lines that follow the user's words: camera, what stays, motion (only for a text that is not plain
    English, where it repeats the text otherwise), on-screen words."""
    if not data:
        return []
    out = [camera_line(data["camera"]), _sentence(data["keep"])]
    if not data.get("plain", True):
        out.append(_sentence(data["motion"]))
    words = data["words"].strip().strip('"').strip("“”").strip()
    if words:
        out.append(definition()["words_line"].replace("{words}", words))
    return [line for line in out if line]


def fresh(clip):
    """The stored lines while the shot's text is unchanged, else None."""
    says = clip.get("cf_says")
    if not isinstance(says, dict) or says.get("version") != definition().get("version"):
        return None
    if says.get("for") != source(clip) or not isinstance(says.get("lines"), list):
        return None
    return says["lines"]


def pick_model(names):
    return next((m for m in definition()["models"] if m in names), None)


def graph(model, clip):
    d = definition()
    return {
        "1": {"class_type": "CLIPLoader", "inputs": {"clip_name": model, "type": "minimax", "device": "default"}},
        "2": {"class_type": "PrimitiveStringMultiline", "inputs": {"value": d["system"]}},
        "3": {"class_type": "TextGenerateV2", "inputs": {"clip": ["1", 0], "prompt": user_text(clip), "max_length": d["max_tokens"],
                                                       "sampling_mode": "off", "thinking": False, "use_default_template": True,
                                                       "mtp": "auto", "system_prompt": ["2", 0]}},
        "4": {"class_type": "PreviewAny", "inputs": {"source": ["3", 0]}},
    }


async def read(clip, queue_prompt, history, models, wait=600):
    """Asks the local writer about the shot. Returns the cf_says record, or None when no model is installed or it gave
    no usable answer in time. queue_prompt(graph) -> prompt id and history(prompt id) -> ComfyUI's history entry are
    both awaited (editor_api's own calls to this ComfyUI)."""
    model = pick_model(models)
    if not model:
        return None
    text = source(clip)
    prompt_id = await queue_prompt(graph(model, clip))
    loop = asyncio.get_running_loop()
    until = loop.time() + wait
    while loop.time() < until:
        await asyncio.sleep(0.5)
        entry = await history(prompt_id)
        if not entry:
            continue
        if (entry.get("status") or {}).get("status_str") == "error":
            return None
        shown = ((entry.get("outputs") or {}).get("4") or {}).get("text")
        if shown:
            data = parse(shown[0])
            if data is None:
                return None
            return {"for": text, "lines": lines(data), "model": model, "version": definition()["version"]}
    return None


async def ensure(clip, queue, queue_prompt, history, models, quality="draft"):
    """Before a render: reads the shot when nothing fresh is stored and the queue is empty. Changes clip in place.
    Returns "fresh", "read", "busy" (a render runs: the keyword rules apply) or "skipped"."""
    if not needs_reading(clip, quality):
        return "skipped"
    if fresh(clip) is not None:
        return "fresh"
    running, waiting = queue()
    if running or waiting:
        return "busy"
    says = await read(clip, queue_prompt, history, models, wait=90)
    if not says:
        return "skipped"
    clip["cf_says"] = says
    return "read"


def installed_models():
    """The text models ComfyUI can load (its CLIPLoader list)."""
    try:
        import folder_paths
        return list(folder_paths.get_filename_list("text_encoders"))
    except Exception:  # noqa: BLE001 - outside ComfyUI
        return []


def comfy_calls(api):
    """queue_prompt and history for read() and ensure(), from editor_api (api)."""
    async def history(prompt_id):
        status, data = await api.comfy("GET", "/history/" + prompt_id)
        return (data or {}).get(prompt_id) if status == 200 else None
    return api.queue_prompt, history
