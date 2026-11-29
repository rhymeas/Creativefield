"""Shot craft added to a Film Studio render's words (user 2026-11-26: consistency, scale, words on screen).

Found making "The Last Train": a reference made alone on a grey background carries no size, so Kip (a golf ball)
came out as big as a head; H3 spells on-screen words well only when they are quoted and asked for exactly (fal.ai
and pixeldojo MiniMax H3 prompt guides); and a still camera holds only when the moves it must not make are named
(wavespeed H3 guide). Each render's text gets, only where it applies:

- the size of every chosen reference whose description states one ("exactly the size of a golf ball"), as the
  app's SCALE_CUES ask (server/cinematography.ts), tied to its @name so RefPacks tags it;
- one line that quoted words on screen are spelled exactly;
- for a still camera, the moves it must not make.

The clip's own text is left as written; these lines follow it.
"""
import re

SIZE = re.compile(
    r"(?:(?:exactly|about|roughly|no bigger than|as small as|as big as)\s+)?(?:the\s+)?size of an?\s+[a-z][a-z -]{2,30}?(?=[,.;:]|\s+(?:with|and|that|which|floating|in)\b|$)"
    r"|\b[a-z]+[- ]ball[- ]sized\b|\b(?:palm|thumb|coin|hand|fist|pocket)[- ]sized\b"
    r"|\b\d+(?:\.\d+)?\s?(?:cm|mm|centimetres|centimeters|inches|metres|meters|m)\s+(?:tall|wide|long|across|high)\b",
    re.IGNORECASE)
QUOTED = re.compile(r"[\"“”]([^\"“”]{1,60})[\"“”]")
SPELLED = ("Any written words on screen appear exactly as quoted, spelled letter by letter, crisp and legible, "
           "nothing else written.")
STILL = re.compile(r"\b(static|locked[- ]off|locked|still camera|tripod|fixed camera|does not move)\b", re.IGNORECASE)
STILL_LINE = "The camera does not pan, tilt, zoom, dolly, orbit or shake."
# The same said in the shot's own text while the Camera field is empty (user 2026-11-28, CF_Genre_Test Clip 6: "camera
# stays where she is ... camera stays in place and is static and not moving" with an empty Camera field still drew a
# rotation; the line above only followed the Camera field). Only the camera's own stillness counts, not "the door is
# locked".
STILL_IN_TEXT = re.compile(
    r"\bcamera\b[^.]{0,40}?\b(?:static|still|locked(?:[- ]off)?|not moving|does not move|doesn't move|never moves"
    r"|stays (?:in place|where|put|still|fixed))\b"
    r"|\b(?:static|locked[- ]off|fixed|still)\s+(?:camera|shot|frame)\b", re.IGNORECASE)
# Words a LoRA needs at the start of the prompt to do anything, by a part of its file name. The H3 Camera Motion
# LoRA (Jojocodex/minimax-h3-Camera-Motion-lora, Apache-2.0) was trained on "camera motion, <subject>, <place>,
# <move>, <light>" and asks for the words first (its README).
TRIGGERS = {"camera_motion_h3_lora": "camera motion"}


def triggers(project, clip):
    """The trigger words of the LoRAs this clip renders with: the project's and the clip's own, switched on."""
    rows = {}
    for row in list(project.get("loras") or []) + list(clip.get("loras") or []):
        if isinstance(row, dict) and isinstance(row.get("file"), str):
            rows[row["file"].replace("\\", "/")] = row
    words = []
    for file, row in rows.items():
        if row.get("on") is False or not row.get("strength", 1.0):
            continue
        for part, word in TRIGGERS.items():
            if part in file.lower() and word not in words:
                words.append(word)
    return words


def size_of(member):
    """The size a reference's description states, as words, or None."""
    found = SIZE.search(str(member.get("description") or ""))
    return found.group(0).strip().rstrip(".,") if found else None


def interpreted(clip):
    """The prompt interpreter's lines for the clip while its text is unchanged, else None."""
    try:
        try:
            from . import cf_interpret
        except ImportError:
            import cf_interpret
        return cf_interpret.fresh(clip)
    except (ImportError, OSError, ValueError):
        return None


def render_words(project, clip, text):
    """The clip's text with the craft lines that apply to it."""
    text = str(text or "").strip()
    lines = []
    chosen = set(clip.get("cast") or [])
    for member in project.get("cast") or []:
        if member.get("id") not in chosen or not member.get("name"):
            continue
        size = size_of(member)
        if size and ("@" + member["name"]).lower() in text.lower():
            lines.append("@%s is %s, small next to people and hands." % (member["name"], size))
    said = interpreted(clip)
    if said is not None:
        # The prompt interpreter read this text (cf_interpret.py): its lines say the camera, what stays, the motion
        # and the on-screen words; the keyword rules below are the fallback when it has not.
        if QUOTED.search(text) and not any(line.startswith("The words ") for line in said):
            lines.append(SPELLED)
        lines.extend(said)
    else:
        if QUOTED.search(text):
            lines.append(SPELLED)
        camera = str(clip.get("camera") or "").strip()
        still = STILL.search(camera) if camera else STILL_IN_TEXT.search(text)
        if still and not any(w in text.lower() for w in ("does not pan",)):
            lines.append(STILL_LINE)
    if lines:
        text = (text.rstrip(".") + ". " if text else "") + " ".join(lines)
    return text


def lead(project, clip, prompt):
    """The finished prompt opened by the trigger words of its LoRAs. Both routes put a sentence before the action
    (the look, "The shot takes place in <Location 1>."), so the words go on the whole prompt, not the action."""
    prompt = str(prompt or "")
    for word in reversed(triggers(project, clip)):
        if not prompt.lower().startswith(word):
            prompt = word + ", " + prompt
    return prompt
