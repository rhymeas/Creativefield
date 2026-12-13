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
import logging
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


SHADOW_REACH = 0.06  # how far an object's own shadow is looked for, as a share of the hole's long side
SHADOW_DROP = 3 / 255  # darker than the surrounding background by more than this counts as its shadow
SHADOW_CAP = 96  # pixels at LaMa's working size


def _grow(m, r):
    """Square dilation by r pixels, separable so a wide reach stays cheap."""
    if r < 1:
        return m
    k = 2 * r + 1
    return F.max_pool2d(F.max_pool2d(m, (k, 1), 1, (r, 0)), (1, k), 1, (0, r))


def _blur(m, r):
    k = 2 * r + 1
    return F.avg_pool2d(F.avg_pool2d(m, (k, 1), 1, (r, 0), count_include_pad=False), (1, k), 1, (0, r), count_include_pad=False)


def with_shadow(x, m):
    """The hole grown into the removed object's own shadow: the soft darkening it casts on the background next to it.
    Left outside the hole, that ring is what LaMa continues inward, and the plate keeps a pale outline of the object
    (a product on a studio sweep, 2026-12-11). Pixels within reach that are darker than the background around them,
    and connected to the hole, join it. x [1,3,h,w] 0..1, m [1,1,h,w] 0/1, on any device."""
    ys, xs = torch.nonzero(m[0, 0] > 0.5, as_tuple=True)
    if not len(ys):
        return m
    reach = int(min(SHADOW_CAP, max(8, SHADOW_REACH * max(int(ys.max() - ys.min()), int(xs.max() - xs.min())))))
    lum = (0.299 * x[:, 0:1] + 0.587 * x[:, 1:2] + 0.114 * x[:, 2:3])
    near = _grow(m, reach)
    free = 1 - _grow(m, 2 * reach)  # background clear of the object and its shadow
    background = _blur(lum * free, 3 * reach) / _blur(free, 3 * reach).clamp_min(1e-3)
    dark = ((lum < background - SHADOW_DROP) & (near > 0) & (m < 0.5)).float()
    hole, allowed = m.clone(), torch.maximum(m, dark)
    for _ in range(reach // 4 + 1):  # grown from the hole outward only through dark pixels
        hole = _grow(hole, 4) * allowed
    return _grow(hole, 2)


PLAIN_TEXTURE = 0.002  # mean fine detail around the hole below this: a plain background (studio sweep, wall, sky)
BUSY_TEXTURE = 0.004  # above this LaMa's own tones are kept as they are
PLAIN_HALO = 0.12  # on a plain background the hole grows by this share of its long side, over the soft shadow
PLAIN_HALO_CAP = 160  # pixels at LaMa's working size


_NEIGHBOURS = torch.tensor([[0.0, 0.25, 0.0], [0.25, 0.0, 0.25], [0.0, 0.25, 0.0]])


def _membrane(x, m, size=None, iters=60):
    """The hole filled by the smoothest surface through its edge (Laplace's equation, solved coarse to fine): the tone
    a plain background has behind a removed object, gradients included. x [1,C,h,w], m [1,1,h,w] 1 = hole."""
    h, w = x.shape[-2:]
    if min(h, w) > 32:
        small = (max(16, h // 2), max(16, w // 2))
        xs = F.interpolate(x, size=small, mode="area")
        ms = (F.interpolate(m, size=small, mode="area") > 0).float()
        start = F.interpolate(_membrane(xs, ms, iters=iters), size=(h, w), mode="bilinear", align_corners=False)
    else:
        start = (x * (1 - m)).sum((2, 3), keepdim=True) / (1 - m).sum((2, 3), keepdim=True).clamp_min(1)
        start = start.expand_as(x)
    known = x * (1 - m)
    kernel = _NEIGHBOURS.to(x)[None, None].expand(x.shape[1], 1, 3, 3)
    v = known + start * m
    for _ in range(iters):
        v = known + m * F.conv2d(F.pad(v, (1, 1, 1, 1), mode="replicate"), kernel, groups=x.shape[1])
    return v


def _long_side(m):
    ys, xs = torch.nonzero(m[0, 0] > 0.5, as_tuple=True)
    return max(int(ys.max() - ys.min()), int(xs.max() - xs.min())) if len(ys) else 0


def plainness(x, m):
    """1 when the background right around the hole is plain (studio sweep, wall, sky), 0 when it is busy, in between
    when it is between: the mean fine detail in a ring around the hole. x [1,3,h,w], m [1,1,h,w] 1 = hole."""
    r = max(4, _long_side(m) // 16)
    ring = (_grow(m, 2 * r) - _grow(m, 3)).clamp(0, 1)  # clear of the hole edge, which a tight mask still touches
    detail = (x - _blur(x, 2)).abs().mean(1, keepdim=True)
    texture = float((detail * ring).sum() / ring.sum().clamp_min(1))
    weight = min(1.0, max(0.0, (BUSY_TEXTURE - texture) / (BUSY_TEXTURE - PLAIN_TEXTURE)))
    if os.environ.get("CREATIVEFIELD_REMOVE_DEBUG"):
        print(f"plainness: texture {texture:.4f} weight {weight:.2f}")
    return weight


def even_tone(x, out, m, weight):
    """LaMa fills a large hole on a plain light background with a lighter core and a darker rim along the old outline,
    so the plate keeps a pale ghost of the object. On a plain background the fill is the smoothest surface through the
    hole's edge (there is no detail to invent); the busier the background, the more of LaMa's own fill stays, all of
    it around busy backgrounds. x, out [1,3,h,w], m [1,1,h,w] 1 = hole, weight from plainness."""
    if weight == 0:
        return out
    return (out + weight * m * (_membrane(x, m) - out)).clamp(0, 1)


def remove(descriptor, image, mask, device):
    """image [3,H,W] 0..1, mask [H,W] 0..1 (white is removed) -> image [3,H,W] with the masked pixels filled. The hole
    on a plain background also takes in the removed thing's own shadow (with_shadow) and is filled smooth (even_tone);
    around a busy background LaMa fills it as it always did."""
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
        x, m = x.to(device), m.to(device)
        plain = plainness(x, m)
        if plain > 0:  # only a plain background tells an object's shadow apart, and loses nothing to a larger hole
            m = with_shadow(x, m)
            m = _grow(m, int(plain * min(PLAIN_HALO_CAP, PLAIN_HALO * _long_side(m))))
        hole = torch.maximum(hole, (F.interpolate(m.float().cpu(), size=(ch, cw), mode="bilinear", align_corners=False)[0, 0] > 0.5).float())
        out = even_tone(x, descriptor(x, m).float(), m, plain).cpu()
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
        try:
            # A device transfer can fail after moving only part of the cached model.
            descriptor.to(device)
            masks = mask if mask.dim() == 3 else mask[None]
            frames = []
            for i in range(image.shape[0]):
                m = masks[min(i, masks.shape[0] - 1)]
                if m.shape != image.shape[1:3]:
                    m = F.interpolate(m[None, None], size=image.shape[1:3], mode="bilinear", align_corners=False)[0, 0]
                frames.append(remove(descriptor, image[i].permute(2, 0, 1).float(), m.float(), device).permute(1, 2, 0))
            return (torch.stack(frames).to(image.dtype),)
        finally:
            try:
                descriptor.to("cpu")
            except Exception:
                if _cache.get(model_name) is descriptor:
                    del _cache[model_name]
                logging.exception("LaMa offload failed, discarding the cached model")
            finally:
                comfy.model_management.soft_empty_cache()


NODE_CLASS_MAPPINGS = {"CreativeFieldRemove": CreativeFieldRemove}
NODE_DISPLAY_NAME_MAPPINGS = {"CreativeFieldRemove": "CreativeField Remove (LaMa)"}
