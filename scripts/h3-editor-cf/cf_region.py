"""CreativeField: edit a rendered clip like a picture (user 2026-11-26, Pad IDEA-2616).

The user pauses on a frame, draws boxes and says what changes in each. The clip renders again as a new take through
the editor's own H3 Take, draft or final: the source take is held as video to video (v2v, keep 0, every frame) and
only the boxes are regenerated (H3 Take's region mask, 1 = regenerate), so the rest of the picture, the motion and
the sound stay. The notes become the shot text. Building blocks, not a new graph: H3 Take v2v + region (the editor),
the same idea as the app's "Swap a thing (HyperFlow, area only)" and the MiniMax H3 inpaint packs.

clip["cf_region"] = {"source": {"file", "subfolder"}, "frames": n, "boxes": [{"x", "y", "w", "h", "instruction"}],
                     "feather": 0..0.2}
Boxes are fractions of the picture. A clip with cf_region keeps H3 Take (RefPacks has no held video).
"""

MASK, BOX, ADD, SOFT = 900, 910, 930, 950   # node ids: the empty mask, one white box and one merge per box, the soft edge
MAX_BOXES = 8


def editing(clip):
    edit = clip.get("cf_region")
    return bool(edit and edit.get("source") and edit.get("boxes"))


def shot_text(edit, look=""):
    """What the regenerated boxes should show, numbered as the user drew them."""
    rows = [b for b in edit["boxes"][:MAX_BOXES] if str(b.get("instruction", "")).strip()]
    lines = ["Region %d: %s." % (i + 1, str(b["instruction"]).strip().rstrip(".")) for i, b in enumerate(rows)]
    text = ("The video stays exactly as it is: same shot, camera, motion, people, light and sound. "
            "Change only the marked regions. " + " ".join(lines))
    look = str(look or "").strip().rstrip(".")
    return text + (" The look is %s." % look if look else "")


def mask_nodes(graph, edit, width, height):
    """A white box per region on black, at the take's size, with a soft edge. Returns the mask's output."""
    graph[str(MASK)] = {"class_type": "SolidMask", "inputs": {"value": 0.0, "width": width, "height": height}}
    out = [str(MASK), 0]
    for i, b in enumerate(edit["boxes"][:MAX_BOXES]):
        w = max(8, min(width, round(float(b["w"]) * width)))
        h = max(8, min(height, round(float(b["h"]) * height)))
        x = max(0, min(width - w, round(float(b["x"]) * width)))
        y = max(0, min(height - h, round(float(b["y"]) * height)))
        graph[str(BOX + i)] = {"class_type": "SolidMask", "inputs": {"value": 1.0, "width": w, "height": h}}
        graph[str(ADD + i)] = {"class_type": "MaskComposite", "inputs": {
            "destination": out, "source": [str(BOX + i), 0], "x": x, "y": y, "operation": "add"}}
        out = [str(ADD + i), 0]
    feather = round(min(width, height) * float(edit.get("feather", 0.04)))
    if feather > 0:
        graph[str(SOFT)] = {"class_type": "GrowMaskWithBlur", "inputs": {
            "mask": out, "expand": feather // 2, "incremental_expandrate": 0, "tapered_corners": True, "flip_input": False,
            "blur_radius": float(feather), "lerp_alpha": 1, "decay_factor": 1, "fill_holes": False}}
        out = [str(SOFT), 0]
    return out


KLEIN = {"unet": "flux3-image-klein-int8-convrot.safetensors", "clip": "qwen3vl_4b_int8_convrot.safetensors",
         "vae": "flux2-vae.safetensors"}
ANCHOR = 960   # node ids of the edited anchor frame


def anchor_nodes(graph, edit, file, frame, region):
    """The note's frame, edited with FLUX 3 Klein from the notes, and pasted back only inside the boxes.

    Without it H3 eases the change in over the first half second (prototype 2026-11-26); with the edited frame
    pinned where the note is, the change is there from that frame on. Returns the picture's output."""
    n = lambda i: str(ANCHOR + i)
    prompt = ("Change only the marked areas: " + " ".join(
        str(b["instruction"]).strip().rstrip(".") + "." for b in edit["boxes"][:MAX_BOXES] if str(b.get("instruction", "")).strip())
        + " Keep the framing, size, perspective, light and everything else exactly as it is.")
    graph.update({
        n(0): {"class_type": "H3LoadClip", "inputs": {"file": file, "first": int(edit.get("first", 0)) + frame,
                                                      "last": int(edit.get("first", 0)) + frame + 1}},
        n(1): {"class_type": "ImageScaleToTotalPixels", "inputs": {"upscale_method": "lanczos", "megapixels": 1, "resolution_steps": 16, "image": [n(0), 0]}},
        n(2): {"class_type": "GetImageSize", "inputs": {"image": [n(1), 0]}},
        n(3): {"class_type": "UNETLoader", "inputs": {"unet_name": KLEIN["unet"], "weight_dtype": "default"}},
        n(4): {"class_type": "CLIPLoader", "inputs": {"clip_name": KLEIN["clip"], "type": "flux3", "device": "default"}},
        n(5): {"class_type": "VAELoader", "inputs": {"vae_name": KLEIN["vae"]}},
        n(6): {"class_type": "CLIPTextEncode", "inputs": {"text": prompt, "clip": [n(4), 0]}},
        n(7): {"class_type": "CLIPTextEncode", "inputs": {"text": "", "clip": [n(4), 0]}},
        n(8): {"class_type": "ModelSamplingFlux", "inputs": {"max_shift": 2.7725887, "base_shift": 2.7725887, "width": 1024, "height": 1024, "model": [n(3), 0]}},
        n(9): {"class_type": "ReferenceMultiLatent", "inputs": {"resolution": "resize", "resolution.megapixels": 1, "positive": [n(6), 0],
                                                               "negative": [n(7), 0], "vae": [n(5), 0], "images.image0": [n(1), 0]}},
        n(10): {"class_type": "EmptyFlux2LatentImage", "inputs": {"width": [n(2), 0], "height": [n(2), 1], "batch_size": 1}},
        n(11): {"class_type": "KSampler", "inputs": {"seed": int(edit.get("seed", 7)), "steps": 16, "cfg": 1, "sampler_name": "euler", "scheduler": "simple",
                                                   "denoise": 1, "model": [n(8), 0], "positive": [n(9), 0], "negative": [n(9), 1], "latent_image": [n(10), 0]}},
        n(12): {"class_type": "VAEDecode", "inputs": {"samples": [n(11), 0], "vae": [n(5), 0]}},
        # back to the frame's own size, then only the boxes taken from the edit
        n(13): {"class_type": "GetImageSize", "inputs": {"image": [n(0), 0]}},
        n(14): {"class_type": "ImageScale", "inputs": {"image": [n(12), 0], "upscale_method": "lanczos", "width": [n(13), 0], "height": [n(13), 1], "crop": "disabled"}},
        n(15): {"class_type": "MaskToImage", "inputs": {"mask": region}},
        # a tracked or windowed mask has one frame per frame of the take; a static box mask has 1 frame (index 0)
        n(19): {"class_type": "ImageFromBatch", "inputs": {"image": [n(15), 0],
                                                            "batch_index": frame if (edit.get("follow", True) or edit.get("window")) else 0,
                                                            "length": 1}},
        n(16): {"class_type": "ImageScale", "inputs": {"image": [n(19), 0], "upscale_method": "bilinear", "width": [n(13), 0], "height": [n(13), 1], "crop": "disabled"}},
        n(17): {"class_type": "ImageToMask", "inputs": {"image": [n(16), 0], "channel": "red"}},
        n(18): {"class_type": "ImageCompositeMasked", "inputs": {"destination": [n(0), 0], "source": [n(14), 0], "x": 0, "y": 0,
                                                               "resize_source": False, "mask": [n(17), 0]}},
    })
    return [n(18), 0]


def route(graph, project, clip, editor=None):
    """The take graph with the source held and only the boxes regenerated, on both passes of a final."""
    if not editing(clip) or graph.get("10", {}).get("class_type") != "H3Take":
        return graph
    edit = clip["cf_region"]
    take = graph["10"]["inputs"]
    source = edit["source"]
    file = "%s/%s" % (source["subfolder"], source["file"]) if source.get("subfolder") else source["file"]
    length = int(take["length"])
    whole = int(edit.get("frames") or length)
    cut = context_cut(edit, length)
    if cut:
        # A range retake renders the range and about a second each side, not the whole take (faster on long clips);
        # the frames before and after are put back from the source afterwards (splice).
        first, length = cut
        a, b = edit["window"]
        edit = dict(edit, first=first, frames=length, window=[int(a) - first, min(int(b), whole) - first],
                    frame=min(max(0, int(edit.get("frame", 0)) - first), length - 1))
    first = int(edit.get("first", 0))
    graph["6"] = {"class_type": "H3LoadClip", "inputs": {"file": file, "first": first, "last": first + length}}
    src = pad_source(graph, int(edit.get("frames") or length), length)
    if edit.get("follow", True):
        region = track_nodes(graph, edit, file, [int(take["width"]), int(take["height"])])
    else:
        region = mask_nodes(graph, edit, int(take["width"]), int(take["height"]))
    window = edit.get("window")
    if window:
        count = int(edit["frames"]) if edit.get("follow", True) else length
        region = window_nodes(graph, region, count, int(window[0]), min(int(window[1]), count), int(take["width"]), int(take["height"]))
    try:
        from . import cf_colour
    except ImportError:
        import cf_colour
    text = shot_text(edit, cf_colour.style(project, clip))   # the style with the colour card (cf_colour)
    frame = int(edit.get("frame", 0))
    anchor = anchor_nodes(graph, edit, file, frame, region) if edit.get("anchor", True) else None
    for node in ("10", "80"):
        if graph.get(node, {}).get("class_type") != "H3Take":
            continue
        graph[node]["inputs"].update({
            "prompt": text, "video_mode": "v2v", "hold_frames": length, "strength": "hold", "keep": 0.0,
            "source_video": src, "source_audio": ["6", 1], "audio_hold": "full", "region": region,
            "anchor": "none",
        })
        if cut:
            graph[node]["inputs"]["length"] = length
        for pin in ("start_image", "end_image"):
            graph[node]["inputs"].pop(pin, None)
        if anchor:
            # The edited frame is pinned where the note is: frame 0 as the start, any other frame as a mid frame,
            # at this pass's own size (a picture of another size gives H3 a guide of the wrong token count).
            fitted = str(ANCHOR + 30 + (node == "80"))
            size = graph[node]["inputs"]
            graph[fitted] = {"class_type": "ImageScale", "inputs": {"image": anchor, "upscale_method": "lanczos",
                                                                   "width": int(size["width"]), "height": int(size["height"]), "crop": "center"}}
            if frame == 0:
                graph[node]["inputs"].update({"start_image": [fitted, 0], "anchor": "start"})
            else:
                graph[node]["inputs"].update({"mid_images.mid_image_0": [fitted, 0], "mid_frames": str(frame)})
    paste_back(graph, region, src)
    if cut:
        splice(graph, file, first, length, whole)
    return graph


CONTEXT = 24      # frames of the take a range retake keeps on each side of the range (one second)
SPLICE = 1400     # node ids after the window (1300+)


def context_cut(edit, length):
    """(first frame, frame count) of the source a range retake renders: the range with CONTEXT frames each side, on
    H3's 5 + 17k grid, inside the take. None renders the whole take: no range, or a take too short to gain a step."""
    window = edit.get("window")
    frames = min(int(edit.get("frames") or length), int(length))
    if not window:
        return None
    a, b = max(0, int(window[0])), min(int(window[1]), frames)
    need = max(5, b - a + 2 * CONTEXT)
    count = 5 + 17 * ((need - 5 + 16) // 17)
    if count + 17 > frames:
        return None
    return min(max(0, a - (count - (b - a)) // 2), frames - count), count


def splice(graph, file, first, count, frames):
    """The rendered part back between the source's frames before and after it, at the rendered size, with the
    source's sound for the whole take. The take's latent covers only the part, so no hold is saved (a final from
    this draft is a fresh final, cf_fromdraft)."""
    n = lambda i: str(SPLICE + i)
    video = next(k for k, v in graph.items() if v["class_type"] == "CreateVideo")
    part = graph[video]["inputs"]["images"]
    graph[n(0)] = {"class_type": "GetImageSize", "inputs": {"image": part}}
    pieces = []
    for i, span in enumerate(((0, first), None, (first + count, frames))):
        if span is None:
            pieces.append(part)
            continue
        a, b = span
        if b - a < 1:
            continue
        graph[n(1 + 2 * i)] = {"class_type": "H3LoadClip", "inputs": {"file": file, "first": a, "last": b}}
        graph[n(2 + 2 * i)] = {"class_type": "ImageScale", "inputs": {"image": [n(1 + 2 * i), 0], "upscale_method": "lanczos",
                                                                    "width": [n(0), 0], "height": [n(0), 1], "crop": "disabled"}}
        pieces.append([n(2 + 2 * i), 0])
    out = pieces[0]
    for i, piece in enumerate(pieces[1:]):
        graph[n(10 + i)] = {"class_type": "ImageBatch", "inputs": {"image1": out, "image2": piece}}
        out = [n(10 + i), 0]
    graph[n(20)] = {"class_type": "H3LoadClip", "inputs": {"file": file, "first": 0, "last": frames}}
    graph[video]["inputs"].update({"images": out, "audio": [n(20), 1]})
    for key in [k for k, v in graph.items() if v["class_type"] == "H3SaveHold"]:
        graph.pop(key)


PAD = 1090


def pad_source(graph, frames, length):
    """The source as long as the take: H3 renders only some lengths (an imported 123-frame clip becomes 124), and v2v
    needs source and target of one length, so the last frame repeats (2026-11-26, Render final on footage)."""
    if frames >= length:
        return ["6", 0]
    graph[str(PAD)] = {"class_type": "ImageFromBatch", "inputs": {"image": ["6", 0], "batch_index": frames - 1, "length": 1}}
    graph[str(PAD + 1)] = {"class_type": "RepeatImageBatch", "inputs": {"image": [str(PAD), 0], "amount": length - frames}}
    graph[str(PAD + 2)] = {"class_type": "ImageBatch", "inputs": {"image1": ["6", 0], "image2": [str(PAD + 1), 0]}}
    return [str(PAD + 2), 0]


REFINE_CHAIN = [str(n) for n in range(80, 92)]   # the standard draft's latent upscale and redraw (cf_studio)
PASTE = 995


def paste_back(graph, region, src=("6", 0)):
    """A draft's regenerated boxes go back into the source take at its own size; every other pixel is the source.

    A standard draft redraws its 1024 px latent larger with the first pass's conditioning (nodes 80 to 91). With a
    pinned anchor frame that conditioning carries a guide of the small size, which does not fit the larger latent
    (shape mismatch, 2026-11-26). Here it is not needed: outside the boxes the source is kept as it was, so only the
    boxes are scaled up and pasted, as the app's area swap does. A final keeps its own refine (its H3 Take at the
    final size holds the source and the boxes itself)."""
    if graph.get("80", {}).get("class_type") != "EmptyMiniMaxH3LatentAV":
        return
    out = next((n for n in ("91", "90") if n in graph and graph[n]["class_type"] == "VAEDecode"), "91")
    n = lambda i: str(PASTE + i)
    graph.update({
        n(0): {"class_type": "GetImageSize", "inputs": {"image": list(src)}},
        n(1): {"class_type": "ImageScale", "inputs": {"image": ["16", 0], "upscale_method": "lanczos", "width": [n(0), 0], "height": [n(0), 1], "crop": "disabled"}},
        n(2): {"class_type": "MaskToImage", "inputs": {"mask": region}},
        n(3): {"class_type": "ImageScale", "inputs": {"image": [n(2), 0], "upscale_method": "bilinear", "width": [n(0), 0], "height": [n(0), 1], "crop": "disabled"}},
        n(4): {"class_type": "ImageToMask", "inputs": {"image": [n(3), 0], "channel": "red"}},
        n(5): {"class_type": "ImageCompositeMasked", "inputs": {"destination": list(src), "source": [n(1), 0], "x": 0, "y": 0,
                                                              "resize_source": False, "mask": [n(4), 0]}},
    })
    for key, other in list(graph.items()):
        if key in REFINE_CHAIN:
            continue
        for name, value in list(other["inputs"].items()):
            if value == [out, 0]:
                other["inputs"][name] = [n(5), 0]
            elif isinstance(value, list) and len(value) == 2 and value[0] in REFINE_CHAIN:
                # The hold of the redrawn latent (H3 Save Hold "final"): there is none, the first pass's hold is kept.
                other["inputs"].pop(name)
    for key in REFINE_CHAIN:
        graph.pop(key, None)


def box_of(shape, pin_size=0.18, margin=0.03):
    """A note's shape as a box: a box as it is, a pin as a box around it, strokes as the box around them."""
    kind = (shape or {}).get("type")
    if kind == "rect":
        return {k: float(shape[k]) for k in ("x", "y", "w", "h")}
    if kind == "pin":
        x, y = float(shape["x"]), float(shape["y"])
        x0, y0 = max(0.0, x - pin_size / 2), max(0.0, y - pin_size / 2)
        return {"x": x0, "y": y0, "w": min(pin_size, 1 - x0), "h": min(pin_size, 1 - y0)}
    if kind == "stroke":
        points = [p for path in shape.get("paths") or [] for p in path]
        if not points:
            return None
        x0, y0 = max(0.0, min(p[0] for p in points) - margin), max(0.0, min(p[1] for p in points) - margin)
        x1, y1 = min(1.0, max(p[0] for p in points) + margin), min(1.0, max(p[1] for p in points) + margin)
        return {"x": x0, "y": y0, "w": max(0.02, x1 - x0), "h": max(0.02, y1 - y0)}
    return None


FULL = {"x": 0.0, "y": 0.0, "w": 1.0, "h": 1.0}


def area_of(note):
    """Where a note asks for a change: its shape as a box, or the whole frame for a range note without a mark."""
    return box_of(note.get("shape")) or (dict(FULL) if note.get("range") else None)


def window_of(rows, frames):
    """The frames the notes cover when every one of them is a range (I and O), else None for the whole take."""
    ranges = [r.get("range") for r in rows]
    if not all(isinstance(r, dict) and "from" in r and "to" in r for r in ranges):
        return None
    a = max(0, min(int(r["from"]) for r in ranges))
    b = min(frames, max(int(r["to"]) for r in ranges) + 1)
    return [a, b] if b - a >= 2 and (a > 0 or b < frames) else None


def from_notes(project, clip, take):
    """The edit the clip's open notes on its shown take ask for, or None when they mark nothing on the picture.

    A note made over a range (I and O, user 2026-11-26: "retake a moment" as LTX Studio's Retake does) changes only
    those frames; without a box it redoes the whole picture there. Every other frame stays the source."""
    rows = [n for n in project.get("notes") or [] if isinstance(n, dict) and n.get("clip") == clip["id"]
            and n.get("take") == take["id"] and n.get("status") != "resolved" and area_of(n)]
    if not rows or not take.get("file"):
        return None
    rows.sort(key=lambda n: int(n.get("frame") or 0))
    rows = rows[:MAX_BOXES]
    boxes = [dict(area_of(n), instruction=str(n.get("text") or "").strip()) for n in rows]
    frames = int(take.get("frames") or 0)
    whole = any(b["w"] >= 0.98 and b["h"] >= 0.98 for b in boxes)
    return {"source": {"file": take["file"], "subfolder": take.get("subfolder", "")}, "frames": frames,
            "frame": int(rows[0].get("frame") or 0), "boxes": boxes, "notes": [n["id"] for n in rows],
            "feather": 0.04, "anchor": True, "seed": int(clip.get("seed") or 7),
            "follow": not whole,   # nothing to track when the whole picture changes
            "window": window_of(rows, frames)}


WINDOW, RAMP = 1300, 4   # node ids after the tracking (1100+)


def window_nodes(graph, region, count, a, b, width, height):
    """The region only on frames a to b (soft over RAMP frames at each side), black elsewhere: [node, 0].

    count is how many frames the window has: the tracked mask's frames, or the take's for a fixed box (one mask
    that the window repeats)."""
    n = lambda i: str(WINDOW + i)
    parts, i = [], 0
    def solid(value, amount):
        nonlocal i
        if amount <= 0:
            return
        graph[n(i)] = {"class_type": "SolidMask", "inputs": {"value": value, "width": width, "height": height}}
        graph[n(i + 1)] = {"class_type": "MaskToImage", "inputs": {"mask": [n(i), 0]}}
        graph[n(i + 2)] = {"class_type": "RepeatImageBatch", "inputs": {"image": [n(i + 1), 0], "amount": amount}}
        parts.append([n(i + 2), 0])
        i += 3
    up = min(RAMP, a)
    down = min(RAMP, max(0, count - b))
    solid(0.0, a - up)
    for k in range(up):
        solid((k + 1) / (up + 1.0), 1)
    solid(1.0, b - a)
    for k in range(down):
        solid(1 - (k + 1) / (down + 1.0), 1)
    solid(0.0, count - b - down)
    out = parts[0]
    for part in parts[1:]:
        graph[n(i)] = {"class_type": "ImageBatch", "inputs": {"image1": out, "image2": part}}
        out, i = [n(i), 0], i + 1
    graph[n(i)] = {"class_type": "MaskToImage", "inputs": {"mask": region}}
    graph[n(i + 1)] = {"class_type": "ImageBlend", "inputs": {"image1": out, "image2": [n(i), 0], "blend_factor": 1.0, "blend_mode": "multiply"}}
    graph[n(i + 2)] = {"class_type": "ImageToMask", "inputs": {"image": [n(i + 1), 0], "channel": "red"}}
    return [n(i + 2), 0]


# Following what a box marks (user 2026-11-26): SAM 3.1 finds the object under the box on the note's frame, from
# points inside the box, and tracks it through the take, forward from that frame and backward to the start, the way
# the app's area swap tracks (SAM3_VideoTrack). The tracked masks, grown for motion, replace the fixed boxes.
TRACK = 1100
TRACK_WIDTH = 1008
SAM3 = "sam3.1_multiplex_fp16.safetensors"


def track_nodes(graph, edit, file, size):
    """A per-frame mask of what the boxes mark, as [node, 0]. size is the take's [width, height] (its shape)."""
    n = lambda i: str(TRACK + i)
    frames, frame = int(edit["frames"]), int(edit.get("frame", 0))
    w = TRACK_WIDTH
    h = max(16, int(round(TRACK_WIDTH * size[1] / float(size[0]) / 16.0)) * 16)
    graph[n(0)] = {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": SAM3}}
    first = int(edit.get("first", 0))   # a range retake tracks only the part it renders
    graph[n(1)] = {"class_type": "H3LoadClip", "inputs": {"file": file, "first": first, "last": first + frames}}
    graph[n(2)] = {"class_type": "ImageScale", "inputs": {"image": [n(1), 0], "upscale_method": "area", "width": w, "height": h, "crop": "disabled"}}
    graph[n(3)] = {"class_type": "ImageFromBatch", "inputs": {"image": [n(2), 0], "batch_index": frame, "length": 1}}
    starts = []
    for i, b in enumerate(edit["boxes"][:MAX_BOXES]):
        x0, y0, bw, bh = float(b["x"]) * w, float(b["y"]) * h, float(b["w"]) * w, float(b["h"]) * h
        # the middle and four points a third of the way in: enough to say which object is meant
        points = [{"x": int(x0 + bw * fx), "y": int(y0 + bh * fy)} for fx, fy in
                  ((0.5, 0.5), (0.33, 0.33), (0.67, 0.33), (0.33, 0.67), (0.67, 0.67))]
        k = 20 + 10 * i
        graph[n(k)] = {"class_type": "PrimitiveString", "inputs": {"value": __import__("json").dumps(points)}}
        graph[n(k + 1)] = {"class_type": "SAM3_Detect", "inputs": {"model": [n(0), 0], "image": [n(3), 0], "threshold": 0.3,
                                                                  "refine_iterations": 2, "individual_masks": False, "positive_coords": [n(k), 0]}}
        # only what lies in the box, with a little room around it
        pad = 0.08
        mw = max(8, min(w, int(bw * (1 + 2 * pad))))
        mh = max(8, min(h, int(bh * (1 + 2 * pad))))
        bx = max(0, min(w - mw, int(x0 - bw * pad)))
        by = max(0, min(h - mh, int(y0 - bh * pad)))
        graph[n(k + 2)] = {"class_type": "SolidMask", "inputs": {"value": 0.0, "width": w, "height": h}}
        graph[n(k + 3)] = {"class_type": "SolidMask", "inputs": {"value": 1.0, "width": mw, "height": mh}}
        graph[n(k + 4)] = {"class_type": "MaskComposite", "inputs": {"destination": [n(k + 2), 0], "source": [n(k + 3), 0], "x": bx, "y": by, "operation": "add"}}
        graph[n(k + 5)] = {"class_type": "MaskComposite", "inputs": {"destination": [n(k + 1), 0], "source": [n(k + 4), 0], "x": 0, "y": 0, "operation": "multiply"}}
        graph[n(k + 6)] = {"class_type": "MaskToImage", "inputs": {"mask": [n(k + 5), 0]}}
        starts.append([n(k + 6), 0])
    batch = starts[0]
    for i, image in enumerate(starts[1:]):
        graph[n(100 + i)] = {"class_type": "ImageBatch", "inputs": {"image1": batch, "image2": image}}
        batch = [n(100 + i), 0]
    graph[n(4)] = {"class_type": "ImageToMask", "inputs": {"image": batch, "channel": "red"}}   # one start mask per box

    def track(images, key):
        graph[n(key)] = {"class_type": "SAM3_VideoTrack", "inputs": {"images": images, "model": [n(0), 0], "detection_threshold": 0.5,
                                                                    "max_objects": 0, "detect_interval": 1, "initial_mask": [n(4), 0]}}
        graph[n(key + 1)] = {"class_type": "SAM3_TrackToMask", "inputs": {"track_data": [n(key), 0], "object_indices": ""}}
        graph[n(key + 2)] = {"class_type": "MaskToImage", "inputs": {"mask": [n(key + 1), 0]}}
        return [n(key + 2), 0]

    graph[n(5)] = {"class_type": "ImageFromBatch", "inputs": {"image": [n(2), 0], "batch_index": frame, "length": frames - frame}}
    masks = track([n(5), 0], 40)
    if frame > 0:
        # backward: the frames up to the note's frame, reversed, tracked from the same start, turned round again
        graph[n(6)] = {"class_type": "ImageFromBatch", "inputs": {"image": [n(2), 0], "batch_index": 0, "length": frame + 1}}
        graph[n(7)] = {"class_type": "ReverseImageBatch", "inputs": {"images": [n(6), 0]}}
        back = track([n(7), 0], 50)
        graph[n(8)] = {"class_type": "ReverseImageBatch", "inputs": {"images": back}}
        graph[n(9)] = {"class_type": "ImageFromBatch", "inputs": {"image": [n(8), 0], "batch_index": 0, "length": frame}}
        graph[n(10)] = {"class_type": "ImageBatch", "inputs": {"image1": [n(9), 0], "image2": masks}}
        masks = [n(10), 0]
    graph[n(11)] = {"class_type": "ImageToMask", "inputs": {"image": masks, "channel": "red"}}
    grow = max(4, int(w * float(edit.get("grow", 0.025))))
    graph[n(12)] = {"class_type": "GrowMaskWithBlur", "inputs": {"mask": [n(11), 0], "expand": grow, "incremental_expandrate": 0,
                                                                "tapered_corners": True, "flip_input": False, "blur_radius": float(grow),
                                                                "lerp_alpha": 1, "decay_factor": 1, "fill_holes": True}}
    return [n(12), 0]
