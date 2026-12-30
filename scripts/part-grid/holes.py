"""Openings you see the backdrop through stay open (user 2026-12-14, a green chair against a light wall: "didnt figure out
that the one part is background and not chair even tho it has very clear value and color differentiation").

A part's tidy step fills its holes up to 2 % of the part: SAM leaves pinholes where a highlight or a print sits, and a
backdrop's ragged edge leaves gaps. The light wall seen under a chair's arm was such a hole (0.2 % of the picture, the
chair 12 %), so it was filled and lit as chair. A hole stays open when it looks like what lies around the part and
unlike the part itself: most of it sits within LOOK (CIELAB) of the colours just outside the part, and its mean colour is
at least APART from the ring of part around it. A highlight on a green chair (near white against a pinkish wall, about
19 apart) is still filled; a pinhole (below the caller's minimum hole) is always filled.

Only numpy and OpenCV: the ONNX engine (no PyTorch) and the SAM 3.1 node share it.
"""
import cv2
import numpy as np

LOOK = 12.0
APART = 15.0
SHARE = 0.35
LAB_SIZE = 256


def lab_of(rgb_uint8: np.ndarray, size: int = LAB_SIZE) -> np.ndarray:
    """The picture's colours in CIELAB (L* 0..100, a*, b*) on a `size` x `size` grid: what holes are judged on."""
    small = cv2.resize(np.ascontiguousarray(rgb_uint8[..., :3]), (size, size), interpolation=cv2.INTER_AREA)
    lab = cv2.cvtColor(small.astype(np.uint8), cv2.COLOR_RGB2LAB).astype(np.float32)
    lab[..., 0] *= 100.0 / 255.0
    lab[..., 1:] -= 128.0
    return lab


def at_size(lab: np.ndarray | None, h: int, w: int) -> np.ndarray | None:
    """`lab` stretched to a mask's size (masks and picture share the same 0..1 frame)."""
    if lab is None:
        return None
    return lab if lab.shape[:2] == (h, w) else cv2.resize(lab, (w, h), interpolation=cv2.INTER_LINEAR)


def surroundings(mask: np.ndarray, lab_hw: np.ndarray) -> np.ndarray:
    """The colours in a band just outside the part (about 1/64 of the picture wide), at most 4096 of them."""
    h, w = mask.shape
    reach = max(3, w // 64)
    grown = cv2.dilate(mask, np.ones((2 * reach + 1, 2 * reach + 1), np.uint8))
    band = lab_hw[(grown > 0) & (mask == 0)]
    if band.shape[0] > 4096:
        band = band[np.linspace(0, band.shape[0] - 1, 4096).astype(np.int64)]
    return band


def see_through(mask: np.ndarray, hole: np.ndarray, lab_hw: np.ndarray, band: np.ndarray) -> bool:
    """Whether `hole` (inside `mask`, both uint8 at lab_hw's size) shows the surroundings rather than the part."""
    if band.shape[0] < 16:
        return False
    inside = lab_hw[hole > 0]
    if inside.shape[0] == 0:
        return False
    ring = cv2.dilate(hole, np.ones((7, 7), np.uint8)) & mask & (1 - hole)
    own = lab_hw[ring > 0]
    mean = inside.mean(axis=0)
    if own.shape[0] and float(np.linalg.norm(mean - own.mean(axis=0))) < APART:
        return False
    # Each hole pixel against its nearest surroundings colour, on a sample: most of the hole must look like them.
    sample = inside[np.linspace(0, inside.shape[0] - 1, min(256, inside.shape[0])).astype(np.int64)]
    # Only the closest colour matters. Avoid a 256 x 4096 x 3 temporary
    # and a million square roots, especially during concurrent CPU encoding.
    distances, _ = cv2.batchDistance(sample, band, cv2.CV_32F, normType=cv2.NORM_L2SQR, K=1)
    nearest = np.sqrt(distances[:, 0])
    # Rounding exactly at the strict threshold must follow the original
    # NumPy reduction on every platform.
    close = np.abs(nearest - LOOK) < 1e-4
    if close.any():
        nearest[close] = np.min(np.linalg.norm(sample[close, None, :] - band[None, :, :], axis=2), axis=1)
    return float((nearest < LOOK).mean()) >= SHARE


def holes_to_fill(mask: np.ndarray, labels: np.ndarray, areas: np.ndarray, limit: int, min_hole: int,
                  lab_hw: np.ndarray | None) -> np.ndarray:
    """Labels (1-based, of `labels` from connectedComponents of the mask's outside) of the holes to fill: smaller than
    `limit`, and, from `min_hole` up, not an opening onto the surroundings."""
    small = np.nonzero(areas < limit)[0] + 1
    if lab_hw is None or small.size == 0:
        return small
    h, w = mask.shape
    border = set(np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]])).tolist())
    band = None
    keep = []
    for label in small:
        if areas[label - 1] < min_hole or label in border:
            keep.append(label)
            continue
        if band is None:
            band = surroundings(mask, lab_hw)
        if not see_through(mask, (labels == label).astype(np.uint8), lab_hw, band):
            keep.append(label)
    return np.asarray(keep, dtype=np.int64)
