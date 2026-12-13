"""Warm edges and fill for Decompose, run by quick_edit.py as its own process.

Holds the two small models of the layer split loaded on the graphics card so a request costs the model's own
fraction of a second instead of a trip through the ComfyUI queue (4-5 s each, mostly queue, transfer and load):
- matte: BiRefNet soft edges, ComfyUI's own loader (comfy.bg_removal_model), as the bg-remove-birefnet workflow runs it;
  the answer is the picture with the matte as its alpha, like that workflow's JoinImageWithAlpha output.
- fill: LaMa from our creativefield-lama-remove pack (its load_lama and remove), as the remove-lama workflow runs it.
Same results as the queued workflows: the same loaders, the same code, the same files, and pixels cut to 8 bits
the way SaveImage does (truncated, not rounded).

Protocol on stdin/stdout, one line each (other output is ignored by the reader):
  -> "@@{"ready": true, "matte": bool, "fill": bool}"     once, after the imports
  <- "matte <picture> <out.png>"                           -> "@@{"ok": true}" or "@@{"ok": false, "error": ...}"
  <- "fill <picture> <mask> <out.png>"                     white in the mask's red channel is filled
Paths contain no line breaks; they are the rest of the line split on " | " so spaces inside paths are allowed.
"""
import importlib.util
import json
import os
import sys


def say(answer):
    sys.stdout.write("@@" + json.dumps(answer) + "\n")
    sys.stdout.flush()


def main():
    comfy_dir = sys.argv[1]
    sys.argv = [sys.argv[0]]  # ComfyUI's argument parser must see none of ours
    sys.path.insert(0, comfy_dir)
    import numpy as np
    import torch
    from PIL import Image
    import folder_paths
    import comfy.model_management

    def picture(path, mode="RGB"):
        with Image.open(path) as image:
            return torch.from_numpy(np.asarray(image.convert(mode), dtype=np.float32) / 255.0)

    matte_model = {"model": None}
    birefnet = folder_paths.get_full_path("background_removal", "birefnet.safetensors") if "background_removal" in folder_paths.folder_names_and_paths else None

    def matte(source, out):
        if matte_model["model"] is None:
            from comfy.bg_removal_model import load
            matte_model["model"] = load(birefnet)
        image = picture(source)
        with torch.no_grad():
            mask = matte_model["model"].encode_image(image[None])[0].float().cpu()
        rgba = np.dstack([image.numpy() * 255.0, mask.numpy() * 255.0]).clip(0, 255).astype(np.uint8)
        Image.fromarray(rgba, "RGBA").save(out, compress_level=1)

    lama = None
    lama_file = os.path.join(comfy_dir, "custom_nodes", "creativefield-lama-remove", "__init__.py")
    if os.path.isfile(lama_file):
        spec = importlib.util.spec_from_file_location("creativefield_lama_remove", lama_file)
        lama = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(lama)
    lama_name = "ControlNetLama.pth"
    can_fill = lama is not None and folder_paths.get_full_path("inpaint", lama_name) is not None
    device = comfy.model_management.get_torch_device()

    def fill(source, mask_path, out):
        descriptor = lama.load_lama(lama_name).to(device)
        image = picture(source).permute(2, 0, 1)
        mask = picture(mask_path)[:, :, 0]
        if mask.shape != image.shape[1:]:
            mask = torch.nn.functional.interpolate(mask[None, None], size=image.shape[1:], mode="bilinear", align_corners=False)[0, 0]
        result = lama.remove(descriptor, image, mask, device)
        rgb = (result.permute(1, 2, 0).numpy() * 255.0).clip(0, 255).astype(np.uint8)
        Image.fromarray(rgb, "RGB").save(out, compress_level=1)

    # Both models are loaded before "ready", so no question waits on a load (BiRefNet's first job took 19.7 s, later
    # ones 0.4 s); until then the caller runs its queued workflow.
    if birefnet:
        from comfy.bg_removal_model import load
        matte_model["model"] = load(birefnet)
        with torch.no_grad():
            matte_model["model"].encode_image(torch.zeros(1, 64, 64, 3))
    if can_fill:
        # One small fill too, so the graphics card's first-run cost is paid here, not by the first real fill.
        hole = torch.zeros(64, 64)
        hole[16:48, 16:48] = 1.0
        lama.remove(lama.load_lama(lama_name).to(device), torch.full((3, 64, 64), 0.5), hole, device)
    comfy.model_management.soft_empty_cache()
    say({"ready": True, "matte": birefnet is not None, "fill": can_fill})
    for line in sys.stdin:
        verb, _, rest = line.rstrip("\n").partition(" ")
        paths = rest.split(" | ")
        try:
            if verb == "matte" and len(paths) == 2 and birefnet:
                matte(*paths)
            elif verb == "fill" and len(paths) == 3 and can_fill:
                fill(*paths)
            else:
                say({"ok": False, "error": "unknown or unavailable: " + verb})
                continue
            say({"ok": True})
        except Exception as error:  # a bad picture or memory: the caller uses the queued workflow
            say({"ok": False, "error": str(error)[:300]})
        # The models stay on the card, but a job's working memory goes back to it: this helper lives up to 5 minutes
        # idle (quick_edit.IDLE_S), and PyTorch would keep that memory reserved here, out of reach of the renders
        # (BiRefNet runs at 1024 px in float32). After the except block, so a failed job's tensors are already free.
        comfy.model_management.soft_empty_cache()


if __name__ == "__main__":
    main()
