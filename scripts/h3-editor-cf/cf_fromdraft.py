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
"""
import os

try:
    from .holds import hold_path
except ImportError:
    from holds import hold_path

LOADER = "700"
# The sigmas the redraw runs (the standard draft redraws 1024 -> 1472 from 0.42 in one step, cf_studio.STANDARD_TAIL;
# a final's own refine runs three steps from 0.675, project.REFINE_TAIL). Flicker stayed at the draft's level for all three.
TAIL = "0.6, 0.3, 0.0"   # two steps: SH030 trial 2026-11-27, more knit and skin texture than 0.42, the face kept; 0.675 smoothed skin
WHICH = "final"     # start from the draft as it was shown (its refined 1472x832 latent)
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
    return take if os.path.exists(path) else None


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


def route(graph, take):
    """The final's graph with its first pass replaced by the draft's saved latents. Needs the refine nodes (80-91)."""
    if not all(key in graph for key in ("82", "83", "90", "91")):
        return graph
    size = graph.get("80", {}).get("inputs", {})
    check_length(int(take.get("frames") or 0), int(size.get("width") or 0), int(size.get("height") or 0), take.get("clip") or "this clip")
    file = "%s/%s" % (take["subfolder"], take["file"]) if take.get("subfolder") else take["file"]
    graph[LOADER] = {"class_type": "H3HoldLatent", "inputs": {"file": file, "which": WHICH}}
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


def hold_latent(path, which="final"):
    """The picture and sound latents a take was sampled in, as one H3 latent for the sampler. which is "final" for the
    picture after a refined take's redraw (the standard draft's 1472x832 picture as it was shown), "video" for its
    first pass; a take without a redraw has only "video"."""
    import comfy.nested_tensor
    from safetensors import safe_open

    with safe_open(path, framework="pt") as saved:
        keys = set(saved.keys())
        if "video" not in keys or "audio" not in keys:
            raise ValueError("%s holds no whole take (saved before takes kept their latents)" % os.path.basename(path))
        video = saved.get_tensor(which if which in keys else "video").float()
        audio = saved.get_tensor("audio").float()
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
                                       tooltip="final: the picture after a refined take's redraw; video: its first pass.")],
                outputs=[io.Latent.Output(display_name="latent")],
            )

        @classmethod
        def execute(cls, file, which="final") -> io.NodeOutput:
            base = os.path.realpath(folder_paths.get_output_directory())
            path = os.path.realpath(hold_path(os.path.join(base, file)))
            if not path.startswith(base + os.sep):
                raise ValueError("%s is not inside the output folder" % file)
            return io.NodeOutput(hold_latent(path, which))

    return H3HoldLatent
