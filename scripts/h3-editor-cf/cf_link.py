"""Linked clips (bridge, extend, merge) say on their own how they join (user 2026-11-26: "nicht von den prompts, im
editor. zu kompliziert").

A bridge holds the end of one clip and arrives on the start of the next; its own text usually names only one side
("Maya at her desk"), so the model filled the middle by morphing what had to go (a seagull and Kip melted into one).
Instead of asking for a longer prompt, every render of a linked clip adds: where it starts, where it arrives, and
that people, animals and things stay separate and whole, and whatever is not in the closing frame leaves the frame
by itself. The clip's own text stays as the user wrote it.
"""

KEEP_APART = ("Every person, animal and object stays separate and whole the whole time: nothing blends, melts or "
              "morphs into anything else. Whatever is not in the closing frame leaves the frame on its own, "
              "and whatever is new enters the frame on its own. There is no dissolve, fade or double exposure: one "
              "continuous camera move carries the shot from its first frame to its last.")
SIDE_TEXT = 220


def _side(project, side):
    """A neighbour's own words, short, or its name when it has none (imported footage)."""
    if not isinstance(side, dict):
        return None
    clip = next((c for c in project.get("clips", []) if c.get("id") == side.get("clip")), None)
    if clip is None:
        return None
    text = " ".join(str(clip.get("action") or "").split())
    if len(text) > SIDE_TEXT:
        text = text[:SIDE_TEXT].rsplit(" ", 1)[0] + "..."
    return text or None


HOLD, HANDOVER = 39, 9   # project.HOLD and project.HANDOVER


def legal(frames):
    """An H3 frame count: 5 + 17k."""
    return frames >= 5 and (frames - 5) % 17 == 0


def align_for(hold):
    """av when picture and sound can share the hold's boundary (39, 90, 141...), else video."""
    return "av" if hold >= 39 and legal(hold) and (hold - 39) % 51 == 0 else "video"


def fit_hold(project, clip):
    """A bridge or extend after a clip shorter than its hold holds what there is (user 2026-11-26: "kürzer halten").

    A linked clip holds the last 39 frames before its source's cut. When the source shows fewer (the film's V9 N7 was
    trimmed to 16 frames, 25 with the handover), every render failed with "hold does not fit". The hold becomes the
    largest H3 length that fits (22 there), held on the picture only (align video), and the clip's place on the
    timeline starts where the shorter hold ends, so the cut stays seamless. A source long enough is left at 39.
    """
    link = clip.get("link")
    if not isinstance(link, dict) or link.get("mode") not in ("bridge", "extend_after"):
        return None
    side = link.get("a") or {}
    if "last" not in side:
        return None
    available = int(side["last"])   # the take's frames up to the cut; frames before the shown part count too
    old = int(link.get("hold") or HOLD)
    want = HOLD if available >= HOLD else max([n for n in range(5, available + 1) if legal(n)] or [0])
    if not want or want == old:
        return None
    link["hold"] = want
    over = int(link.get("handover") or 0)
    for item in project.get("timeline", []):
        if item.get("clip") == clip["id"] and int(item.get("in", 0)) == old - over:
            item["in"] = max(0, want - over)
    return want


MID = 1210   # node ids for the bridge's middle picture, clear of the region (900+), anchor (960+) and tracking (1100+)


def add_mid(graph, clip):
    """A bridge's middle picture (cf_mid, made in the frame bubble) guides its render (user 2026-11-26).

    It is pinned halfway through the frames the bridge makes itself, after the held start, on every H3 Take of the
    graph: the first pass and a final's or standard draft's refine pass, each with the picture scaled to its own
    size (a guide of another size gives H3 the wrong token count). Mid frames the bridge already pins stay."""
    mid, link = clip.get("cf_mid"), clip.get("link") or {}
    # A bridge or a plain shot (whose placeholder picture became its middle when it started on the clip before);
    # an extension holds its own frames there and takes none.
    if not isinstance(mid, dict) or not mid.get("file") or link.get("mode") not in (None, "bridge"):
        return False
    takes = [key for key in ("10", "80") if graph.get(key, {}).get("class_type") == "H3Take"]
    if not takes:
        return False
    file = "%s/%s" % (mid["subfolder"], mid["file"]) if mid.get("subfolder") else mid["file"]
    graph[str(MID)] = {"class_type": "H3LoadStill", "inputs": {"file": file}}
    for n, key in enumerate(takes):
        inputs = graph[key]["inputs"]
        length, hold = int(inputs["length"]), (int(link.get("hold") or HOLD) if link else 0)
        at = hold + max(1, (length - hold) // 2)
        scaled = str(MID + 1 + n)
        graph[scaled] = {"class_type": "ImageScale", "inputs": {"image": [str(MID), 0], "upscale_method": "lanczos",
                                                                "width": int(inputs["width"]), "height": int(inputs["height"]), "crop": "center"}}
        frames = [f.strip() for f in str(inputs.get("mid_frames") or "").split(",") if f.strip()]
        inputs["mid_images.mid_image_%d" % len(frames)] = [scaled, 0]
        inputs["mid_frames"] = ", ".join(frames + [str(at)])
    return True


def linked_action(project, clip, action):
    """The text a linked clip renders with: its own, framed by where it starts and arrives, and kept apart."""
    link = clip.get("link")
    if not isinstance(link, dict) or not link.get("mode"):
        return action
    mode = link["mode"]
    parts = []
    # The clip it was made from is always side a: before it for a bridge or merge (stored as bridge) and an extend
    # after, after it for an extend before. A bridge's next clip is side b.
    a = _side(project, link.get("a"))
    start = a if mode in ("bridge", "extend_after") else None
    end = a if mode == "extend_before" else _side(project, link.get("b")) if mode == "bridge" else None
    if start:
        parts.append("It begins where the previous shot ends: %s" % start.rstrip(".") + ".")
    if str(action or "").strip():
        parts.append(str(action).strip())
    if end:
        parts.append("It arrives where the next shot begins: %s" % end.rstrip(".") + ".")
    parts.append(KEEP_APART)
    return " ".join(parts)
