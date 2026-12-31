"""Zero-PyTorch ONNX SAM 2.1 engine with first-principles semantic feature seeding.

The INT8 SAM 2.1 encoder stays on CPU. Compatible CUDA runtimes can accelerate repeated grid prompts.
Instead of running 320 blind uniform grid prompts (most of which hit the same parts), `part_grid_rgb` clusters the
L2-normalized `64x64x256` semantic feature map into coherent regions, computes each region's Euclidean Distance
Transform (EDT) center (pole of inaccessibility), adds sharp CIELAB detail peaks for tiny parts, and decodes via
greedy set-cover skipping already-covered regions (~20-42 decoder passes instead of 320).
"""
import gc
from concurrent.futures import Future, ThreadPoolExecutor
import logging
import subprocess
import threading
import time
import os
import cv2
import numpy as np
import onnxruntime as ort


def _load_holes():
    """holes.py beside this file, loaded by path: the sidecar, ComfyUI and `python -I` tests all find it."""
    import importlib.util
    import sys
    name = "creativefield_part_grid_holes"
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, os.path.join(os.path.dirname(os.path.abspath(__file__)), "holes.py"))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        sys.modules[name] = module
    return sys.modules[name]


holes = _load_holes()

OUT = 512
SIZE = 1024


def box_mask_order(masks: np.ndarray, ious: np.ndarray, box: tuple[float, float, float, float]) -> list[int]:
    """The masks of a box prompt, best first: SAM's quality times how much of the drawn box the mask spans (its bounding
    box inside the drawn box, as a share of the box). For a narrow box around a pole the best-quality mask covered
    38-46 % of it and another the whole pole; this order picks the whole object for a woman, a pole and a street lamp
    (bench 2026-12-11). `masks` [n, h, w] bool over the picture, `box` as 0..1 of the picture."""
    n, h, w = masks.shape
    x0, y0, x1, y1 = box[0] * w, box[1] * h, box[2] * w, box[3] * h
    box_area = max(1e-6, (x1 - x0) * (y1 - y0))
    scores = []
    for i in range(n):
        ys, xs = np.nonzero(masks[i])
        if xs.size == 0:
            scores.append(-1.0)
            continue
        across = max(0.0, min(x1, xs.max() + 1) - max(x0, xs.min()))
        down = max(0.0, min(y1, ys.max() + 1) - max(y0, ys.min()))
        scores.append(float(ious[i]) * across * down / box_area)
    return sorted(range(n), key=lambda i: -scores[i])
MAX_MASKS = 24

_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
_INV_STD = np.array([1.0 / 0.229, 1.0 / 0.224, 1.0 / 0.225], dtype=np.float32)


def find_onnx_model_dir(comfy_dir: str, explicit: str = "") -> str | None:
    """Locate a valid SAM 2.1 ONNX directory without loading PyTorch or weights."""
    candidates = []
    if explicit:
        candidates.append(explicit)
    sams = os.path.join(comfy_dir, "models", "sams")
    candidates.append(os.path.join(sams, "sam2.1-hiera-small-onnx"))
    candidates.append(os.path.join(sams, "sam2.1-hiera-tiny-onnx"))
    for root in candidates:
        if not root or not os.path.isdir(root):
            continue
        for sub in (os.path.join(root, "onnx"), root):
            enc = next((os.path.join(sub, f) for f in ("vision_encoder_int8.onnx", "vision_encoder.onnx") if os.path.isfile(os.path.join(sub, f))), None)
            dec = next((os.path.join(sub, f) for f in ("prompt_encoder_mask_decoder.onnx", "prompt_encoder_mask_decoder_fp16.onnx", "prompt_encoder_mask_decoder_int8.onnx") if os.path.isfile(os.path.join(sub, f))), None)
            if enc and dec:
                return sub
    return None


def _smooth_and_tidy(masks_bin: np.ndarray, island: float = 0.05, lab: np.ndarray | None = None) -> tuple[np.ndarray, np.ndarray]:
    """Close then open (3x3) and drop islands / fill small holes; returns `(masks [K,H,W] uint8, areas [K])`. With the
    picture's `lab` (holes.lab_of), a hole that shows the surroundings (the wall under a chair's arm) stays open."""
    if masks_bin.shape[0] == 0:
        return masks_bin, np.zeros(0, dtype=np.int64)
    h, w = masks_bin.shape[-2:]
    min_hole = max(16, int(h * w * 0.00025))
    lab_hw = holes.at_size(lab, h, w)
    kernel = np.ones((3, 3), dtype=np.uint8)
    out = []
    areas = []
    for raw in masks_bin:
        m = cv2.morphologyEx(raw.astype(np.uint8), cv2.MORPH_CLOSE, kernel)
        m = cv2.morphologyEx(m, cv2.MORPH_OPEN, kernel)
        n, labels, stats, _ = cv2.connectedComponentsWithStats(m, connectivity=8)
        if n > 2:
            cc_areas = stats[1:, cv2.CC_STAT_AREA]
            keep = np.nonzero(cc_areas >= max(4, island * cc_areas.sum()))[0] + 1
            membership = np.zeros(n, dtype=np.uint8)
            membership[keep] = 1
            m = membership[labels]
        n, labels, stats, _ = cv2.connectedComponentsWithStats(1 - m, connectivity=4)
        if n > 1:
            hole_areas = stats[1:, cv2.CC_STAT_AREA]
            limit = max(min_hole, int(0.02 * m.sum()))
            fill = holes.holes_to_fill(m, labels, hole_areas, limit, min_hole, lab_hw)
            if fill.size:
                membership = np.zeros(n, dtype=np.uint8)
                membership[fill] = 1
                m = np.maximum(m, membership[labels])
        area = int(m.sum())
        if area > 0:
            out.append(m)
            areas.append(area)
    if not out:
        return np.zeros((0, h, w), dtype=np.uint8), np.zeros(0, dtype=np.int64)
    return np.stack(out), np.asarray(areas, dtype=np.int64)


def pack_bits_numpy(masks_np: np.ndarray, h: int, w: int) -> np.ndarray:
    """Pack uint8 binary masks [K, H, W] (K <= 24, smallest first) into RGB uint8 [H, W, 3]."""
    k = masks_np.shape[0]
    if k == 0:
        return np.zeros((h, w, 3), dtype=np.uint8)
    word = np.zeros((h, w), dtype=np.uint32)
    for idx in range(min(k, MAX_MASKS)):
        word |= masks_np[idx].astype(np.uint32) << idx
    return np.stack([
        (word & 255).astype(np.uint8),
        ((word >> 8) & 255).astype(np.uint8),
        ((word >> 16) & 255).astype(np.uint8),
    ], axis=-1)


def select_masks_numpy(masks_bin: np.ndarray, scores: np.ndarray, iou_limit: float = 0.70, max_masks: int = MAX_MASKS,
                       min_area: float = 0.0008, max_area: float = 0.95) -> np.ndarray:
    """Greedy IoU-NMS keeping the highest-scoring non-duplicate masks sorted smallest-first; returns chosen indices."""
    if masks_bin.shape[0] == 0:
        return np.zeros(0, dtype=np.int64)
    side = masks_bin.shape[-1]
    step = max(1, side // 64)
    flat = masks_bin[:, ::step, ::step].reshape(masks_bin.shape[0], -1).astype(np.float32)
    area = flat.mean(axis=1)
    keep_idx = np.nonzero((area >= min_area) & (area <= max_area))[0]
    if keep_idx.size == 0:
        return np.zeros(0, dtype=np.int64)
    flat = flat[keep_idx]
    area = area[keep_idx]
    sc = scores[keep_idx]
    order = np.argsort(-sc)
    keep_idx, flat, area = keep_idx[order], flat[order], area[order]
    sums = flat.sum(axis=1)
    inter = flat @ flat.T
    union = np.maximum(1.0, sums[:, None] + sums[None, :] - inter)
    iou = inter / union
    chosen = []
    for i in range(keep_idx.shape[0]):
        if all(iou[i, j] <= iou_limit for j in chosen):
            chosen.append(i)
            if len(chosen) >= max_masks:
                break
    chosen_arr = np.asarray(chosen, dtype=np.int64)
    return keep_idx[chosen_arr][np.argsort(area[chosen_arr])]


def _edt_peaks_from_binary(mask_u8: np.ndarray, min_dist: float = 1.5, ksize: int = 5) -> list[tuple[int, int, float]]:
    """Return local EDT maxima `(x, y, dist)` sorted deepest-first inside `mask_u8 > 0`."""
    dt = cv2.distanceTransform(mask_u8, cv2.DIST_L2, 5)
    dilated = cv2.dilate(dt, np.ones((ksize, ksize), dtype=np.uint8))
    ys, xs = np.nonzero((dt >= min_dist) & (dt == dilated))
    if ys.size == 0:
        return []
    vals = dt[ys, xs]
    order = np.argsort(-vals)
    return [(int(xs[i]), int(ys[i]), float(vals[i])) for i in order]


def colour_seeds(rgb_uint8):
    """Image-only detail poles can be computed while the GPU sees the picture."""
    raw_seeds = []
    # 3. High-contrast CIELAB detail peaks on 128x128: rescues tiny pockets, trims, straps, buttons & stems.
    small = cv2.resize(rgb_uint8, (128, 128), interpolation=cv2.INTER_AREA)
    lab = cv2.cvtColor(small, cv2.COLOR_RGB2LAB).astype(np.float32)
    gx_l = cv2.Sobel(lab[..., 0], cv2.CV_32F, 1, 0, ksize=3) * 0.25
    gy_l = cv2.Sobel(lab[..., 0], cv2.CV_32F, 0, 1, ksize=3) * 0.25
    gx_a = cv2.Sobel(lab[..., 1], cv2.CV_32F, 1, 0, ksize=3) * 0.25
    gy_a = cv2.Sobel(lab[..., 1], cv2.CV_32F, 0, 1, ksize=3) * 0.25
    gx_b = cv2.Sobel(lab[..., 2], cv2.CV_32F, 1, 0, ksize=3) * 0.25
    gy_b = cv2.Sobel(lab[..., 2], cv2.CV_32F, 0, 1, ksize=3) * 0.25
    lab_grad = np.sqrt(gx_l * gx_l + gy_l * gy_l + 0.5 * (gx_a * gx_a + gy_a * gy_a + gx_b * gx_b + gy_b * gy_b))
    detail_mask = cv2.dilate((lab_grad > 10.0).astype(np.uint8), np.ones((5, 5), dtype=np.uint8)) > 0

    smooth_lab = cv2.blur(lab, (3, 3))
    q_id = (
        (smooth_lab[..., 0].astype(np.int32) // 24) * 256
        + (smooth_lab[..., 1].astype(np.int32) // 16) * 16
        + (smooth_lab[..., 2].astype(np.int32) // 16)
    )
    vals, counts = np.unique(q_id, return_counts=True)
    # Focus on medium/small distinct color regions rather than huge uniform backdrops
    order = np.argsort(-counts)
    picked_buckets = 0
    for idx in order:
        if counts[idx] < 14 or counts[idx] > 4200:
            continue
        bucket = (q_id == vals[idx]).astype(np.uint8)
        n_cc, cc_labels, cc_stats, _ = cv2.connectedComponentsWithStats(bucket, connectivity=8)
        for cc in range(1, n_cc):
            area = int(cc_stats[cc, cv2.CC_STAT_AREA])
            if area < 12 or area > 3500:
                continue
            bx, by, bw, bh = (int(cc_stats[cc, i]) for i in range(4))
            sub = np.zeros((bh + 2, bw + 2), dtype=np.uint8)
            sub[1:-1, 1:-1] = (cc_labels[by:by + bh, bx:bx + bw] == cc).astype(np.uint8)
            sub_dt = cv2.distanceTransform(sub, cv2.DIST_L2, 5)
            dmax = float(sub_dt.max())
            if dmax < 1.5:
                continue
            iy, ix = np.unravel_index(np.argmax(sub_dt), sub_dt.shape)
            ux = (bx + int(ix) - 1 + 0.5) / 128.0
            vy = (by + int(iy) - 1 + 0.5) / 128.0
            # Only tag genuine small/high-contrast components as detail seeds; smooth gradient bands stay regular seeds.
            py_clamped = min(127, max(0, by + int(iy) - 1))
            px_clamped = min(127, max(0, bx + int(ix) - 1))
            has_contrast = bool(detail_mask[by:by + bh, bx:bx + bw].any())
            if not has_contrast and area > 200:
                continue
            is_sharp_detail = has_contrast and (area < 280 or bool(detail_mask[py_clamped, px_clamped]))
            raw_seeds.append((ux, vy, 1.0 + min(0.8, dmax / 10.0), is_sharp_detail))
        picked_buckets += 1
        if picked_buckets >= 28:
            break

    return raw_seeds, detail_mask


def discover_semantic_seeds(feat_64: np.ndarray, rgb_uint8: np.ndarray, *, anchor_preview=False, colour=None) -> tuple[list[tuple[float, float, float, bool]], np.ndarray]:
    """Compute candidate `(u, v, priority, is_detail)` seeds and a 128x128 `detail_mask` from SAM 2.1's `64x64`
    semantic embedding map and perceptual CIELAB contrast. Returns deduplicated seeds ordered by priority."""
    _, c, h, w = feat_64.shape
    f_hwc = feat_64[0].transpose(1, 2, 0).astype(np.float32)
    norms = np.linalg.norm(f_hwc, axis=-1, keepdims=True)
    f_norm = f_hwc / np.maximum(norms, 1e-8)

    # 1. Feature-space cosine boundary distance field on 64x64: peaks sit at the core of each semantic region.
    dx = 1.0 - np.sum(f_norm[:, 1:] * f_norm[:, :-1], axis=-1)
    dy = 1.0 - np.sum(f_norm[1:, :] * f_norm[:-1, :], axis=-1)
    fx = np.zeros((h, w), dtype=np.float32)
    fy = np.zeros((h, w), dtype=np.float32)
    fx[:, :-1] = np.maximum(fx[:, :-1], dx)
    fx[:, 1:] = np.maximum(fx[:, 1:], dx)
    fy[:-1, :] = np.maximum(fy[:-1, :], dy)
    fy[1:, :] = np.maximum(fy[1:, :], dy)
    fgrad = np.hypot(fx, fy)
    edge_thresh = max(0.16, float(np.percentile(fgrad, 72)))
    non_edge = (fgrad <= edge_thresh).astype(np.uint8)

    raw_seeds: list[tuple[float, float, float, bool]] = []
    for px, py, d in _edt_peaks_from_binary(non_edge, min_dist=1.4, ksize=5)[:28]:
        raw_seeds.append(((px + 0.5) / w, (py + 0.5) / h, 2.0 + min(1.0, d / 8.0), False))

    # 2. Cosine farthest-point semantic clustering on 64x64: ensures distinct parts (hoodie, shorts, gloves, head)
    #    each get an interior EDT pole even when adjacent parts share a smooth transition.
    f_flat = f_norm.reshape(-1, c)
    dt64 = cv2.distanceTransform(non_edge, cv2.DIST_L2, 5).reshape(-1)
    first_idx = int(np.argmax(dt64))
    protos = [f_flat[first_idx]]
    max_sim = f_flat @ f_flat[first_idx]
    for _ in range(21):
        nxt = int(np.argmin(max_sim))
        if max_sim[nxt] > 0.87:
            break
        pvec = f_flat[nxt]
        protos.append(pvec)
        max_sim = np.maximum(max_sim, f_flat @ pvec)
    proto_mat = np.stack(protos, axis=0)
    cluster_ids = np.argmax(f_flat @ proto_mat.T, axis=1).reshape(h, w)
    for cid in range(len(protos)):
        comp_mask = (cluster_ids == cid).astype(np.uint8)
        n_cc, cc_labels, cc_stats, _ = cv2.connectedComponentsWithStats(comp_mask, connectivity=8)
        for cc in range(1, n_cc):
            area = int(cc_stats[cc, cv2.CC_STAT_AREA])
            if area < 6:
                continue
            bx, by, bw, bh = (int(cc_stats[cc, i]) for i in range(4))
            sub = np.zeros((bh + 2, bw + 2), dtype=np.uint8)
            sub[1:-1, 1:-1] = (cc_labels[by:by + bh, bx:bx + bw] == cc).astype(np.uint8)
            sub_dt = cv2.distanceTransform(sub, cv2.DIST_L2, 5)
            iy, ix = np.unravel_index(np.argmax(sub_dt), sub_dt.shape)
            ux = (bx + int(ix) - 1 + 0.5) / w
            vy = (by + int(iy) - 1 + 0.5) / h
            raw_seeds.append((ux, vy, 1.5 + min(1.0, float(sub_dt[iy, ix]) / 6.0), area < 480))

    # Preserve the original order for equal priorities, regardless of which
    # side finishes first.
    poles, detail_mask = colour if colour is not None else colour_seeds(rgb_uint8)
    colour_start = len(raw_seeds)
    raw_seeds.extend(poles)

    if anchor_preview:
        # Keep several image-derived poles ahead of noisy embedding peaks. Do
        # this before deduplication, otherwise a nearby semantic peak wins.
        raw_seeds.extend(interior_anchors(raw_seeds[colour_start:]))

    # 4. Sparse 5x5 coverage net for low-contrast areas without strong feature boundaries.
    for gy in range(5):
        for gx in range(5):
            raw_seeds.append(((gx + 0.5) / 5.0, (gy + 0.5) / 5.0, 0.2, False))

    # Deduplicate seeds within 3.5 px on 128x128 keeping highest priority first; promote is_detail if either agrees.
    raw_seeds.sort(key=lambda item: -item[2])
    deduped: list[tuple[float, float, float, bool]] = []
    for u, v, prio, is_detail in raw_seeds:
        if not (0.0 <= u < 1.0 and 0.0 <= v < 1.0):
            continue
        gx, gy = u * 128.0, v * 128.0
        merged = False
        for i, (eu, ev, ep, ed) in enumerate(deduped):
            if (gx - eu * 128.0) ** 2 + (gy - ev * 128.0) ** 2 < 3.5 * 3.5:
                if is_detail and not ed:
                    deduped[i] = (eu, ev, ep, True)
                merged = True
                break
        if not merged:
            deduped.append((u, v, prio, is_detail))
            if len(deduped) >= 96:
                break
    return deduped, detail_mask


def interior_anchors(colour_seeds):
    """Prefer well separated, deep interiors with deterministic tie breaks."""
    candidates = sorted(colour_seeds, key=lambda s: (-s[2], s[1], s[0]))
    anchors = []
    for u, v, score, detail in candidates:
        if all((u - x)**2 + (v - y)**2 >= 0.10**2 for x, y, *_ in anchors):
            anchors.append((u, v, 3.1 + score, detail))
            if len(anchors) == 4:
                break
    return anchors


def _cuda_headroom(min_free=2048, max_busy=70):
    """Admit optional decoding only on an idle NVIDIA card with room to spare."""
    if os.environ.get("CUDA_VISIBLE_DEVICES", "0") not in ("0", "0,1"):
        return False
    try:
        result = subprocess.run(
            ["nvidia-smi", "-i", "0", "--query-gpu=memory.free,utilization.gpu", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=2, check=True,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        free, busy = map(int, result.stdout.strip().split(","))
        return free >= min_free and busy < max_busy
    except (OSError, ValueError, subprocess.SubprocessError):
        return False


class GridDecoder:
    """One optional CUDA session. The CPU session stays ready throughout.
    Preparing CUDA overlaps the encoder and never holds up a prompt. Only
    the grid uses CUDA: point/box reads can preempt it on the CPU as before.
    """

    def __init__(self):
        self.session = None
        self.completed = 0
        self.loading = None
        self.failed = False
        self._lock = threading.Lock()
        self._next_probe = 0.0

    model_name = "prompt_encoder_mask_decoder.onnx"

    def can_stage(self):
        return _cuda_headroom()

    def create_session(self, path, options, providers):
        try:
            from grid_replay import PromptReplay, capture_lock
            with capture_lock:
                return PromptReplay(path, options, providers)
        except Exception as exc:
            logging.info("Using dynamic CUDA prompts: %s", exc)
        return ort.InferenceSession(path, sess_options=options, providers=providers)

    def stage(self, path):
        if os.path.basename(path) != self.model_name:
            return
        if "CUDAExecutionProvider" not in ort.get_available_providers():
            return
        with self._lock:
            if self.failed or self.session is not None or self.loading is not None:
                return
            if time.monotonic() < self._next_probe:
                return
            self._next_probe = time.monotonic() + 10
            ticket = self.loading = Future()

        def finish(session=None, error=None):
            with self._lock:
                if self.loading is not ticket:
                    return
                self.loading = None
                self.session = session
                if error is not None:
                    self.failed = True
                    logging.warning("Optional CUDA session unavailable: %s", error)
                ticket.set_result(None)

        # Native session creation is not interruptible. Abandon late results
        # and prevent repeated attempts. Requests never wait on this thread.
        deadline = threading.Timer(30, finish, kwargs={"error": "CUDA startup timed out"})
        deadline.daemon = True

        def load():
            try:
                if not self.can_stage():
                    return
                from grid_replay import preload_runtime
                preload_runtime(ort)
                options = ort.SessionOptions()
                options.intra_op_num_threads = 1
                providers = [("CUDAExecutionProvider", {
                    "use_tf32": 0, "cudnn_conv_algo_search": "HEURISTIC",
                    "arena_extend_strategy": "kSameAsRequested", "gpu_mem_limit": 512 * 1024**2,
                }), "CPUExecutionProvider"]
                session = self.create_session(path, options, providers)
                if "CUDAExecutionProvider" not in session.get_providers():
                    raise RuntimeError("CUDA unavailable")
                finish(session)
            except Exception as exc:
                finish(error=exc)
            finally:
                deadline.cancel()
                finish()

        deadline.start()
        threading.Thread(target=load, name="part-grid-cuda", daemon=True).start()

    def release(self, failed=False):
        with self._lock:
            # A successfully staged session is no longer a failed headroom
            # probe. Allow an immediate warm after an early pressure eviction.
            if self.session is not None and not failed:
                self._next_probe = 0.0
            if self.loading is not None:
                self.loading.set_result(None)
            self.loading = None
            self.session = None
            self.failed |= failed

    def run(self, feed, outputs, resident):
        # Features are constant for this grid's adaptive sequence of up to
        # 24 points. Upload once. Only prompts and result masks cross again.
        session = self.session
        if session is None:
            return None
        try:
            if getattr(type(session), "fixed_prompts", False):
                result = session.run(feed, outputs, resident)
                self.completed += 1
                return result
            binding = session.io_binding()
            for name, value in feed.items():
                if name in ("input_points", "input_labels", "input_boxes"):
                    binding.bind_cpu_input(name, value)
                else:
                    if name not in resident:
                        resident[name] = ort.OrtValue.ortvalue_from_numpy(value, "cuda", 0)
                    binding.bind_ortvalue_input(name, resident[name])
            for name in outputs:
                binding.bind_output(name)
            session.run_with_iobinding(binding)
            result = binding.copy_outputs_to_cpu()
            self.completed += 1
            return result
        except Exception as exc:
            logging.warning("Retrying this point on CPU: %s", exc)
            resident.clear()
            self.release(failed=True)
            return None


def encoder_options():
    # Reuse attention slabs within a run, then release the CPU arena (>1 GiB).
    options = ort.RunOptions()
    options.add_run_config_entry("memory.enable_memory_arena_shrinkage", "cpu:0")
    return options


class OnnxPartEngine:
    """Lazy-loaded ONNX Runtime inference engine for SAM 2.1 Hiera Small / Tiny."""

    def __init__(self, model_sub_dir: str):
        self.grid_decoder = GridDecoder()
        self.accelerator = None
        self.image_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="part-image")
        self._last_rgb = None
        self._last_features = None
        self.encoder_runs = 0
        self.encoder_reuses = 0
        self._enc_run = None
        self.model_dir = model_sub_dir
        self.enc_path = next(
            os.path.join(model_sub_dir, f)
            for f in ("vision_encoder_int8.onnx", "vision_encoder.onnx")
            if os.path.isfile(os.path.join(model_sub_dir, f))
        )
        self.dec_path = next(
            os.path.join(model_sub_dir, f)
            for f in ("prompt_encoder_mask_decoder.onnx", "prompt_encoder_mask_decoder_fp16.onnx", "prompt_encoder_mask_decoder_int8.onnx")
            if os.path.isfile(os.path.join(model_sub_dir, f))
        )
        self._enc_sess: ort.InferenceSession | None = None
        self._dec_sess: ort.InferenceSession | None = None
        self._enc_in: str = "pixel_values"
        self._enc_outs: list[str] = []
        self._dec_in_names: set[str] = set()
        self._dec_out_names: list[str] = []

    @property
    def loaded(self) -> bool:
        return self._enc_sess is not None and self._dec_sess is not None

    @property
    def ready(self) -> bool:
        return self.loaded or (self._dec_sess is not None and self.accelerator is not None
                               and self.accelerator.exact)

    @staticmethod
    def _cpu_session(path):
        options = ort.SessionOptions()
        options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        options.intra_op_num_threads = min(8, os.cpu_count() or 4)
        options.inter_op_num_threads = 1
        options.enable_mem_pattern = True
        options.enable_cpu_mem_arena = True
        return ort.InferenceSession(path, sess_options=options, providers=["CPUExecutionProvider"])

    def ensure_loaded(self, *, decoder_only=False) -> None:
        if self.loaded:
            return
        if not decoder_only and self._enc_sess is None:
            self._enc_run = encoder_options()
            self._enc_sess = self._cpu_session(self.enc_path)
            self._enc_in = self._enc_sess.get_inputs()[0].name
            self._enc_outs = [o.name for o in self._enc_sess.get_outputs()]
        if self._dec_sess is None:
            self._dec_sess = self._cpu_session(self.dec_path)
            self._dec_in_names = {i.name for i in self._dec_sess.get_inputs()}
            self._dec_out_names = [o.name for o in self._dec_sess.get_outputs()]

    def release_transient(self) -> None:
        self.grid_decoder.release()
        self._last_rgb = None
        self._last_features = None

    def unload(self) -> None:
        self.release_transient()
        self._enc_sess = None
        self._dec_sess = None
        gc.collect()

    def encode_with_f32(self, rgb_uint8: np.ndarray) -> tuple[dict, dict[str, np.ndarray]]:
        """Encode one RGB uint8 image once and return `(fp16_cache_entry, float32_features)`."""
        accelerator = getattr(self, "accelerator", None)
        fast = accelerator is not None and accelerator.exact
        if not fast:
            self.ensure_loaded()
        img = cv2.resize(rgb_uint8, (SIZE, SIZE), interpolation=cv2.INTER_LINEAR)
        lab = self.image_pool.submit(holes.lab_of, rgb_uint8) if fast else None
        # File metadata, codecs and canvas export can change the file key
        # without changing any encoder input. Compare all bytes after resize,
        # never a thumbnail hash. The original still supplies its own Lab data.
        if self._last_rgb is not None and np.array_equal(img, self._last_rgb):
            self.encoder_reuses += 1
            feats_f32 = self._last_features
        else:
            feats_f32 = accelerator.image_features(img) if accelerator is not None else None
            if feats_f32 is None:
                self.ensure_loaded()
                feats_f32 = self._run_encoder(img)
            self.encoder_runs += 1
            self._last_rgb = img
            self._last_features = feats_f32
        if fast:
            halves = {name: self.image_pool.submit(val.astype, np.float16) for name, val in feats_f32.items()}
            feats_fp16 = {name: np.ascontiguousarray(job.result()) for name, job in halves.items()}
        else:
            feats_fp16 = {name: np.ascontiguousarray(val.astype(np.float16)) for name, val in feats_f32.items()}
        return {"feats_fp16": feats_fp16, "out_names": self._enc_outs,
                "lab": lab.result() if lab else holes.lab_of(rgb_uint8)}, feats_f32

    def _run_encoder(self, img: np.ndarray) -> dict[str, np.ndarray]:
        return self.encode_session(img, self._enc_sess, self._enc_run)

    def encode_session(self, img, session, run_options=None):
        arr = img.astype(np.float32)
        arr *= 1.0 / 255.0
        arr -= _MEAN
        arr *= _INV_STD
        pixel_values = np.ascontiguousarray(arr.transpose(2, 0, 1)[None])
        outs = session.run(None, {self._enc_in: pixel_values}, run_options)
        return {name: val.astype(np.float32, copy=False) for name, val in zip(self._enc_outs, outs)}

    def encode(self, rgb_uint8: np.ndarray) -> dict:
        """Encode one RGB uint8 image into compact float16 multi-scale SAM 2.1 feature embeddings."""
        return self.encode_with_f32(rgb_uint8)[0]

    def _feats_f32(self, enc: dict) -> dict[str, np.ndarray]:
        return {k: v.astype(np.float32) for k, v in enc["feats_fp16"].items()}

    def _decode_one(self, feats_f32: dict[str, np.ndarray], u: float, v: float, resident=None) -> tuple[np.ndarray, np.ndarray, float]:
        """Run one single-point decoder pass -> `(masks_256 [3,256,256] f32, iou_prob [3] f32, obj_logit)`."""
        feed = {
            "input_points": np.array([[[[u * SIZE, v * SIZE]]]], dtype=np.float32),
            "input_labels": np.ones((1, 1, 1), dtype=np.int64),
        }
        if "input_boxes" in self._dec_in_names:
            feed["input_boxes"] = np.zeros((1, 0, 4), dtype=np.float32)
        for k, val in feats_f32.items():
            if k in self._dec_in_names:
                feed[k] = val
        result = self.grid_decoder.run(feed, self._dec_out_names, resident) if resident is not None else None
        if result is None:
            result = self._dec_sess.run(None, feed)
        outs = dict(zip(self._dec_out_names, result))
        masks = outs["pred_masks"][0, 0].astype(np.float32)  # [3, 256, 256]
        raw_iou = outs["iou_scores"][0, 0].astype(np.float32).reshape(-1)
        iou_prob = 1.0 / (1.0 + np.exp(-raw_iou)) if (raw_iou.min() < 0.0 or raw_iou.max() > 1.0) else raw_iou
        obj_logit = float(outs["object_score_logits"].reshape(-1)[0]) if "object_score_logits" in outs else 10.0
        return masks, iou_prob, obj_logit

    def _decode_box(self, feats_f32: dict[str, np.ndarray], box: tuple[float, float, float, float]) -> tuple[np.ndarray, np.ndarray]:
        """One box-prompt decoder pass (box as 0..1 of the picture) -> `(masks_256 [3,256,256] f32, iou_prob [3] f32)`."""
        x0, y0, x1, y1 = box
        feed = {
            "input_points": np.zeros((1, 1, 0, 2), dtype=np.float32),
            "input_labels": np.zeros((1, 1, 0), dtype=np.int64),
            "input_boxes": np.array([[[x0 * SIZE, y0 * SIZE, x1 * SIZE, y1 * SIZE]]], dtype=np.float32),
        }
        for k, val in feats_f32.items():
            if k in self._dec_in_names:
                feed[k] = val
        outs = dict(zip(self._dec_out_names, self._dec_sess.run(None, feed)))
        raw_iou = outs["iou_scores"][0, 0].astype(np.float32).reshape(-1)
        iou_prob = 1.0 / (1.0 + np.exp(-raw_iou)) if (raw_iou.min() < 0.0 or raw_iou.max() > 1.0) else raw_iou
        return outs["pred_masks"][0, 0].astype(np.float32), iou_prob

    def box_parts_rgb(self, enc: dict, box: tuple[float, float, float, float], size: int = 1024,
                      feats_f32: dict[str, np.ndarray] | None = None) -> np.ndarray:
        """The one object a rough box around it means (user 2026-12-11: the pole in front of the tram): the mask that best
        answers the box (box_mask_order), cleaned like a point's, packed as a one-part map at `size` x `size`."""
        if self._dec_sess is None:
            self.ensure_loaded()
        if "input_boxes" not in self._dec_in_names:
            return np.zeros((size, size, 3), dtype=np.uint8)
        if feats_f32 is None:
            feats_f32 = self._feats_f32(enc)
        masks_256, ious = self._decode_box(feats_f32, box)
        for i in box_mask_order(masks_256 > 0.0, ious, box):
            area = float((masks_256[i] > 0.0).mean())
            if 0.0002 <= area <= 0.98:
                up = (cv2.resize(masks_256[i], (size, size), interpolation=cv2.INTER_LINEAR) > 0.0)[None]
                cleaned, _ = _smooth_and_tidy(up, lab=enc.get("lab"))
                if cleaned.shape[0]:
                    return pack_bits_numpy(cleaned[:1], size, size)
        return np.zeros((size, size, 3), dtype=np.uint8)

    def part_grid_rgb(self, rgb_uint8: np.ndarray, max_evals: int = 24, pred_iou_thresh: float = 0.62,
                      stability_thresh: float = 0.78, enc: dict | None = None,
                      feats_f32: dict[str, np.ndarray] | None = None,
                      should_yield=None, *, anchor_preview=False, colour=None) -> tuple[np.ndarray, dict, int]:
        """Encode (unless `enc` is already cached) + semantic-seeded adaptive set-cover decode -> `(packed_512x512x3_uint8, enc, eval_count)`."""
        self.grid_decoder.stage(self.dec_path)
        if enc is None:
            enc, feats_f32 = self.encode_with_f32(rgb_uint8)
        elif feats_f32 is None:
            feats_f32 = self._feats_f32(enc)
        # Lowest-resolution 64x64 semantic embedding (typically image_embeddings.2)
        feat_64 = next((v for v in feats_f32.values() if v.ndim == 4 and v.shape[-1] <= 72), feats_f32[enc["out_names"][-1]])
        seeds, detail_mask = discover_semantic_seeds(feat_64, rgb_uint8, anchor_preview=anchor_preview, colour=colour)

        part_covered = np.zeros((128, 128), dtype=bool)
        fine_covered = np.zeros((128, 128), dtype=bool)
        any_covered = np.zeros((128, 128), dtype=bool)
        erode_k = np.ones((3, 3), dtype=np.uint8)

        cand_logits: list[np.ndarray] = []
        cand_scores: list[float] = []
        evals = 0
        misses = 0

        # Keep one provider per grid, even if CUDA finishes loading midway.
        resident = {} if self.grid_decoder.session is not None else None
        for u, v, _prio, is_detail in seeds:
            if evals >= max_evals or misses >= 8:
                break
            gx = min(127, max(0, int(u * 128)))
            gy = min(127, max(0, int(v * 128)))
            if is_detail:
                if fine_covered[gy, gx]:
                    continue
            else:
                if part_covered[gy, gx]:
                    continue
                if any_covered[gy, gx] and not detail_mask[gy, gx]:
                    continue

            if should_yield is not None:
                should_yield()
            evals += 1
            masks_256, ious, obj_logit = self._decode_one(feats_f32, u, v, resident)
            if obj_logit <= 0.0:
                misses += 1
                continue

            pos_neg = np.maximum(1, (masks_256 > -1.0).reshape(3, -1).sum(axis=1))
            stable = (masks_256 > 1.0).reshape(3, -1).sum(axis=1).astype(np.float32) / pos_neg
            bins = masks_256 > 0.0
            areas = bins.reshape(3, -1).mean(axis=1)

            gained_new_coverage = False
            for m_idx in range(3):
                area = float(areas[m_idx])
                if area < 0.0008 or area > 0.95:
                    continue
                if float(ious[m_idx]) < pred_iou_thresh or float(stable[m_idx]) < stability_thresh:
                    continue
                cand_logits.append(masks_256[m_idx])
                cand_scores.append(0.6 * float(stable[m_idx]) + 0.4 * float(ious[m_idx]))

                small_b = cv2.resize(bins[m_idx].astype(np.uint8), (128, 128), interpolation=cv2.INTER_NEAREST) > 0
                if area < 0.90:
                    if float((small_b & ~any_covered).mean()) > 0.003:
                        gained_new_coverage = True
                    any_covered |= small_b
                if area < 0.25:
                    if float((small_b & ~part_covered).mean()) > 0.0015:
                        gained_new_coverage = True
                    eroded = cv2.erode(small_b.astype(np.uint8), erode_k, iterations=1)
                    part_covered |= (eroded if eroded.any() else small_b.astype(np.uint8)) > 0
                if area < 0.06:
                    if float((small_b & ~fine_covered).mean()) > 0.0008:
                        gained_new_coverage = True
                    eroded = cv2.erode(small_b.astype(np.uint8), erode_k, iterations=1)
                    fine_covered |= (eroded if eroded.any() else small_b.astype(np.uint8)) > 0
            misses = 0 if gained_new_coverage else misses + 1

        if not cand_logits:
            return np.zeros((OUT, OUT, 3), dtype=np.uint8), enc, evals

        logits_stack = np.stack(cand_logits, axis=0)
        chosen = select_masks_numpy(logits_stack > 0.0, np.asarray(cand_scores, dtype=np.float32), min_area=0.0008)
        if chosen.size == 0:
            return np.zeros((OUT, OUT, 3), dtype=np.uint8), enc, evals

        picked_512 = np.stack([
            cv2.resize(logits_stack[i], (OUT, OUT), interpolation=cv2.INTER_LINEAR) > 0.0
            for i in chosen
        ], axis=0)
        lab = enc.get("lab") if enc.get("lab") is not None else holes.lab_of(rgb_uint8)
        if len(picked_512) > 1 and resident is not None and hasattr(self, "image_pool"):
            # Independent masks, identical Lab samples and stable input order for ties.
            guide = holes.at_size(lab, OUT, OUT)
            chunks = np.array_split(picked_512, min(4, len(picked_512)))
            parts = self.image_pool.map(lambda batch: _smooth_and_tidy(batch, lab=guide), chunks)
            cleaned, areas = (np.concatenate(group, axis=0) for group in zip(*parts))
        else:
            cleaned, areas = _smooth_and_tidy(picked_512, lab=lab)
        if cleaned.shape[0] == 0:
            return np.zeros((OUT, OUT, 3), dtype=np.uint8), enc, evals
        cleaned = cleaned[np.argsort(areas)]
        return pack_bits_numpy(cleaned, OUT, OUT), enc, evals

    def point_parts_rgb(self, enc: dict, u: float, v: float, size: int = 1024,
                        feats_f32: dict[str, np.ndarray] | None = None, *, resident=None) -> np.ndarray:
        """Decode one precise single-point stack (detail, part, whole) at `size` x `size` in ~40 ms."""
        if self._dec_sess is None:
            self.ensure_loaded()
        if feats_f32 is None:
            feats_f32 = self._feats_f32(enc)
        masks_256, ious, obj_logit = self._decode_one(feats_f32, u, v, resident)
        if obj_logit <= 0.0:
            return np.zeros((size, size, 3), dtype=np.uint8)
        chosen = select_masks_numpy(masks_256 > 0.0, ious, iou_limit=0.90, max_masks=3, min_area=0.0002, max_area=0.98)
        if chosen.size == 0:
            return np.zeros((size, size, 3), dtype=np.uint8)
        up = np.stack([
            cv2.resize(masks_256[i], (size, size), interpolation=cv2.INTER_LINEAR) > 0.0
            for i in chosen
        ], axis=0)
        cleaned, areas = _smooth_and_tidy(up, lab=enc.get("lab"))
        if cleaned.shape[0] == 0:
            return np.zeros((size, size, 3), dtype=np.uint8)
        cleaned = cleaned[np.argsort(areas)]
        return pack_bits_numpy(cleaned, size, size)
