# Adapted from YeyingLab/LoopHR at 71b0b9992c3dc4abeb1ff97ee51a70b949cdd810 (MIT, see LICENSE).
"""Image-conditioned LoopHR with optional exact flat-window culling and job callbacks."""

from __future__ import annotations

import math
import time
from typing import Iterator, Mapping, NamedTuple, Sequence

import torch
import torch.nn.functional as F

from .model import LoopState, loop_convergence_score
from .guidance import (
    EPS, ReferenceTrajectory, StageConfig, accumulate_tiles, build_alpha_map, canvas_shape,
    default_stages, extract_tiles, flat_keep_mask, guidance_cutoff, lowpass_fft,
    make_blend_window, make_highres_timesteps, make_tile_coordinates, place_reference,
)


def active_windows(coords, keep, tile_size):
    """Discard a window only if *every* pixel it can vote for takes the reference.

    Decide once per stage. Even one non-zero feather sample retains all of its
    overlapping contributors. A smooth sky behind hair must keep its boundary.
    """
    if keep is None:
        return coords
    used = torch.stack([keep[..., y:y+tile_size, x:x+tile_size].amax() for y, x in coords])
    return [xy for xy, needed in zip(coords, used.ne(0).tolist()) if needed]


def _chunks(items: Sequence, size: int) -> Iterator[Sequence]:
    for i in range(0, len(items), size):
        yield items[i : i + size]


def _run_min_loops(
    model,
    tiles: torch.Tensor,
    text: torch.Tensor,
    text_mask: torch.Tensor,
    batch: int,
    min_loops: int,
    model_dtype: torch.dtype,
    use_amp: bool,
) -> tuple[torch.Tensor, LoopState, LoopState]:
    """Run the first `min_loops` passes of every window in one model call.

    tiles   [B*K, C, tile, tile] windows of one canvas, in the model dtype
    returns (x0 prediction [2*B*K, C, tile, tile] before CFG, the loop state after
    `min_loops - 1` passes, the state after `min_loops`)

    Classifier-free guidance is a batch dimension rather than a second call: the
    unconditional copies (all-zero text mask) come first, the conditional ones
    second. The prediction is kept before the CFG mix so that it stays aligned
    with the loop state, which also holds both branches.
    """
    k = tiles.shape[0] // batch
    text_rep = text.repeat_interleave(k, dim=0)
    mask_rep = text_mask.repeat_interleave(k, dim=0)
    x_in = torch.cat([tiles, tiles], dim=0)
    text_in = torch.cat([text_rep, text_rep], dim=0)
    mask_in = torch.cat([torch.zeros_like(mask_rep), mask_rep], dim=0)

    with torch.autocast("cuda", dtype=model_dtype, enabled=use_amp):
        state = model.encode_pre(x_in, text_in, mask_in)
        for r in range(1, min_loops):
            state = model.run_loop(state, r)
        previous = state  # the state before the last of the shared passes
        state = model.run_loop(state, min_loops)
        pred = model.decode(state)
    return pred, previous, state


def _resume_hard_windows(
    model,
    state: LoopState,
    pred: torch.Tensor,
    counts: torch.Tensor,
    sample: int,
    local: torch.Tensor,
    start: int,
    k: int,
    min_loops: int,
    max_loops: int,
    model_dtype: torch.dtype,
    use_amp: bool,
) -> None:
    """Continue one sample's selected windows to `max_loops` from their current state.

    `state` and `pred` hold the CFG branches of one chunk ([2*batch*k],
    unconditional first); `local` are chunk-local window indices of `sample` and
    `start` is the canvas-wide index of the chunk's first window. `pred` and
    `counts` ([batch, k_total]) are updated in place.
    """
    flat = torch.cat([local + sample * k, local + sample * k + (state.img.shape[0] // 2)])
    with torch.autocast("cuda", dtype=model_dtype, enabled=use_amp):
        hard_state = LoopState(state.img[flat], state.txt[flat])
        for r in range(min_loops + 1, max_loops + 1):
            hard_state = model.run_loop(hard_state, r)
        pred.index_copy_(0, flat, model.decode(hard_state))
    counts[sample, start + local] = float(max_loops)


@torch.no_grad()
def tiled_loop_predict(
    model,
    x: torch.Tensor,
    text: torch.Tensor,
    text_mask: torch.Tensor,
    tile_size: int,
    stride: int,
    cfg_scale: float = 6.0,
    min_loops: int = 2,
    max_loops: int = 4,
    q_fraction: float = 1.0,
    tile_batch_size: int = 2,
    coords=None,
    check=lambda: None,
) -> tuple[torch.Tensor, dict]:
    """Predict the clean canvas with overlapping native-resolution windows.

    Returns (prediction [B, C, H, W], stats). The windows only vote on the clean
    image; the Euler step is taken once on the fused canvas.

    Adaptive depth: every window runs `min_loops` passes, then the `q_fraction` of
    all windows of the canvas whose loop state still changed most continue to
    `max_loops` from the state they are already in; the rest are decoded right
    away. A model without shared loop weights runs every window at full depth.
    """
    if x.shape[0] != text.shape[0] or x.shape[0] != text_mask.shape[0]:
        raise ValueError("x, text and text_mask must have the same batch size")
    batch, _, height, width = x.shape
    if coords is None:
        coords = make_tile_coordinates(height, width, tile_size, stride)
    if not coords:
        return torch.zeros_like(x), {"tiles": 0, "mean_loops": 0, "hard_tiles": 0}
    x = x.float()
    window = make_blend_window(tile_size, device=x.device, dtype=torch.float32)

    adaptive = model.share_loop_weights and max_loops > min_loops
    if not adaptive:
        min_loops = max_loops = model.num_loops

    param_dtype = next(model.parameters()).dtype
    model_dtype = param_dtype if param_dtype in (torch.float16, torch.bfloat16) else torch.float32
    use_amp = x.is_cuda and model_dtype != torch.float32

    k_total = len(coords)
    acc: torch.Tensor | None = None
    wsum: torch.Tensor | None = None
    per_chunk: list[tuple[list[tuple[int, int]], torch.Tensor, LoopState]] = []
    scores: list[torch.Tensor] = []
    for chunk in _chunks(coords, max(1, int(tile_batch_size))):
        check()
        tiles = extract_tiles(x, chunk, tile_size).to(model_dtype)
        pred, previous, state = _run_min_loops(model, tiles, text, text_mask, batch, min_loops, model_dtype, use_amp)
        per_chunk.append((list(chunk), pred, state))
        if adaptive and q_fraction > 0.0:
            # difficulty of every window: how much the last pass still moved its loop
            # state, on the conditional half (the one that carries the prompt)
            score = loop_convergence_score(previous, state)
            n = batch * len(chunk)
            scores.append(score[len(score) - n :].reshape(batch, len(chunk)))

    counts = torch.full((batch, k_total), float(min_loops), device=x.device)
    if scores:
        # One top-q over every window of the canvas.
        score = torch.cat(scores, dim=1)  # [batch, k_total]
        n_hard = min(int(math.ceil(float(q_fraction) * k_total)), k_total)
        if n_hard > 0:
            _, top = score.topk(n_hard, dim=1)
            start = 0
            for chunk, pred, state in per_chunk:
                check()
                end = start + len(chunk)
                for b in range(batch):  # samples may select different windows of a chunk
                    sel = top[b][(top[b] >= start) & (top[b] < end)] - start
                    if sel.numel() > 0:
                        _resume_hard_windows(
                            model, state, pred, counts, b, sel,
                            start, len(chunk), min_loops, max_loops, model_dtype, use_amp,
                        )
                start = end

    for chunk, pred, _ in per_chunk:
        # classifier-free guidance, now that every exit has been collected
        guided = pred.reshape(2, batch * len(chunk), *pred.shape[-3:])
        guided = guided[0] + (guided[1] - guided[0]) * cfg_scale
        acc, wsum = accumulate_tiles(guided.float(), chunk, window, acc, wsum, (height, width), batch)

    merged = acc / wsum.clamp_min(EPS)
    stats = {
        "tiles": k_total,
        "mean_loops": float(counts.mean()) if counts.numel() else float(min_loops),
        "hard_tiles": int((counts > min_loops).sum()) if counts.numel() else 0,
    }
    return merged, stats


# ---------------------------------------------------------------------------
# Stages
# ---------------------------------------------------------------------------


@torch.no_grad()
def highres_refine_stage(
    model,
    text: torch.Tensor,
    text_mask: torch.Tensor,
    reference: "ReferenceTrajectory | Mapping[float, torch.Tensor]",
    loop_maps: "ReferenceTrajectory | Mapping[float, torch.Tensor] | None",
    cfg: StageConfig,
    noise_scale: float = 2.0,
    offload_dtype: torch.dtype = torch.float16,
    keep: torch.Tensor | None = None,
    *,
    generator=None,
    skip_flat=False,
    check=lambda: None,
    advance=lambda: None,
    last=False,
) -> tuple[torch.Tensor, ReferenceTrajectory, dict]:
    """One resolution step: t_start -> 1 on a canvas of `cfg.size`.

    Returns (image, trajectory, info); the trajectory is the stage's own
    per-timestep clean prediction, which the next stage uses as its reference.

    `keep` is the mask of `flat_keep_mask` (any resolution, resized to the canvas).
    With `cfg.flat_threshold > 0` and no mask given, it is computed from the last
    value of `reference`.
    """
    tile_size = cfg.tile_size or model.image_size
    if tile_size != model.image_size:
        raise ValueError(f"the windows must have the model's native resolution {model.image_size}, got {tile_size}")
    shape = canvas_shape(cfg.size)
    if min(shape) < tile_size:
        raise ValueError(f"both sides of the canvas must be at least the window size {tile_size}, got {shape}")
    reference = ReferenceTrajectory.wrap(reference)
    loop_maps = ReferenceTrajectory.wrap(loop_maps)
    device = text.device
    ts = make_highres_timesteps(cfg.t_start, 1.0, cfg.steps)

    # Initialization: keep the composition of the reference, leave the details to
    # fresh noise. `valid` marks the part of the canvas that holds the reference:
    # outside it the stage outpaints, and the guidance there is faded out.
    ref_start, valid = place_reference(reference.at(ts[0], device=device), shape, cfg.fit_mode, cfg.feather)
    noise = torch.randn(ref_start.shape, device=device, dtype=ref_start.dtype, generator=generator) * noise_scale
    t_s = float(ts[0])
    x = t_s * ref_start + (1.0 - t_s) * noise

    prev_v = prev_v_ref = None
    trajectory: dict[float, torch.Tensor] = {}
    info: dict[str, list] = {"tiles": [], "mean_loops": [], "hard_tiles": [], "alpha": [], "cutoff": []}
    info["fit_mode"] = cfg.fit_mode
    info["reference_area"] = float(valid.mean())
    span = max(1.0 - float(cfg.t_start), EPS)
    if keep is None and cfg.flat_threshold > 0.0:
        keep = flat_keep_mask(reference.at(max(reference.timesteps), device=device), cfg.flat_threshold)
    if keep is not None:
        keep = F.interpolate(keep.to(device, torch.float32), size=shape, mode="bilinear", align_corners=False)
        info["zero_frac"] = float((keep < 1e-3).float().mean())
    coords = make_tile_coordinates(*shape, tile_size, cfg.stride)
    info["total_tiles"] = len(coords)
    if skip_flat:
        coords = active_windows(coords, keep, tile_size)
    info["skipped"] = info["total_tiles"] - len(coords)
    for i in range(cfg.steps):
        check()
        t0, t1 = float(ts[i]), float(ts[i + 1])
        q = cfg.q_min + (cfg.q_max - cfg.q_min) * (t0 - cfg.t_start) / span
        q = min(max(float(q), 0.0), 1.0)
        pred_ref, _ = place_reference(reference.at(t0, device=device), shape, cfg.fit_mode, cfg.feather)
        pred_raw, stats = tiled_loop_predict(
            model,
            x,
            text,
            text_mask,
            tile_size=tile_size,
            stride=cfg.stride,
            cfg_scale=cfg.cfg_scale,
            min_loops=cfg.min_loops,
            max_loops=cfg.max_loops,
            q_fraction=q,
            tile_batch_size=cfg.tile_batch_size,
            coords=coords,
            check=check,
        )
        if keep is not None:
            # flat windows: the reference instead of new content
            pred_raw = keep * pred_raw + (1.0 - keep) * pred_ref.to(pred_raw.dtype)
        # Structure guidance fades out as the image forms, and is switched off
        # where the canvas has no reference to follow. It replaces the low band
        # of the prediction by the low band of the reference.
        base_alpha = cfg.alpha0 * (1.0 - t0) / span
        loop_map = loop_maps.at(t0, size=shape, device=device) if loop_maps is not None else None
        alpha_map = build_alpha_map(base_alpha, loop_map, size=shape, lam=cfg.lam, alpha_max=cfg.alpha_max)
        alpha_map = alpha_map * valid
        cutoff_t = guidance_cutoff(cfg, (t0 - cfg.t_start) / span)
        if cfg.alpha0 > 0.0 and cutoff_t > 0.0:
            pred = pred_raw + alpha_map * (lowpass_fft(pred_ref, cutoff_t) - lowpass_fft(pred_raw, cutoff_t))
        else:
            pred = pred_raw

        denom = max(1.0 - t0, 0.05)
        v = (pred - x) / denom
        # Velocity alignment: match the change of v to the change of the reference
        # velocity, only where the canvas holds the reference.
        v_ref = (pred_ref - x) / denom
        beta = cfg.beta0 * (1.0 - t0) / span
        v_aligned = v
        if beta > 0.0 and prev_v is not None:
            v_aligned = v + beta * ((v_ref - prev_v_ref) - (v - prev_v))
        prev_v, prev_v_ref = v_aligned, v_ref
        v = v + (v_aligned - v) * valid
        x = x + (t1 - t0) * v
        # Only the next stage consumes the clean predictions. Avoid a full 4K host copy per final step.
        if not last:
            trajectory[t0] = pred.detach().to("cpu", offload_dtype)
        advance()
        info["tiles"].append(stats["tiles"])
        info["mean_loops"].append(stats["mean_loops"])
        info["hard_tiles"].append(stats["hard_tiles"])
        info["alpha"].append(float(base_alpha))
        info["cutoff"].append(float(cutoff_t))

    if cfg.final_blend and keep is not None:
        image = (keep.to(x) * x + (1.0 - keep.to(x)) * pred).clamp(-1, 1)
    else:
        image = x.clamp(-1, 1)
    return image, (reference if last else ReferenceTrajectory.from_mapping(trajectory)), info


class LoopHRResult(NamedTuple):
    """Final image, intermediate images, final input trajectory and sampling statistics."""

    image: torch.Tensor  # [B, C, H, W] in [-1, 1]
    stages: list[torch.Tensor]  # native-resolution image, then one per stage
    trajectory: ReferenceTrajectory
    loop_maps: "ReferenceTrajectory | None"
    info: dict


@torch.no_grad()
def loophr_from_image(
    model,
    text: torch.Tensor,
    text_mask: torch.Tensor,
    image: torch.Tensor,
    stages: Sequence[StageConfig] | None = None,
    target_sizes: Sequence[int | tuple[int, int]] = (2048, 4096),
    noise_scale: float = 2.0,
    offload_dtype: torch.dtype = torch.float16,
    *,
    generator=None,
    skip_flat=False,
    check=lambda: None,
    advance=lambda: None,
) -> LoopHRResult:
    """Refine an image of another base model (FLUX, SDXL, ...) to each target size.

    `image` [B, 3, H, W] in [-1, 1], typically 1024 x 1024, replaces the native
    Looped-DiT sample: it is the reference at every timestep (a constant
    trajectory), the flat mask is computed from it and shared by all stages, and
    no loop-convergence map is used. The default stages are the presets with
    `t_start = 0.8`, so the canvas starts closer to the given image.
    """
    was_training = model.training
    model.eval()
    stages = list(stages) if stages is not None else default_stages(target_sizes, t_start=0.8)
    if not stages:
        raise ValueError("no refinement stages: nothing to do")
    if image.shape[0] != 1:
        raise ValueError("Use one source picture per run.")
    source = image.detach().float().cpu()
    threshold = next((s.flat_threshold for s in stages if s.flat_threshold > 0.0), 0.0)
    keep = flat_keep_mask(source.to(text.device), threshold) if threshold > 0.0 else None
    value = source.to(offload_dtype)
    reference = ReferenceTrajectory([0.0, 1.0], [value, value])
    outputs = [image]
    info: dict[str, object] = {"reference_size": tuple(image.shape[-2:]), "stages": []}
    for stage in stages:
        start = time.time()
        image, reference, stage_info = highres_refine_stage(
            model,
            text,
            text_mask,
            reference,
            None,
            stage,
            noise_scale=noise_scale,
            offload_dtype=offload_dtype,
            keep=keep if stage.flat_threshold > 0.0 else None,
            generator=generator, skip_flat=skip_flat, check=check, advance=advance,
            last=stage is stages[-1],
        )
        outputs.append(image)
        info["stages"].append(
            {"size": stage.size, "shape": stage.shape, "seconds": round(time.time() - start, 1), **stage_info}
        )
        if stage is not stages[-1] and stage.cutoff > 0.0:
            reference = _detail_carrying_reference(reference, image, stage.cutoff)
    model.train(was_training)
    return LoopHRResult(image, outputs, reference, None, info)


def _detail_carrying_reference(reference: ReferenceTrajectory, image: torch.Tensor, cutoff: float) -> ReferenceTrajectory:
    """A reference trajectory whose bands above `cutoff` come from the image just made.

    Every timestep becomes `lowpass(reference_t) + (image - lowpass(image))`: the
    low band (composition) still follows the timestep-aligned trajectory, while
    the higher bands are the detail of the image this stage produced.
    """
    values = []
    # The trajectory lives on the CPU (offloaded): build the canvas-side term there.
    canvas = image.detach().float().cpu()
    canvas_high = canvas - lowpass_fft(canvas, cutoff)
    for value in reference.values:
        value = value.float()
        low = lowpass_fft(value, cutoff)
        carry = canvas_high
        if carry.shape[-2:] != low.shape[-2:]:
            carry = F.interpolate(carry, size=low.shape[-2:], mode="bicubic", align_corners=False)
        values.append((low + carry).to(reference.values[0].dtype))
    return ReferenceTrajectory(list(reference.timesteps), values)
