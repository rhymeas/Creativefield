"""CreativeField Part Grid (2026-12-01,: material drop on the canvas).

Every part of a picture, found once, so the canvas can light the part under the pointer with no model call while the
pointer moves. SAM 3.1's image encoder runs once; its mask decoder then takes a grid of single-point prompts in batches
(three mask levels per point: detail, part, whole). Weak masks are dropped (predicted IoU, stability), near duplicates
are merged by IoU (one matrix product on the GPU), the rest are sorted by area, smallest first, and packed as bits:
mask k sets bit k % 8 of colour channel k // 8 of one 512 x 512 picture (up to 24 masks). The canvas reads that picture
into a Uint32 array: a hover is one lookup, and the set bits are the nested parts under the point, smallest first.

Built on ComfyUI core's SAM 3 model (comfy/ldm/sam3, the code path of SAM3_Detect's point prompts); only torch.
The node itself reads no files and opens no network. At start the pack launches sidecar.py (the canvas's fast path, its
own process and its own SAM 3.1 on 127.0.0.1) unless it already runs, and answers GET /creativefield/part-grid/where
with its address; no model work ever runs inside ComfyUI's server. Credit: Meta's SAM 3 / SAM 3.1 (Segment Anything) for the model and the point-grid
"segment everything" method of SAM's automatic mask generator.
"""
import logging
import os
import time
import numpy as np
import torch
import torch.nn.functional as F
import comfy.model_management
import comfy.utils

try:  # Not inside ComfyUI (the tests): no folder list to extend.
    import folder_paths
except ImportError:
    folder_paths = None

# The SAM 2.1 ONNX files the canvas's fast path reads (onnx_engine.py) and the word search helper (concepts.py:
# sam3cpp/sam3-q4_0.ggml and its program, sam3serve.exe or sam3serve without an extension) live in <models>/sams.
# Registering the folder lets ComfyUI list them, so CreativeField sees them and downloads what is missing into the
# same place. A folder another pack registered first gets these kinds added (an empty set already lists everything).
SAMS_FILES = {".onnx", ".onnx_data", ".ggml", ".exe", ""}
if folder_paths is not None:
    if "sams" not in folder_paths.folder_names_and_paths:
        folder_paths.folder_names_and_paths["sams"] = ([os.path.join(folder_paths.models_dir, "sams")], set(SAMS_FILES))
    elif folder_paths.folder_names_and_paths["sams"][1]:
        folder_paths.folder_names_and_paths["sams"][1].update(SAMS_FILES)

SIZE = 1008          # SAM 3's input size
OUT = 512            # the packed picture's size
MAX_MASKS = 24       # three 8-bit channels


def pack_bits(masks):
    """masks [K, H, W] bool (K <= 24, smallest first) -> image [1, H, W, 3] whose bytes hold bit k of mask k.
    Each byte is stored as (byte + 0.5) / 255 so ComfyUI's float -> uint8 save truncates back to the exact byte."""
    k, h, w = masks.shape
    # One GPU op: bit k of a 24-bit word per pixel, then its three bytes as channels.
    shifts = torch.arange(k, device=masks.device, dtype=torch.int32)[:, None, None]
    word = (masks.to(torch.int32) << shifts).sum(dim=0) if k else torch.zeros(h, w, dtype=torch.int32, device=masks.device)
    packed = torch.stack([(word >> 0) & 255, (word >> 8) & 255, (word >> 16) & 255])
    return ((packed.float() + 0.5) / 255.0).permute(1, 2, 0).unsqueeze(0).clamp(0, 1)


def select_mask_indices(masks, scores, iou_limit=0.7, max_masks=MAX_MASKS, min_area=0.0015, max_area=0.95):
    """Return sorted (smallest-first) indices of non-duplicate masks passing area thresholds."""
    if masks.shape[0] == 0:
        return torch.zeros(0, dtype=torch.long, device=masks.device)
    step = max(1, masks.shape[-1] // 128)
    flat = masks[:, ::step, ::step].flatten(1).float()
    area = flat.mean(1)
    keep_idx = torch.nonzero((area >= min_area) & (area <= max_area), as_tuple=False).flatten()
    if keep_idx.numel() == 0:
        return torch.zeros(0, dtype=torch.long, device=masks.device)
    flat = flat[keep_idx]
    scores = scores[keep_idx]
    area = area[keep_idx]
    order = torch.argsort(scores, descending=True)
    keep_idx, flat, area = keep_idx[order], flat[order], area[order]
    inter = flat @ flat.T
    union = flat.sum(1)[:, None] + flat.sum(1)[None, :] - inter
    iou = (inter / union.clamp(min=1)).cpu()
    chosen = []
    for index in range(keep_idx.shape[0]):
        if all(iou[index, other] <= iou_limit for other in chosen):
            chosen.append(index)
        if len(chosen) >= max_masks:
            break
    chosen_t = torch.tensor(chosen, dtype=torch.long, device=masks.device)
    return keep_idx[chosen_t][torch.argsort(area[chosen_t])]


def select_masks(masks, scores, iou_limit=0.7, max_masks=MAX_MASKS, min_area=0.0015, max_area=0.95):
    """masks [M, H, W] bool, scores [M]: drop too small / too large, keep the best of near duplicates (IoU above
    `iou_limit`), at most `max_masks`, returned smallest first."""
    return masks[select_mask_indices(masks, scores, iou_limit=iou_limit, max_masks=max_masks, min_area=min_area, max_area=max_area)]


def smooth(masks):
    """Close then open with a 3 x 3 square on the GPU: fills one-pixel gaps, then shaves one-pixel spurs and specks."""
    if masks.shape[0] == 0:
        return masks
    grow = lambda t: F.max_pool2d(t, 3, 1, 1)
    shrink = lambda t: -F.max_pool2d(-t, 3, 1, 1)
    m = masks.float()[:, None]
    m = grow(shrink(shrink(grow(m))))
    return m[:, 0] > 0.5


def tidy(masks, island=0.05, hole=None):
    """Each part as one body: pieces smaller than `island` of the part are dropped (specks in a backdrop), and holes
    smaller than `hole` pixels or 2 % of the part are filled (pinholes from a highlight or a texture, a backdrop's ragged
    edge); large openings such as the space between legs stay open."""
    if masks.shape[0] == 0:
        return masks
    import cv2
    h, w = masks.shape[-2:]
    hole = hole or max(16, int(h * w * 0.00025))
    out = []
    for m in masks.cpu().numpy().astype(np.uint8):
        n, labels, stats, _ = cv2.connectedComponentsWithStats(m, connectivity=8)
        if n > 2:
            areas = stats[1:, cv2.CC_STAT_AREA]
            m = np.isin(labels, np.nonzero(areas >= max(4, island * areas.sum()))[0] + 1).astype(np.uint8)
        n, labels, stats, _ = cv2.connectedComponentsWithStats(1 - m, connectivity=4)
        if n > 1:
            x, y, bw, bh, area = (stats[1:, i] for i in range(5))
            # The limit grows with the part (2 % of it): a backdrop's ragged edge closes, the space between legs stays.
            limit = max(hole, int(0.02 * m.sum()))
            m = np.maximum(m, np.isin(labels, np.nonzero(area < limit)[0] + 1).astype(np.uint8))
        out.append(m)
    return torch.from_numpy(np.stack(out)).bool().to(masks.device)


def tidy_numpy(masks_np, island=0.05, hole=None):
    """NumPy version of `tidy`: accepts uint8 array [K, H, W] -> cleaned uint8 array [K, H, W] without extra GPU copies."""
    if masks_np.shape[0] == 0:
        return masks_np
    import cv2
    h, w = masks_np.shape[-2:]
    hole = hole or max(16, int(h * w * 0.00025))
    out = []
    for m in masks_np:
        n, labels, stats, _ = cv2.connectedComponentsWithStats(m, connectivity=8)
        if n > 2:
            areas = stats[1:, cv2.CC_STAT_AREA]
            m = np.isin(labels, np.nonzero(areas >= max(4, island * areas.sum()))[0] + 1).astype(np.uint8)
        n, labels, stats, _ = cv2.connectedComponentsWithStats(1 - m, connectivity=4)
        if n > 1:
            area = stats[1:, 4]
            limit = max(hole, int(0.02 * m.sum()))
            m = np.maximum(m, np.isin(labels, np.nonzero(area < limit)[0] + 1).astype(np.uint8))
        out.append(m)
    return np.stack(out)


def pack_bits_numpy(masks_np, h, w):
    """Pack uint8 binary masks [K, H, W] (K <= 24) directly into RGB uint8 image [H, W, 3] on CPU."""
    k = masks_np.shape[0]
    if k == 0:
        return np.zeros((h, w, 3), dtype=np.uint8)
    word = np.zeros((h, w), dtype=np.uint32)
    for idx in range(k):
        word |= masks_np[idx].astype(np.uint32) << idx
    return np.stack([(word & 255).astype(np.uint8), ((word >> 8) & 255).astype(np.uint8), ((word >> 16) & 255).astype(np.uint8)], axis=-1)


def clean(masks):
    """The parts as they are shown and edited: smoothed, one body each, empty ones dropped, smallest first again."""
    masks = tidy(smooth(masks))
    areas = masks.flatten(1).sum(1)
    masks = masks[areas > 0]
    return masks[torch.argsort(masks.flatten(1).sum(1))]


def detail_map(frame, size=128, threshold=0.03):
    """Where the picture has edges or texture (size x size): the second pass prompts only there, so no point lands on a
    flat backdrop and SAM is never asked to invent parts in empty studio light."""
    gray = F.adaptive_avg_pool2d(frame.float().mean(1, keepdim=True), (size, size))
    gx = F.pad(gray[..., :, 2:] - gray[..., :, :-2], (1, 1, 0, 0))
    gy = F.pad(gray[..., 2:, :] - gray[..., :-2, :], (0, 0, 1, 1))
    edges = ((gx * gx + gy * gy).sqrt() > threshold).float()
    return (F.max_pool2d(edges, 5, 1, 2) > 0)[0, 0]


def uncovered_points(covered, count, size=SIZE):
    """Up to `count` points (in SAM's size-pixel space) spread evenly over the pixels no part covers yet: the second
    pass finds thin parts (legs, rims) a coarse grid steps over, without a denser grid everywhere."""
    open_ = ~covered
    ys, xs = torch.nonzero(open_, as_tuple=True)
    if ys.numel() == 0 or count <= 0:
        return torch.zeros(0, 2)
    pick = torch.linspace(0, ys.numel() - 1, steps=min(count, ys.numel())).round().long()
    scale = size / covered.shape[-1]
    return torch.stack([(xs[pick].float() + 0.5) * scale, (ys[pick].float() + 0.5) * scale], dim=1)


def keep_light(enc, light):
    """A kept encoding answers points with its own small copy of the prompt encoder and mask decoder (a few MB, shared by
    every kept picture in `light`), never SAM 3.1's own modules: when a render needs the card and SAM leaves the GPU,
    the pictures already read still answer points (, 2026-12-03: every point on a full GPU waited for the image
    encoder to load again and timed out, so the canvas showed the coarse part)."""
    import copy
    if "decoder" not in light:
        light["encoder"], light["decoder"] = copy.deepcopy(enc["encoder"]), copy.deepcopy(enc["decoder"])
    enc["encoder"], enc["decoder"] = light["encoder"], light["decoder"]
    return enc


def place_encoding(enc, device):
    """A kept encoding's tensors on `device` (the GPU to answer a point, the CPU while a render needs the card)."""
    move = lambda t: t.to(device, non_blocking=True)
    enc["feat"], enc["image_pe"], enc["high_res"] = move(enc["feat"]), move(enc["image_pe"]), [move(t) for t in enc["high_res"]]
    return enc


def place_light(light, device):
    """The shared prompt encoder and mask decoder on `device`."""
    for name in ("encoder", "decoder"):
        if name in light:
            light[name].to(device)


def ready_for_point(enc, light):
    """The picture's tensors and the shared decoder on the picture's device, each moved only when it is elsewhere. Both
    are checked: after SAM left the GPU and came back for a new picture, that picture's encoding was on the GPU while the
    decoder stayed in RAM, and every point failed (2026-12-03, "mat1 is on cuda:0, different from other tensors on cpu")."""
    device = torch.device(enc["device"])
    if enc["feat"].device != device:
        place_encoding(enc, device)
    if "decoder" in light and next(light["decoder"].parameters()).device != device:
        place_light(light, device)
    return enc


def encoding_mb(enc):
    return sum(t.numel() * t.element_size() for t in [enc["feat"], enc["image_pe"], *enc["high_res"]]) / 2**20


def commit_free_share():
    """Free share of the Windows commit limit (RAM + page file), or None elsewhere. Once it is used up Windows refuses
    every allocation however much RAM is free, and processes die (: the team server, while an idle H3 worker and
    this sidecar's resting SAM 3.1 held 43 GB between them)."""
    import sys
    if sys.platform != "win32":
        return None
    import ctypes

    class Status(ctypes.Structure):
        _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [(n, ctypes.c_ulonglong) for n in (
            "total_phys", "avail_phys", "total_commit", "avail_commit", "total_virtual", "avail_virtual", "avail_extended")]
    status = Status()
    status.length = ctypes.sizeof(Status)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)) or not status.total_commit:
        return None
    return status.avail_commit / status.total_commit


def rest_step(unused, loaded, on_gpu, gpu_free_gb, commit_share, idle_s, release_s, busy_s=20.0, short_gb=3.0, tight=0.10):
    """What the resting sidecar does now, from seconds `unused`: "keep"; "off_gpu" (SAM 3.1 to RAM after `idle_s`, or after
    `busy_s` when a render runs short of GPU memory; points on kept pictures still answer); or "release" (SAM 3.1 dropped
    from RAM after `release_s`, or after `busy_s` while Windows commit is below `tight` free, the server's own line in
    server/memory-guard.ts; the next part read loads it again, kept pictures still answer points)."""
    if not loaded:
        return "keep"
    if unused >= release_s or (unused >= busy_s and commit_share is not None and commit_share < tight):
        return "release"
    if on_gpu and (unused >= idle_s or (unused >= busy_s and gpu_free_gb < short_gb)):
        return "off_gpu"
    return "keep"


def point_parts_rgb(enc, x, y, size=1024):
    """Fast path for sidecar /point: deduplicate 3 levels at 256x256 before upscaling only survivors to `size`,
    smooth on GPU, tidy on CPU once, and pack directly in NumPy to avoid GPU->CPU->GPU->CPU bounces."""
    with torch.no_grad():
        point = torch.tensor([[[x * SIZE, y * SIZE]]], device=enc["device"], dtype=enc["dtype"])
        sparse, dense = enc["encoder"](points=(point, torch.ones(1, 1, dtype=torch.int32, device=enc["device"])), boxes=None, masks=None)
        low, ious, _, _ = enc["decoder"](image_embeddings=enc["feat"], image_pe=enc["image_pe"], sparse_prompt_embeddings=sparse.to(enc["feat"]),
                                         dense_prompt_embeddings=dense.to(enc["feat"]), high_res_features=enc["high_res"], multimask_output=True, return_all=True)
        low_f = low.float()
        chosen = select_mask_indices(low_f[0] > 0, ious.float()[0], iou_limit=0.9, max_masks=3, min_area=0.0002, max_area=0.98)
        if chosen.numel() == 0:
            return np.zeros((size, size, 3), dtype=np.uint8)
        picked_low = low_f[:, chosen]
        masks = smooth((F.interpolate(picked_low, size=(size, size), mode="bilinear", align_corners=False)[0] > 0))
        cleaned = tidy_numpy(masks.cpu().numpy().astype(np.uint8))
    areas = cleaned.reshape(cleaned.shape[0], -1).sum(axis=1)
    keep = areas > 0
    if not np.any(keep):
        return np.zeros((size, size, 3), dtype=np.uint8)
    cleaned, areas = cleaned[keep], areas[keep]
    cleaned = cleaned[np.argsort(areas)]
    return pack_bits_numpy(cleaned, size, size)


def point_parts(enc, x, y, size=1024):
    """The three mask levels SAM gives for one point (detail, part, whole) on a kept encoding, at `size`, near
    duplicates and empty ones dropped, smallest first. `x`, `y` are 0..1 of the picture."""
    with torch.no_grad():
        point = torch.tensor([[[x * SIZE, y * SIZE]]], device=enc["device"], dtype=enc["dtype"])
        sparse, dense = enc["encoder"](points=(point, torch.ones(1, 1, dtype=torch.int32, device=enc["device"])), boxes=None, masks=None)
        low, ious, _, _ = enc["decoder"](image_embeddings=enc["feat"], image_pe=enc["image_pe"], sparse_prompt_embeddings=sparse.to(enc["feat"]),
                                         dense_prompt_embeddings=dense.to(enc["feat"]), high_res_features=enc["high_res"], multimask_output=True, return_all=True)
        # The logits are enlarged before the threshold: smooth, close edges at the full size.
        masks = F.interpolate(low.float(), size=(size, size), mode="bilinear", align_corners=False)[0] > 0
        return clean(select_masks(masks, ious.float()[0], iou_limit=0.9, max_masks=3, min_area=0.0002, max_area=0.98))


class CreativeFieldPartGrid:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "model": ("MODEL",),
            "image": ("IMAGE",),
            "points_per_side": ("INT", {"default": 16, "min": 4, "max": 32}),
            "extra_points": ("INT", {"default": 64, "min": 0, "max": 256}),
            "pred_iou_thresh": ("FLOAT", {"default": 0.20, "min": 0.0, "max": 1.0, "step": 0.01}),
            "stability_thresh": ("FLOAT", {"default": 0.80, "min": 0.0, "max": 1.0, "step": 0.01}),
        }}

    RETURN_TYPES = ("IMAGE",)
    RETURN_NAMES = ("parts",)
    FUNCTION = "run"
    CATEGORY = "CreativeField"

    def run(self, model, image, points_per_side=16, extra_points=64, pred_iou_thresh=0.20, stability_thresh=0.80, keep=None):
        """`keep` (a dict, direct route only) receives the picture's encoding, so points can be asked about later."""
        marks = [("start", time.perf_counter())]
        # Loading a model that is already on the GPU still costs ~150 ms in ComfyUI: only load when it is not there.
        if model not in comfy.model_management.loaded_models():
            comfy.model_management.load_model_gpu(model)
        marks.append(("load", time.perf_counter()))
        device = comfy.model_management.get_torch_device()
        dtype = model.model.get_dtype()
        sam3 = model.model.diffusion_model
        frame = comfy.utils.common_upscale(image[:1, :, :, :3].movedim(-1, 1), SIZE, SIZE, "bilinear", crop="disabled").to(device=device, dtype=dtype)
        with torch.no_grad():
            # Encoder once (as forward_segment does it).
            bb = sam3.detector.backbone["vision_backbone"]
            if bb.multiplex:
                _, _, features, _ = bb(frame, tracker_mode="interactive")
            else:
                _, _, features, _ = bb(frame, need_tracker=True)
                if sam3.detector.scalp > 0:
                    features = features[:-sam3.detector.scalp]
            high_res = list(features[:-1])
            feat = features[-1]
            b, c, h, w = feat.shape
            tracker = sam3.tracker
            no_mem = getattr(tracker, "interactivity_no_mem_embed", None)
            if no_mem is None:
                no_mem = getattr(tracker, "no_mem_embed", None)
            if no_mem is not None:
                flat = feat.flatten(2).permute(0, 2, 1)
                feat = (flat + no_mem.to(flat)).view(b, h, w, c).permute(0, 3, 1, 2)
            torch.cuda.synchronize(); marks.append(("encode", time.perf_counter()))
            encoder = getattr(tracker, "interactive_sam_prompt_encoder", None) or tracker.sam_prompt_encoder
            decoder = getattr(tracker, "interactive_sam_mask_decoder", None) or tracker.sam_mask_decoder
            image_pe = encoder.get_dense_pe().to(feat)
            if keep is not None:
                keep.update(feat=feat, high_res=high_res, encoder=encoder, decoder=decoder, image_pe=image_pe, device=device, dtype=dtype)
            found, scores = [], []

            def decode(points):
                """The decoder on single-point prompts, in batches of 16; all three levels per point; the good masks kept."""
                for start in range(0, points.shape[0], 16):
                    batch = points[start:start + 16].to(device=device, dtype=dtype)
                    n = batch.shape[0]
                    sparse, dense = encoder(points=(batch[:, None, :], torch.ones(n, 1, dtype=torch.int32, device=device)), boxes=None, masks=None)
                    low, ious, _, object_logits = decoder(
                        image_embeddings=feat.expand(n, -1, -1, -1), image_pe=image_pe,
                        sparse_prompt_embeddings=sparse.to(feat), dense_prompt_embeddings=dense.to(feat),
                        high_res_features=[f.expand(n, -1, -1, -1) for f in high_res], multimask_output=True, return_all=True)
                    low = low.float()
                    raw_iou = ious.float()
                    # SAM 3.1 returns raw IoU logits (including negative logits on valid crisp sub-parts); convert to 0..1.
                    iou_prob = torch.sigmoid(raw_iou) if (raw_iou.numel() > 0 and (raw_iou.min() < 0 or raw_iou.max() > 1)) else raw_iou
                    # Stability: the mask hardly changes when its threshold moves (as SAM's automatic mask generator).
                    stable = ((low > 1).flatten(2).sum(-1).float() / (low > -1).flatten(2).sum(-1).clamp(min=1).float())
                    good = (iou_prob >= pred_iou_thresh) & (stable >= stability_thresh) & (object_logits.float() > 0).view(n, 1)
                    # Only the masks that pass are enlarged to the packed size.
                    kept = low[good]
                    found.append(F.interpolate(kept[:, None], size=(OUT, OUT), mode="bilinear", align_corners=False)[:, 0] > 0 if kept.shape[0] else torch.zeros(0, OUT, OUT, dtype=torch.bool, device=device))
                    scores.append(stable[good] + 0.15 * iou_prob[good])

            # Pass 1: a coarse grid. Pass 2: points only where no good mask landed yet (thin legs, rims, handles).
            step = SIZE / points_per_side
            decode(torch.tensor([[(x + 0.5) * step, (y + 0.5) * step] for y in range(points_per_side) for x in range(points_per_side)]))
            torch.cuda.synchronize(); marks.append(("pass1", time.perf_counter()))
            # Pass 2 covers pixels where no part-sized mask (< 25% of frame) landed yet so sub-parts inside a whole
            # person/object (clothing, boots, accessories) still get sampled even when a whole mask covers them.
            part_covered = torch.zeros(OUT, OUT, dtype=torch.bool, device=device)
            for masks in found:
                if masks.shape[0]:
                    part_masks = masks[masks.flatten(1).float().mean(1) < 0.25]
                    if part_masks.shape[0]:
                        part_covered |= part_masks.any(0)
            # Uncovered and with picture detail: never a point on a flat backdrop.
            decode(uncovered_points((part_covered[::4, ::4] | ~detail_map(frame)).cpu(), extra_points))
            torch.cuda.synchronize(); marks.append(("pass2", time.perf_counter()))
            masks = torch.cat(found) if found else torch.zeros(0, OUT, OUT, dtype=torch.bool, device=device)
            picked = clean(select_masks(masks, torch.cat(scores) if scores else torch.zeros(0, device=device), min_area=0.0008))
            torch.cuda.synchronize(); marks.append(("select", time.perf_counter()))
        out = pack_bits(picked).cpu()
        marks.append(("pack", time.perf_counter()))
        logging.info("CreativeField Part Grid: %d parts; %s", picked.shape[0], ", ".join(f"{name} {1000 * (t - marks[i][1]):.0f} ms" for i, (name, t) in enumerate(marks[1:])))
        return (out,)


NODE_CLASS_MAPPINGS = {"CreativeFieldPartGrid": CreativeFieldPartGrid}
NODE_DISPLAY_NAME_MAPPINGS = {"CreativeFieldPartGrid": "CreativeField Part Grid (SAM 3)"}


# ── No routes inside ComfyUI (2026-12-01): a direct route here ran SAM 3 while ComfyUI's job thread unloaded every
# model after a job (/free), and that thread died (HostBuffer.truncate failed); the worker then ran no more jobs.
# ComfyUI's model management is not made for a second thread, so the fast path is a separate process with its own
# SAM 3 (scripts/part-grid/sidecar.py); this pack only serves the queued graph. ──

try:
    import atexit
    import os
    if os.environ.get("_CF_IS_SIDECAR") == "1":
        raise RuntimeError("inside sidecar process")
    import socket
    import subprocess
    import sys
    import threading
    from aiohttp import web
    from server import PromptServer

    SIDECAR_PORT = int(os.environ.get("CF_PART_GRID_PORT", "8199"))
    _LOG_CAP_BYTES = 5 * 1024 * 1024

    def _sidecar_running():
        try:
            socket.create_connection(("127.0.0.1", SIDECAR_PORT), timeout=0.3).close()
            return True
        except OSError:
            return False

    _started = {"proc": None, "at": 0.0}
    _start_lock = threading.Lock()

    def _safe_terminate():
        proc = _started["proc"]
        if proc is None:
            return
        try:
            if proc.poll() is None:
                proc.terminate()
        except Exception:
            pass

    def _start_sidecar():
        """Start the sidecar unless it listens or one was started under a minute ago (it needs ~20 s to listen).
        Stall rule (2026-12-04: the sidecar had died a day earlier and quick select fell back to one SAM 3 run per
        concept): sign of life is its port; when it is gone, the next /where starts it again, at most once a minute."""
        if os.environ.get("CF_PART_GRID_SIDECAR", "1") != "1":
            return
        with _start_lock:
            if _sidecar_running():
                return
            proc = _started["proc"]
            if proc is not None and proc.poll() is None and time.time() - _started["at"] < 60:
                return
            if proc is not None and proc.poll() is None:
                try:
                    proc.terminate()  # alive but never listened: replaced
                except Exception:
                    pass
            here = os.path.dirname(os.path.abspath(__file__))
            comfy_dir = os.path.dirname(os.path.dirname(here))
            log_path = os.path.join(comfy_dir, "user", "creativefield-part-grid.log")
            mode = "w" if os.path.exists(log_path) and os.path.getsize(log_path) > _LOG_CAP_BYTES else "a"
            kwargs = {
                "stdin": subprocess.DEVNULL,
                "close_fds": True,
                "creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0),
            }
            if hasattr(subprocess, "STARTUPINFO"):
                si = subprocess.STARTUPINFO()
                si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
                si.wShowWindow = 0
                kwargs["startupinfo"] = si
            with open(log_path, mode, encoding="utf-8") as log:
                _started["proc"] = subprocess.Popen(
                    [sys.executable, "-s", os.path.join(here, "sidecar.py"), "--comfy", comfy_dir, "--port", str(SIDECAR_PORT)],
                    stdout=log, stderr=log, **kwargs,
                )
            _started["at"] = time.time()
            logging.info("CreativeField Part Grid: sidecar started silently on 127.0.0.1:%d", SIDECAR_PORT)

    atexit.register(_safe_terminate)
    _start_sidecar()

    @PromptServer.instance.routes.get("/creativefield/part-grid/where")
    async def creativefield_part_grid_where(request):
        """The port the part grid's own process listens on, on this machine (no model work here); a sidecar that died
        is started again here."""
        _start_sidecar()
        return web.json_response({"port": SIDECAR_PORT})
except Exception as error:  # outside ComfyUI (tests, or inside the sidecar process itself) there is no server to register on
    if os.environ.get("_CF_IS_SIDECAR") != "1":
        logging.warning("CreativeField Part Grid: no sidecar (%s)", error)
