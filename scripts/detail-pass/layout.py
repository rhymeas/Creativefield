"""Reference Layout (2026-11-28, CONVE-2707,): the Detail Atlas takes its reference crops at the frame's
coordinates, which only works with a start picture of the same framing. A shot without one has only the character's
cast picture (a full figure on a plain background). This node lays that picture out where the person stands in the
first frame: the figure is cut from its plain background, scaled to the person's height and placed over the frame at
the person's box. Then the atlas's crops of face and chest find the right letters (Squarehead's "Creative Field").
Without a person in the first mask frame, or without a figure in the picture, the first frame passes through.
Only torch; no files, network or processes.
"""
import torch
import torch.nn.functional as F


def _resize(image, w, h):
    x = image.movedim(-1, 1)
    x = F.interpolate(x, size=(h, w), mode="bicubic", align_corners=False, antialias=True)
    return x.movedim(1, -1).clamp(0, 1)


def box_of(mask):
    """(x0, y0, x1, y1) around the largest filled area of a 2-D mask, or None. One person: the largest blob wins."""
    ys, xs = torch.nonzero(mask > 0.5, as_tuple=True)
    if xs.numel() == 0:
        return None
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def figure_of(picture, tolerance=0.12):
    """The figure's box in a cast picture: everything that differs from the border's median colour."""
    p = picture[0]
    border = torch.cat([p[0], p[-1], p[:, 0], p[:, -1]])
    background = border.median(dim=0).values
    differs = (p - background).abs().max(dim=-1).values > tolerance
    return box_of(differs.float())


def lay_out(frames, mask, picture):
    frame = frames[:1].clone()
    h, w = frame.shape[1], frame.shape[2]
    m = mask.reshape(-1, mask.shape[-2], mask.shape[-1])[0]
    person = box_of(m)
    figure = figure_of(picture)
    if not person or not figure:
        return frame, "no person or no figure; first frame passed through"
    sx, sy = w / m.shape[1], h / m.shape[0]
    px0, py0, px1, py1 = person[0] * sx, person[1] * sy, person[2] * sx, person[3] * sy
    fx0, fy0, fx1, fy1 = figure
    cut = picture[:1, fy0:fy1, fx0:fx1]
    scale = (py1 - py0) / float(fy1 - fy0)
    cw, ch = max(1, round((fx1 - fx0) * scale)), max(1, round(py1 - py0))
    cut = _resize(cut.float(), cw, ch)
    x = round((px0 + px1) / 2 - cw / 2)
    y = round(py0)
    # Clip to the frame.
    l, t = max(0, x), max(0, y)
    r, b = min(w, x + cw), min(h, y + ch)
    if r <= l or b <= t:
        return frame, "person box outside the frame; first frame passed through"
    frame[:, t:b, l:r] = cut[:, t - y:b - y, l - x:r - x].to(frame.dtype)
    return frame, "figure %dx%d placed at %d,%d (person box %dx%d)" % (cw, ch, x, y, round(px1 - px0), round(py1 - py0))


class CreativeFieldReferenceLayout:
    CATEGORY = "CreativeField"
    DESCRIPTION = ("Lay a character's cast picture out where the person stands in the first frame, so the Detail Atlas "
                   "can take its reference crops (face, chest lettering) from it in a shot without a start picture.")
    RETURN_TYPES = ("IMAGE",)
    RETURN_NAMES = ("reference",)
    FUNCTION = "place"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"frames": ("IMAGE",), "mask": ("MASK",), "picture": ("IMAGE",)}}

    def place(self, frames, mask, picture):
        out, said = lay_out(frames, mask.float().cpu(), picture.cpu())
        print("[CreativeFieldReferenceLayout] " + said)
        return (out.to(frames.device),)
