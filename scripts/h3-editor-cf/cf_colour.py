"""CreativeField: the project's colour card (user 2026-11-27, Pad CONVE-2698).

One card says how a film looks, in five dials a colourist turns (main colour, saturation, contrast, black level,
highlights) and one of five ways masters use colour. It is written into every shot's and every still's words, and
Finish takes its values from it, so generation and grading describe the same picture.

Why words and not names: a picture model reads colour words literally (a "sodium lamp" turns everything orange, "blood
red" draws blood) and ignores camera and film-stock names (an ARRI and a RED come out the same). So the card writes the
result, never a source or a model number, and anchors the look as real film photography.

project["cf_colour"] = {"approach": APPROACHES key, "light": "overcast storm light at dusk ...", "main": "cold slate blue",
                        "accent": "" (only read by "clash"),
                        "saturation": low|medium|high, "contrast": low|medium|high, "black": deep|clean|lifted|faded,
                        "highlights": soft|glow|crisp}
clip["cf_colour"] = {"light"?: ..., "main"?: ..., "accent"?: ..., "frame"?: False}: a beat of the colour script; the clip's
colour where the story turns (cold storm, the first warmth, warm landing).
project["cf_colour_off"] = True switches the card off for every shot; its values stay for when it is switched on again.

A shot that starts on a first frame takes its light and colour from that picture: only the dials (saturation, contrast,
black level, highlights, grain) are written. The card's light and colour describe a place, and the model turned a
stadium first frame into the card's diner within two seconds (user 2026-11-28, CF_Genre_Test Clip 6). "frame": False
on the clip writes the whole card again.
cf-colour.js writes the same words for the editor's stills; test_cf_colour.py keeps the two equal.

The words follow the order of every module in the source (Miller, master colourist N°09): the light first, then the
colour, black level, highlights and grain (user 2026-11-28, SH066/SH067 A/B: "B und C sind am geilsten"). An accent is
written only where two colours clash: "Apart from it only small warm amber points" drew a glowing amber eye (SH067).
"""

APPROACHES = {
    "one": "One colour rules",
    "clash": "Two colours clash",
    "story": "Colour follows the story",
    "natural": "Natural light",
    "contrast": "Contrast and texture",
}
DIALS = {
    "saturation": ("low", "medium", "high"),
    "contrast": ("low", "medium", "high"),
    "black": ("deep", "clean", "lifted", "faded"),
    "highlights": ("soft", "glow", "crisp"),
}
# A new project's card: the soft, natural, never crushed look the user approved (The Last Crossing v7).
DEFAULT = {"approach": "natural", "light": "", "main": "true natural colours", "accent": "", "saturation": "medium",
           "contrast": "medium", "black": "lifted", "highlights": "soft"}
FIELDS = ("approach", "light", "main", "accent") + tuple(DIALS)
TEXT = {"light": 240, "main": 80, "accent": 80}   # free words and their longest length
WARM = ("amber", "orange", "gold", "red", "yellow", "warm", "tungsten", "copper", "brown", "beige", "cream", "honey")
COOL = ("blue", "slate", "teal", "cyan", "cold", "steel", "icy", "navy", "cobalt")


def clean(card):
    """The card with known fields and values only; unknown values fall back to the default's."""
    card = card if isinstance(card, dict) else {}
    out = {}
    for key in FIELDS:
        value = card.get(key, DEFAULT[key])
        if key == "approach" and value not in APPROACHES:
            value = DEFAULT["approach"]
        elif key in DIALS and value not in DIALS[key]:
            value = DEFAULT[key]
        elif key in TEXT:
            value = " ".join(str(value or "").split())[:TEXT[key]]
        out[key] = value
    return out


def from_frame(clip):
    """True when the shot starts on a first frame and takes its light and colour from it (the default)."""
    clip = clip or {}
    first = clip.get("first")
    beat = clip.get("cf_colour") if isinstance(clip.get("cf_colour"), dict) else {}
    return isinstance(first, dict) and bool(first.get("file")) and beat.get("frame") is not False


def card_of(project, clip=None):
    """The project's card with the clip's beat on top, or None when the project has none or switched it off.
    For a shot that takes its light from its first frame the card carries "frame": True and words() writes the dials
    only."""
    card = project.get("cf_colour")
    if not isinstance(card, dict) or project.get("cf_colour_off"):
        return None
    card = clean(card)
    if from_frame(clip):
        card["frame"] = True
        return card
    beat = (clip or {}).get("cf_colour") if isinstance((clip or {}).get("cf_colour"), dict) else {}
    for key in TEXT:
        value = " ".join(str(beat.get(key) or "").split())[:TEXT[key]]
        if value:
            card[key] = value
    return card


def words(card):
    """The card as what the picture looks like, in plain words."""
    main, accent = card["main"] or "true natural colours", card["accent"]
    lead = {
        "one": "One colour rules the frame: %s; every other colour is muted toward grey, and depth comes from lighter and darker tones of it; skin stays natural." % main,
        "clash": "%s dominates the frame%s; skin stays natural." % (main[:1].upper() + main[1:], "; %s meets it only in a few key places, never half and half" % accent if accent else ""),
        "story": "The colour of this moment is %s; every other colour is held back; skin stays natural." % main,
        "natural": "Natural light as it is: %s; colours stay true and nothing is tinted." % main,
        "contrast": "Few colours, mostly %s; the picture lives from many steps of light and dark and from its texture; skin stays natural." % main,
    }[card["approach"]]
    light = "" if card.get("frame") else card.get("light") or ""
    parts = (["The only light: %s." % light.rstrip(".")] if light else []) + ([] if card.get("frame") else [lead]) + [
             {"low": "Low saturation, muted colours.", "medium": "Moderate saturation.",
              "high": "Rich saturated colours." if card.get("frame") else "Only %s is saturated." % main}[card["saturation"]],
             {"low": "Low contrast, soft transitions.", "medium": "Medium contrast.",
              "high": "Strong contrast between light and dark."}[card["contrast"]],
             {"deep": "Deep blacks, shadows keep their detail.", "clean": "Clean blacks, shadows keep their detail.",
              "lifted": "Blacks slightly lifted, shadows soft with detail, never crushed.",
              "faded": "Faded blacks, shadows greyish like old film."}[card["black"]],
             {"soft": "Highlights roll off softly, no clipped white.", "glow": "Light sources bloom with a gentle glow.",
              "crisp": "Crisp highlights, nothing clipped."}[card["highlights"]],
             "Fine film grain. Real film photography texture."]
    return " ".join(parts)


def style(project, clip=None):
    """The project's style with its colour card for this clip, as every prompt's look takes it."""
    base = str(project.get("style") or "").strip().rstrip(".,")
    card = card_of(project, clip)
    if not card:
        return base
    return (base + ". " if base else "") + words(card).rstrip(".")


def finish_fields(card):
    """What Finish takes from the card. Finish never adds saturation or contrast (user 2026-11-27); a card that asks
    for less gets less. The black level sets the shadow lift, the main colour a little warmth or coolness, the
    highlights the soft finish and the film glow."""
    if not card:
        return {}
    text = card["main"].lower()
    warmth = 0.10 if any(w in text for w in WARM) and not any(w in text for w in COOL) else \
        -0.06 if any(w in text for w in COOL) and not any(w in text for w in WARM) else 0.0
    return {
        "lift": {"deep": 0.0, "clean": 0.02, "lifted": 0.04, "faded": 0.07}[card["black"]],
        "saturation": {"low": 0.92, "medium": 1.0, "high": 1.0}[card["saturation"]],
        "contrast": {"low": 0.95, "medium": 1.0, "high": 1.0}[card["contrast"]],
        "warmth": warmth,
        "soft": {"soft": 0.12, "glow": 0.10, "crisp": 0.05}[card["highlights"]],
        "film": {"soft": 0.2, "glow": 0.4, "crisp": 0.1}[card["highlights"]],
    }
