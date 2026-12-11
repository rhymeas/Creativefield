"""CreativeField Remove (2026-12-10, M1.3: a fast clean plate for Decompose into layers).

Takes what is under a mask out of a picture and fills the place from its surroundings, the same way every time and in
about a second, with no prompt. The model is LaMa (big-lama) by Roman Suvorov et al., Samsung AI Center (Apache-2.0,
https://github.com/advimman/lama), run on the graphics card through spandrel's LaMa architecture, which ComfyUI already
ships. The weights are the safely loadable copy lllyasviel/Annotators ControlNetLama.pth (plain tensors); their keys
only get the "generator." prefix spandrel expects.

LaMa is fully convolutional but was trained at 256 to 512 pixels: each run works on a crop around the masked area, with
as much surrounding as the hole is large, scaled so its long side is at most WORK_MAX, and only the masked pixels of
the result go back into the full-size picture. The node reads only its model file and opens no network.
"""
import os
import torch
import torch.nn.functional as F
import folder_paths
import comfy.model_management
import comfy.utils

WORK_MAX = 1024  # long side of the crop LaMa sees
if "inpaint" not in folder_paths.folder_names_and_paths:
    folder_paths.folder_names_and_paths["inpaint"] = ([os.path.join(folder_paths.models_dir, "inpaint")], {".pth", ".safetensors"})

_cache = {}


def load_lama(name):
    """The spandrel LaMa descriptor for a weights file, loaded once (plain tensors only)."""
    if name not in _cache:
        from spandrel import ModelLoader
        path = folder_paths.get_full_path("inpaint", name)
        if path is None:
            raise RuntimeError(f"Model file not found: {name}")
        sd = comfy.utils.load_torch_file(path, safe_load=True)
        if not any(k.startswith(("generator.", "model.model.")) for k in sd):
            sd = {"generator." + k: v for k, v in sd.items()}
        descriptor = ModelLoader().load_from_state_dict(sd)
        if descriptor.architecture.id != "LaMa":
            raise RuntimeError(f"{name} is not a LaMa model.")
        _cache.clear()
        _cache[name] = descriptor.eval()
    return _cache[name]


def crop_box(mask, w, h):
    """The box around every masked pixel, grown by the hole's own size (at least 32 px), inside the picture."""
    ys, xs = torch.nonzero(mask > 0.5, as_tuple=True)
    if not len(ys):
        return None
    x0, x1, y0, y1 = int(xs.min()), int(xs.max()) + 1, int(ys.min()), int(ys.max()) + 1
    grow = max(32, max(x1 - x0, y1 - y0) // 2)
    return max(0, x0 - grow), max(0, y0 - grow), min(w, x1 + grow), min(h, y1 + grow)


def remove(descriptor, image, mask, device):
    """image [3,H,W] 0..1, mask [H,W] 0..1 (white is removed) -> image [3,H,W] with the masked pixels filled."""
    _, h, w = image.shape
    box = crop_box(mask, w, h)
    if box is None:
        return image
    x0, y0, x1, y1 = box
    crop, hole = image[:, y0:y1, x0:x1], (mask[y0:y1, x0:x1] > 0.5).float()
    ch, cw = crop.shape[1:]
    scale = min(1.0, WORK_MAX / max(ch, cw))
    sh, sw = max(16, round(ch * scale / 8) * 8), max(16, round(cw * scale / 8) * 8)
    x = F.interpolate(crop[None], size=(sh, sw), mode="area" if scale < 1 else "bilinear", align_corners=None if scale < 1 else False)
    m = (F.interpolate(hole[None, None], size=(sh, sw), mode="bilinear", align_corners=False) > 0.01).float()
    with torch.no_grad():
        out = descriptor(x.to(device), m.to(device)).float().cpu()
    out = F.interpolate(out, size=(ch, cw), mode="bicubic", align_corners=False).clamp(0, 1)[0]
    result = image.clone()
    result[:, y0:y1, x0:x1] = out * hole + crop * (1 - hole)
    return result


class CreativeFieldRemove:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "image": ("IMAGE",),
            "mask": ("MASK",),
            "model_name": (folder_paths.get_filename_list("inpaint"),),
        }}

    RETURN_TYPES = ("IMAGE",)
    FUNCTION = "run"
    CATEGORY = "CreativeField"

    def run(self, image, mask, model_name):
        device = comfy.model_management.get_torch_device()
        descriptor = load_lama(model_name)
        # The big edit model now stays loaded across a Decompose (server/gpu-lane.ts isLightPack): ask ComfyUI for just
        # enough room for LaMa (0.2 GB weights + work at 1024 px) instead of the old full unload.
        comfy.model_management.free_memory(2 * 1024 ** 3, device)
        descriptor.to(device)
        try:
            masks = mask if mask.dim() == 3 else mask[None]
            frames = []
            for i in range(image.shape[0]):
                m = masks[min(i, masks.shape[0] - 1)]
                if m.shape != image.shape[1:3]:
                    m = F.interpolate(m[None, None], size=image.shape[1:3], mode="bilinear", align_corners=False)[0, 0]
                frames.append(remove(descriptor, image[i].permute(2, 0, 1).float(), m.float(), device).permute(1, 2, 0))
            return (torch.stack(frames).to(image.dtype),)
        finally:
            descriptor.to("cpu")
            comfy.model_management.soft_empty_cache()


NODE_CLASS_MAPPINGS = {"CreativeFieldRemove": CreativeFieldRemove}
NODE_DISPLAY_NAME_MAPPINGS = {"CreativeFieldRemove": "CreativeField Remove (LaMa)"}
