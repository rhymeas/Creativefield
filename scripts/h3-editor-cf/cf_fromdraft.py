"""CreativeField: a final that keeps the approved draft (user 2026-11-27).

"So many drafts were already great; they needed no change, only sharper with more pixels." A fresh final samples a
new take at 1344x768, so framing, pose and blocking change. A frame-by-frame upscaler (SeedVR2) keeps the picture but
invents slightly different fine texture in every frame, and surfaces flicker. This route does what the standard draft
itself did, at the final's size: the draft's own first-pass latents, picture and sound exactly as sampled (its
<take>.hold.safetensors), are enlarged by MiniMax's latent upscaler to the refine size and redrawn over the last
sigmas with the final's conditioning. The whole clip is one latent, so the redraw is consistent over time; no frame is
decoded and encoded again in between (an encode of the draft's video softened it, scratchpad trial).

It applies to Render final when the clip shows a draft whose text, camera and references are still the ones it was
made with. A changed shot gets a fresh final, as before.

Only what the timeline shows is redrawn (user 2026-11-30: "I trimmed the clip and nested it, and it still refuses"):
the draft's latents are cut after the last frame any use of the clip shows (V1, V2, inside a nest as far as the nest
is shown), on the latent's grid, from frame 0 so every in and out stays as it is. When even that is more than the card
holds at the final's size, the final is drawn a little smaller, same shape, instead of refused; Export scales it.
"""
import os

try:
    from . import cf_ladder
    from .holds import hold_path
    from .policy import audio_ticks, legal_length, video_steps
except ImportError:
    import cf_ladder
    from holds import hold_path
    from policy import audio_ticks, legal_length, video_steps

LOADER = "700"
# The sigmas the redraw runs: the one video ladder's 2K redraw (native-workflows/video-tiers.json,), the same
# as Create Video's 2K and a fresh final's. Until 2026-12-05 this route ran "0.6, 0.3, 0.0" from a 1472x832 draft
# (SH030 trial 2026-11-27); the A/B of the two redraws is.
TAIL = cf_ladder.REDRAW_SIGMAS
WHICH = "final"     # start from the draft as it was shown (a refined take's redrawn latent; a ladder draft has only "video")
COMPARED = ("action", "camera", "speaker", "dialogue", "sound", "music", "cast")


def output_root():
    import folder_paths
    return folder_paths.get_output_directory()


def source_take(project, clip, quality, active_take, root=None):
    """The draft take a final of this clip keeps, or None for a fresh final."""
    if quality != "final" or clip.get("kind") == "footage" or clip.get("link") or clip.get("cf_region"):
        return None
    take = active_take(clip)
    if not take or take.get("quality") != "draft" or take.get("upscaled"):
        return None
    saved = take.get("saved") or {}
    for key in COMPARED:
        now, then = clip.get(key), saved.get(key)
        if key == "cast":
            if sorted(now or []) != sorted(then or []):
                return None
        elif str(now or "").strip() != str(then or "").strip():
            return None
    path = hold_path(os.path.join(root or output_root(), take.get("subfolder", ""), take["file"]))
    if not os.path.exists(path):
        return None
    return dict(take, cf_used=used_end(project, clip["id"]))   # a copy: the project's take stays as it is


def used_end(project, clip_id):
    """The frame of the clip's take after the last one the cut shows: its items on V1 and V2, and inside each nest as
    far as that nest is shown. 0 when the clip is on no line. Pure."""
    end = 0
    for item in list(project.get("timeline") or []) + list(project.get("cf_v2") or []):
        if item.get("clip") == clip_id and not item.get("cf_nest"):   # a nest's pieces are counted through its uses
            end = max(end, int(item.get("out") or 0))
    nests = {n.get("id"): n for n in project.get("cf_nests") or []}
    for use in project.get("cf_nest_uses") or []:
        use_in, use_out = int(use.get("in") or 0), int(use.get("out") or 0)
        for item in (nests.get(use.get("nest")) or {}).get("items") or []:
            if item.get("clip") != clip_id:
                continue
            speed = float(item.get("speed") or 1.0)
            tl_len = max(1, int(round((int(item["out"]) - int(item["in"])) / speed)))
            i_start = int(item.get("start") or 0)
            vis_start = max(0, use_in - i_start)
            vis_end = min(tl_len, use_out - i_start)
            if vis_end > vis_start:
                used_out = min(int(item["out"]), int(item["in"]) + int(round(vis_end * speed)))
                end = max(end, used_out)
    return end


def window(used, total):
    """How many frames of a take of `total` frames the final redraws: from frame 0 to the first legal length that covers
    `used`, or the whole take. Pure."""
    total = int(total)
    if not used or used >= total:
        return total
    count = 5 + max(0, -(-(int(used) - 5) // 17)) * 17
    return count if count < total and legal_length(count) else total


def fit(frames, width, height):
    """The final's size for `frames` frames: as it is when the card holds it, else the same shape a little smaller, in
    steps of 32, the largest that fits. Pure."""
    if not frames or frames * width * height <= FINAL_BUDGET:
        return width, height
    shape = float(width) / height
    h = int(height) // 32 * 32
    while h > 256:
        w = int(round(h * shape / 32.0)) * 32
        if frames * w * h <= FINAL_BUDGET:
            return w, h
        h -= 32
    return int(round(256 * shape / 32.0)) * 32, 256


# The longest redraw the 24 GB card holds at the final's size: 5 s at 1920x1088 rendered, an 8 s clip (heist D1, 192
# frames) ran out of memory in the redraw twice and took the whole worker down (2026-11-29). Counted in pixel-frames,
# so a smaller final may run longer.
FINAL_BUDGET = 132 * 1920 * 1088


def check_length(frames, width, height, name="this clip"):
    """Refuse a final that would not fit the GPU, with what to do, instead of letting the worker crash."""
    if frames and width and height and frames * width * height > FINAL_BUDGET:
        longest = FINAL_BUDGET / float(width * height) / 24.0
        raise ValueError("%s is %.1f s: a final fits the GPU up to %.1f s at %dx%d. Trim the clip to that"
                         " length or keep the draft." % (name, frames / 24.0, longest, width, height))


def check_graph(graph, name="this clip"):
    """Any final, kept from its draft or fresh (an extension renders fresh): its refine take (80), or the take itself
    (10), must fit the GPU. The heist D1 extension was a fresh 8 s final and crashed the worker the same way."""
    node = (graph.get("80") or graph.get("10") or {}).get("inputs", {})
    check_length(int(node.get("length") or 0), int(node.get("width") or 0), int(node.get("height") or 0), name)


def fit_fresh(graph, project, clip):
    """A fresh final (a changed shot, or an extension, which never keeps its draft) is cut to what the cut shows and
    fitted to the card the same way, when its end holds nothing: no pinned last frame, and not a clip that extends
    backwards or bridges into the next (their held frames are at the end). An extension forwards keeps at least the
    frames it holds from its source. Refused only when it still does not fit (user 2026-11-30: heist v11 D1, an
    extension, trimmed and nested, was refused).

    A clip whose end is held (a bridge, a backwards extension, a pinned last frame) keeps its whole length and is only
    drawn a little smaller, same shape; Export scales it (user 2026-12-06 on "Bridge from SA is 8.0 s: a final fits the
    GPU up to 4.7 s ... Trim the clip": "as a user you just want it to work", find a smarter way without telling)."""
    name = clip.get("name") or "this clip"
    link = clip.get("link") or {}
    if "80" in graph and "82" in graph:
        size = graph["80"]["inputs"]
        total = int(size.get("length") or 0)
        frames = total
        if total and not clip.get("last") and link.get("mode") in (None, "extend_after"):
            frames = window(used_end(project, clip["id"]), total)
            held = int(link.get("hold") or 0)
            if frames < held:
                frames = window(held, total)
            for key in ("10", "80"):
                if key in graph:
                    graph[key]["inputs"]["length"] = frames
        if frames:
            width, height = fit(frames, int(size.get("width") or 0), int(size.get("height") or 0))
            graph["80"]["inputs"].update({"width": width, "height": height})
            graph["82"]["inputs"].update({"width": width, "height": height})
    check_graph(graph, name)
    return graph


def route(graph, take):
    """The final's graph with its first pass replaced by the draft's saved latents. Needs the refine nodes (80-91).
    Only the frames the cut shows are redrawn (take["cf_used"], from source_take), at a size the card holds."""
    if not all(key in graph for key in ("82", "83", "90", "91")):
        return graph
    size = graph.get("80", {}).get("inputs", {})
    total = int(take.get("frames") or 0)
    frames = window(take.get("cf_used") or 0, total) if total else 0
    width, height = fit(frames, int(size.get("width") or 0), int(size.get("height") or 0))
    for key in ("10", "80"):
        if key in graph and frames:
            graph[key]["inputs"]["length"] = frames
    graph["80"]["inputs"].update({"width": width, "height": height})
    graph["82"]["inputs"].update({"width": width, "height": height})
    check_length(frames, width, height, take.get("clip") or "this clip")
    file = "%s/%s" % (take["subfolder"], take["file"]) if take.get("subfolder") else take["file"]
    graph[LOADER] = {"class_type": "H3HoldLatent", "inputs": {"file": file, "which": WHICH, "frames": frames if frames < total else 0}}
    graph["82"]["inputs"]["samples"] = [LOADER, 0]
    graph["87"] = {"class_type": "ManualSigmas", "inputs": {"sigmas": TAIL}}
    graph["90"]["inputs"]["sigmas"] = ["87", 0]
    if "17" in graph:
        graph["17"]["inputs"]["samples"] = ["90", 0]       # the sound passes the redraw untouched (its mask is 0)
    if "20" in graph:
        graph["20"]["inputs"]["latent"] = [LOADER, 0]
        graph["20"]["inputs"]["final"] = ["90", 0]
    for key in ("13", "15", "16"):                         # the first pass is the draft's
        graph.pop(key, None)
    return graph


def hold_latent(path, which="final", frames=0):
    """The picture and sound latents a take was sampled in, as one H3 latent for the sampler. which is "final" for the
    picture after a refined take's redraw (the standard draft's 1472x832 picture as it was shown), "video" for its
    first pass; a take without a redraw has only "video". frames, when given, keeps only that many from the start."""
    import comfy.nested_tensor
    from safetensors import safe_open

    with safe_open(path, framework="pt") as saved:
        keys = set(saved.keys())
        if "video" not in keys or "audio" not in keys:
            raise ValueError("%s holds no whole take (saved before takes kept their latents)" % os.path.basename(path))
        video = saved.get_tensor(which if which in keys else "video").float()
        audio = saved.get_tensor("audio").float()
    if frames and legal_length(frames):
        video, audio = video[:, :, :video_steps(frames)], audio[..., :audio_ticks(frames)]
    return {"samples": comfy.nested_tensor.NestedTensor((video, audio))}


def node():
    """The loader node, built on first use so this module imports without ComfyUI (tests)."""
    import folder_paths
    from comfy_api.latest import io

    class H3HoldLatent(io.ComfyNode):
        @classmethod
        def define_schema(cls):
            return io.Schema(
                node_id="H3HoldLatent",
                display_name="H3 Hold Latent",
                category="minimax/h3",
                description="The latents a rendered take was sampled in, picture and sound, read from beside its video, to redraw it larger.",
                inputs=[io.String.Input("file", tooltip="The take's video, inside the output folder; its .hold.safetensors is read."),
                        io.Combo.Input("which", options=["final", "video"], default="final",
                                       tooltip="final: the picture after a refined take's redraw; video: its first pass."),
                        io.Int.Input("frames", default=0, min=0, max=100000, optional=True,
                                     tooltip="Keep only this many frames from the start (a legal H3 length); 0 keeps all.")],
                outputs=[io.Latent.Output(display_name="latent")],
            )

        @classmethod
        def execute(cls, file, which="final", frames=0) -> io.NodeOutput:
            base = os.path.realpath(folder_paths.get_output_directory())
            path = os.path.realpath(hold_path(os.path.join(base, file)))
            if not path.startswith(base + os.sep):
                raise ValueError("%s is not inside the output folder" % file)
            return io.NodeOutput(hold_latent(path, which, int(frames or 0)))

    return H3HoldLatent
