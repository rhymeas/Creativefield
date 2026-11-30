"""CreativeField: the Film Studio effects panel (user 2026-11-29, Premiere-style).

Standard cinematic effects are dragged from the Effects panel onto the timeline:
- On a cut between two clips, an effect is a transition. It overlaps the two clips for its length and is rendered
  with ffmpeg's xfade.
- On a clip edge with nothing next to it (the film's start or end, or a clip after a gap), it is an edge fade. The
  picture comes from black, or white for Dip to white, and goes back out the same way; the sound fades with it.

The editor's own `transition = {type, frames}` stays as it was. Edge fades live on the timeline item as
`cf_edge = {"in": {type, frames}, "out": {type, frames}}`. editor/cf-effects.js holds the same list for the panel and
the preview.
"""

# effect id -> ffmpeg xfade transition. The first three ids are the editor's own and keep their meaning.
TRANSITIONS = {
    "dissolve": "fade",
    "black": "fadeblack",
    "wipe": "wipeleft",
    "white": "fadewhite",
    "slide": "slideleft",
    "zoom": "zoomin",
    "blur": "hblur",
    "iris": "circleopen",
}

SIDES = ("in", "out")


def edge_colour(kind):
    return "white" if kind == "white" else "black"


def edges(item):
    """The item's edge fades, as {side: (type, frames)}, without empty or broken ones."""
    out = {}
    for side, value in ((item or {}).get("cf_edge") or {}).items():
        if side in SIDES and isinstance(value, dict) and value.get("type") in TRANSITIONS:
            frames = int(value.get("frames") or 0)
            if frames >= 2:
                out[side] = (value["type"], frames)
    return out


def edge_chain(item, length, fps):
    """ffmpeg video filters for an item's edge fades, beginning with a comma, or "". length is the item's frames on
    the timeline after speed. A fade never runs longer than the clip."""
    parts = []
    for side, (kind, frames) in sorted(edges(item).items()):
        frames = min(frames, max(1, length))
        start = 0 if side == "in" else max(0, length - frames)
        parts.append("fade=t=%s:st=%.5f:d=%.5f:c=%s" % (side, start / float(fps), frames / float(fps), edge_colour(kind)))
    return "".join("," + p for p in parts)


def edge_audio(item, length, fps):
    """ffmpeg audio filters for the same edge fades, each ending with a comma, so they sit inside the clip's chain."""
    parts = []
    for side, (_, frames) in sorted(edges(item).items()):
        frames = min(frames, max(1, length))
        start = 0 if side == "in" else max(0, length - frames)
        parts.append("afade=t=%s:st=%.5f:d=%.5f," % (side, start / float(fps), frames / float(fps)))
    return "".join(parts)
