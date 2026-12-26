# Adapted from YeyingLab/LoopHR at 71b0b9992c3dc4abeb1ff97ee51a70b949cdd810 (MIT, see LICENSE).
"""Reference-image presets, overlapping windows and low-frequency guidance."""

from __future__ import annotations

import math
from bisect import bisect_right
from dataclasses import dataclass, fields
from typing import Mapping, Sequence

import torch
import torch.nn.functional as F


EPS = 1e-6
# Lowest weight a blending window keeps at its border (see `make_blend_window`).
WINDOW_FLOOR = 1e-2
# Highest meaningful normalized cutoff: the corner of the frequency square.
MAX_CUTOFF = math.sqrt(0.5)

# ---------------------------------------------------------------------------
# Stage configuration
# ---------------------------------------------------------------------------


@dataclass
class StageConfig:
    """One refinement stage.

    size            canvas produced by this stage: a side length, or (height, width)
                    for a rectangular canvas such as 1080x1920 or 1920x1080. The
                    windows stay square and native (512 x 512), so any aspect ratio
                    works as long as both sides are at least one window
    steps           Euler steps from `t_start` to 1
    t_start         where this stage takes over from the previous resolution
    cfg_scale       classifier-free guidance of the stage
    alpha0          strength of the low-frequency (structure) guidance at t_start;
                    it decays linearly to 0 at t = 1
    beta0           strength of the velocity-change alignment at t_start (0 disables it)
    cutoff          low-pass cutoff in cycles per canvas pixel (Nyquist = 0.5) at
                    t_start; it decays linearly to `cutoff_end` over the stage
    cutoff_end      cutoff at t = 1 (None keeps `cutoff` constant)
    tile_size       native window size (default: the model's training resolution)
    stride          window stride; the overlap is tile_size - stride
    min_loops / max_loops
                    adaptive depth: every window runs `min_loops` passes, the
                    windows that have not converged continue to `max_loops`
    q_min / q_max   fraction of windows allowed `max_loops` at t_start and at t = 1
    lam / alpha_max spatial modulation of alpha by the loop-convergence map:
                    alpha(p) = clip(alpha * (1 + lam * M(p)), 0, alpha_max)
    tile_batch_size windows per model call (memory knob)
    fit_mode        how the reference is placed on a canvas of another aspect ratio:
                    "fit"      the reference keeps its aspect ratio in the centre and
                               the rest of the canvas is outpainted
                    "stretch"  the reference is resampled onto the whole canvas
                    "crop"     the reference is enlarged to cover the canvas and its
                               overflowing margins are cut
    feather         width (px) of the soft edge of the "fit" mask
    flat_threshold  flat windows take the reference instead of the prediction.
                    Every window is refined with the same prompt, so in dark or
                    empty background the windows would paint faint miniature copies
                    of the subject. Where the window-scale |Laplacian| of the first
                    refinement stage's clean prediction is below this threshold
                    (luminance in [0, 1]) the prediction is replaced by the
                    reference at every timestep (`flat_keep_mask`). 0 disables it
    final_blend     return the clean prediction in the flat windows and x elsewhere,
                    where the remaining grain of x is texture (used by the last stage)
    """

    size: int | tuple[int, int]
    steps: int = 30
    t_start: float = 0.4
    cfg_scale: float = 5.5
    alpha0: float = 0.8
    beta0: float = 0.2
    cutoff: float = 0.2
    cutoff_end: float | None = None
    tile_size: int | None = None
    stride: int = 256
    min_loops: int = 2
    max_loops: int = 4
    q_min: float = 0.25
    q_max: float = 1.0
    lam: float = 1.0
    alpha_max: float = 1.0
    tile_batch_size: int = 2
    fit_mode: str = "fit"
    feather: float = 64.0
    flat_threshold: float = 0.0
    final_blend: bool = False

    @property
    def shape(self) -> tuple[int, int]:
        """The canvas as (height, width)."""
        return canvas_shape(self.size)


def canvas_shape(size: int | tuple[int, int] | Sequence[int]) -> tuple[int, int]:
    """Normalize a canvas size: an int is a square, a pair is (height, width)."""
    if isinstance(size, int):
        return (size, size)
    if len(size) == 2:
        return (int(size[0]), int(size[1]))
    raise ValueError(f"a canvas size is a side length or (height, width), got {size!r}")


# Keep a half-window overlap. At 25% the Hann weights are almost zero at the window
# borders and the fused canvas shows a grid.
#
# The cutoff is in cycles per canvas pixel, so each preset halves it with every
# doubling of the canvas, keeping the window-space wavelength it protects about
# constant. Within a stage it decays linearly (`cutoff` -> `cutoff_end`): the early
# steps are held to the reference structure, the late ones are free to add texture.
#
# The image-conditioned workflow computes the flat mask once from the source.
_PRESETS: dict[int, dict[str, object]] = {
    1024: dict(steps=30, t_start=0.4, cfg_scale=5.5, alpha0=0.8, beta0=0.2, cutoff=0.15, cutoff_end=0.05, stride=256),
    2048: dict(steps=15, t_start=0.7, cfg_scale=5.0, alpha0=0.4, beta0=0.15, cutoff=0.10, cutoff_end=0.03, stride=256,
               flat_threshold=0.006),
    4096: dict(steps=15, t_start=0.7, cfg_scale=5.0, alpha0=0.4, beta0=0.15, cutoff=0.075, cutoff_end=0.02, stride=256,
               flat_threshold=0.006, final_blend=True),
}


def _preset_for(shape: tuple[int, int]) -> dict[str, object]:
    """Settings for a canvas: the preset of the closest side length."""
    side = max(shape)
    if side in _PRESETS:
        return _PRESETS[side]
    if side <= 1024:
        return _PRESETS[1024]
    if side <= 2048:
        return _PRESETS[2048]
    return _PRESETS[4096]


def default_stages(
    sizes: Sequence[int | tuple[int, int]] = (1024, 2048, 4096), **overrides
) -> list[StageConfig]:
    """Stage settings for `sizes`, preset per resolution.

    A size is a side length or a (height, width) pair. An override is either one
    value for every stage or a sequence with one entry per stage (for example
    `default_stages((1024, 2048), alpha0=(0.8, 0.4))`); None keeps the preset.
    """
    shapes = [canvas_shape(size) for size in sizes]
    if not shapes:
        raise ValueError("at least one target size is required")
    names = {f.name for f in fields(StageConfig)}
    stages = []
    for i, size in enumerate(sizes):
        kwargs = dict(_preset_for(shapes[i]))
        for key, value in overrides.items():
            if key not in names:
                raise KeyError(f"unknown stage setting: {key}")
            if isinstance(value, Sequence) and not isinstance(value, str) and len(value) == len(sizes):
                value = value[i]  # one entry per stage
            if value is not None:
                kwargs[key] = value
        stages.append(StageConfig(size=size, **kwargs))
    return stages


def make_highres_timesteps(t_start: float, t_end: float = 1.0, steps: int = 30) -> list[float]:
    """The stage's time grid, `steps` + 1 values from t_start to t_end."""
    if not 0.0 <= t_start < t_end <= 1.0:
        raise ValueError(f"need 0 <= t_start < t_end <= 1, got {t_start} and {t_end}")
    return torch.linspace(t_start, t_end, steps + 1).tolist()


# ---------------------------------------------------------------------------
# Tiling
# ---------------------------------------------------------------------------


def _axis_starts(length: int, tile_size: int, stride: int) -> list[int]:
    """Window starts along one axis, covering [0, length) completely.

    The last start is appended (not clamped) so that the edge window always
    exists: clamping it onto the previous one can leave the tail uncovered.
    """
    last = length - tile_size
    starts = list(range(0, last + 1, stride))
    if starts[-1] != last:
        starts.append(last)
    return starts


def make_tile_coordinates(height: int, width: int, tile_size: int, stride: int) -> list[tuple[int, int]]:
    """(y, x) start coordinates of the windows covering a height x width canvas."""
    if not 0 < stride <= tile_size:
        raise ValueError(f"need 0 < stride <= tile_size, got stride={stride}, tile_size={tile_size}")
    if height < tile_size or width < tile_size:
        raise ValueError(f"canvas {height}x{width} is smaller than the {tile_size} window")
    rows = _axis_starts(height, tile_size, stride)
    cols = _axis_starts(width, tile_size, stride)
    return [(y, x) for y in rows for x in cols]


_WINDOW_CACHE: dict[tuple, torch.Tensor] = {}


def make_blend_window(tile_size: int, device=None, dtype=torch.float32) -> torch.Tensor:
    """Separable Hann blending window -> [1, 1, tile_size, tile_size].

    Sampled at half-sample offsets, so that unlike the usual indexing it does not
    vanish at the border, and floored at `WINDOW_FLOOR`: a canvas corner covered by
    a single window would otherwise carry a weight of ~1e-10.
    """
    key = (tile_size, str(device), dtype)
    if key not in _WINDOW_CACHE:
        n = torch.arange(tile_size, device=device, dtype=torch.float32)
        w = 0.5 * (1.0 - torch.cos(2 * math.pi * (n + 0.5) / tile_size))
        w = w.clamp_min(WINDOW_FLOOR)
        _WINDOW_CACHE[key] = (w[:, None] * w[None, :]).to(dtype)[None, None]
    return _WINDOW_CACHE[key]


def extract_tiles(x: torch.Tensor, coords: Sequence[tuple[int, int]], tile_size: int) -> torch.Tensor:
    """Windows of a canvas [B, C, H, W] -> [B * K, C, tile, tile] (image-major)."""
    per_coord = [x[:, :, y : y + tile_size, x0 : x0 + tile_size] for y, x0 in coords]
    return torch.stack(per_coord, dim=1).flatten(0, 1)


def accumulate_tiles(
    tiles: torch.Tensor,
    coords: Sequence[tuple[int, int]],
    window: torch.Tensor,
    acc: torch.Tensor | None,
    wsum: torch.Tensor | None,
    shape: tuple[int, int],
    batch: int,
) -> tuple[torch.Tensor, torch.Tensor]:
    """Add weighted window predictions into the canvas buffers (sum and weight sum)."""
    k = len(coords)
    tiles = tiles.reshape(batch, k, *tiles.shape[-3:])
    tile_size = window.shape[-1]
    if acc is None:
        acc = torch.zeros(batch, tiles.shape[2], *shape, dtype=tiles.dtype, device=tiles.device)
        wsum = torch.zeros(1, 1, *shape, dtype=tiles.dtype, device=tiles.device)
    for i, (y, x) in enumerate(coords):
        acc[:, :, y : y + tile_size, x : x + tile_size] += tiles[:, i] * window
        wsum[:, :, y : y + tile_size, x : x + tile_size] += window
    return acc, wsum


# ---------------------------------------------------------------------------
# Frequency and trajectory helpers
# ---------------------------------------------------------------------------



def lowpass_mask(height: int, width: int, cutoff: float, device, dtype) -> torch.Tensor:
    """Ideal circular low-pass mask over normalized frequencies [width//2 + 1] of an rfft2."""
    # Cutoffs vary at every step. Retaining these 4K masks grows VRAM across jobs.
    fy = torch.fft.fftfreq(height, device=device, dtype=torch.float32)[:, None]
    fx = torch.fft.rfftfreq(width, device=device, dtype=torch.float32)[None, :]
    return ((fy.pow(2) + fx.pow(2)) <= cutoff**2).to(dtype)


def lowpass_fft(x: torch.Tensor, cutoff: float) -> torch.Tensor:
    """Ideal low-pass filter with normalized cutoff (cycles per pixel, Nyquist = 0.5).

    The FFT treats the image as periodic, so filtering the raw canvas would make
    opposite edges ring against each other; the canvas is reflect-padded first and
    cropped afterwards.
    """
    if cutoff <= 0.0:
        return torch.zeros_like(x)
    if cutoff >= MAX_CUTOFF:
        return x
    height, width = x.shape[-2:]
    pad_h, pad_w = min(64, max(height // 4, 1)), min(64, max(width // 4, 1))
    padded = F.pad(x.float(), (pad_w, pad_w, pad_h, pad_h), mode="reflect")
    padded_height, padded_width = padded.shape[-2:]
    xf = torch.fft.rfft2(padded, dim=(-2, -1))
    xf = xf * lowpass_mask(padded_height, padded_width, cutoff, xf.device, xf.dtype)
    out = torch.fft.irfft2(xf, s=(padded_height, padded_width), dim=(-2, -1))
    return out[..., pad_h : pad_h + height, pad_w : pad_w + width].to(x.dtype)


def guidance_cutoff(cfg: StageConfig, progress: float) -> float:
    """Cutoff at `progress` in [0, 1] of the stage: linear from `cutoff` to `cutoff_end`."""
    if cfg.cutoff_end is None:
        return cfg.cutoff
    if not 0 <= cfg.cutoff_end <= cfg.cutoff:
        raise ValueError("require 0 <= cutoff_end <= cutoff")
    return cfg.cutoff_end + (cfg.cutoff - cfg.cutoff_end) * (1 - min(max(progress, 0), 1))


class ReferenceTrajectory:
    """A timestep-indexed sequence of tensors (clean predictions or loop maps).

    Values are kept off the GPU (they are only read back one timestep at a time)
    and interpolated linearly in time, so a stage can ask for the reference of its
    own timestep even though it samples a coarser time grid than the stage that
    produced the trajectory.
    """

    def __init__(self, timesteps: Sequence[float], values: Sequence[torch.Tensor]):
        if len(timesteps) != len(values):
            raise ValueError("timesteps and values must have the same length")
        if len(timesteps) == 0:
            raise ValueError("an empty trajectory cannot be interpolated")
        order = sorted(range(len(timesteps)), key=lambda i: float(timesteps[i]))
        self.timesteps = [float(timesteps[i]) for i in order]
        self.values = [values[i] for i in order]

    @classmethod
    def from_mapping(cls, mapping: Mapping[float, torch.Tensor]) -> "ReferenceTrajectory":
        items = sorted((float(t), v) for t, v in mapping.items())
        return cls([t for t, _ in items], [v for _, v in items])

    @staticmethod
    def wrap(obj: "ReferenceTrajectory | Mapping[float, torch.Tensor] | None"):
        """Accept a trajectory, a plain {t: tensor} mapping (as `diffusion` returns) or None."""
        if obj is None or isinstance(obj, ReferenceTrajectory):
            return obj
        return ReferenceTrajectory.from_mapping(obj)

    def __len__(self) -> int:
        return len(self.timesteps)

    def at(self, t: float, size: tuple[int, int] | int | None = None, device=None) -> torch.Tensor:
        """The trajectory value at time `t` (float32), resized to `size` and moved to `device`."""
        value = interpolate_reference_trajectory(self, t).to(device=device).float()
        if size is not None:
            shape = (size, size) if isinstance(size, int) else tuple(size)
            if tuple(value.shape[-2:]) != shape:
                value = F.interpolate(value, size=shape, mode="bicubic", align_corners=False)
        return value


def interpolate_reference_trajectory(
    trajectory: "ReferenceTrajectory | Mapping[float, torch.Tensor]", t: float
) -> torch.Tensor:
    """Linear interpolation of the trajectory at time `t` (clamped outside its range)."""
    traj = ReferenceTrajectory.wrap(trajectory)
    t = float(t)
    if len(traj) == 1 or t <= traj.timesteps[0]:
        return traj.values[0]
    if t >= traj.timesteps[-1]:
        return traj.values[-1]
    i = bisect_right(traj.timesteps, t)
    t0, t1 = traj.timesteps[i - 1], traj.timesteps[i]
    w = (t - t0) / (t1 - t0)
    return traj.values[i - 1] * (1.0 - w) + traj.values[i] * w


def feather_mask(mask: torch.Tensor, radius: float) -> torch.Tensor:
    """Soften the edge of a binary mask (two box passes, roughly Gaussian)."""
    radius = int(radius)
    if radius <= 1:
        return mask
    size = max(3, radius // 2 * 2 + 1)
    vertical = torch.ones(1, 1, size, 1, device=mask.device, dtype=mask.dtype) / size
    horizontal = torch.ones(1, 1, 1, size, device=mask.device, dtype=mask.dtype) / size
    out = F.conv2d(mask, vertical, padding=(size // 2, 0))
    return F.conv2d(out, horizontal, padding=(0, size // 2))


def place_reference(
    value: torch.Tensor, shape: tuple[int, int], mode: str = "fit", feather: float = 64.0
) -> tuple[torch.Tensor, torch.Tensor]:
    """Put a reference prediction on a canvas, possibly of a different aspect ratio.

    Returns (canvas, valid), where `valid` is 1 where the canvas really holds the
    reference and 0 where it was filled in; the guidance is multiplied by it.
    """
    if mode not in ("fit", "stretch", "crop"):
        raise ValueError(f"unknown fit_mode: {mode!r} (use fit, stretch or crop)")
    height, width = shape
    source_h, source_w = value.shape[-2:]
    if mode == "stretch":
        canvas = F.interpolate(value, size=(height, width), mode="bicubic", align_corners=False)
        return canvas, torch.ones(1, 1, height, width, device=value.device, dtype=value.dtype)
    scale = min(height / source_h, width / source_w) if mode == "fit" else max(height / source_h, width / source_w)
    scaled_h, scaled_w = max(int(round(source_h * scale)), 1), max(int(round(source_w * scale)), 1)
    scaled = F.interpolate(value, size=(scaled_h, scaled_w), mode="bicubic", align_corners=False)
    top = max((scaled_h - height) // 2, 0)
    left = max((scaled_w - width) // 2, 0)
    if mode == "crop":  # the scaled reference covers the canvas: keep the centre
        canvas = scaled[..., top : top + height, left : left + width]
        return canvas, torch.ones(1, 1, height, width, device=value.device, dtype=value.dtype)
    # "fit": the scaled reference leaves margins, extend the border into them
    pad = (max((width - scaled_w) // 2, 0), width - scaled_w - max((width - scaled_w) // 2, 0),
           max((height - scaled_h) // 2, 0), height - scaled_h - max((height - scaled_h) // 2, 0))
    canvas = F.pad(scaled, pad, mode="replicate")
    valid = torch.zeros(1, 1, height, width, device=value.device, dtype=value.dtype)
    valid[..., pad[2] : pad[2] + scaled_h, pad[0] : pad[0] + scaled_w] = 1.0
    return canvas, feather_mask(valid, feather)


def build_alpha_map(
    base_alpha: float,
    loop_map: torch.Tensor | None = None,
    size: tuple[int, int] | int | None = None,
    lam: float = 1.0,
    alpha_max: float = 1.0,
) -> torch.Tensor | float:
    """Spatially varying structure-guidance strength.

    Without a loop map this is the scalar alpha; with one, the regions where the
    extra loops still changed the hidden state are held closer to the reference,
    while converged (smooth) regions keep more high-resolution freedom.
    """
    if loop_map is None:
        return float(base_alpha)
    value = loop_map.float()
    if size is not None:
        shape = (size, size) if isinstance(size, int) else tuple(size)
        if tuple(value.shape[-2:]) != shape:
            value = F.interpolate(value, size=shape, mode="bilinear", align_corners=False)
    return (float(base_alpha) * (1.0 + float(lam) * value)).clamp(0.0, float(alpha_max))


def flat_keep_mask(image: torch.Tensor, threshold: float) -> torch.Tensor:
    """Keep weight in [0, 1] of shape [1, 1, H, W] for `StageConfig.flat_threshold`.

    `image` is [B, 3, H, W] in [-1, 1] (only the first sample is used). The
    |Laplacian| of its luminance is averaged over 65 px and mapped to 0 below
    `threshold` and to 1 above twice the threshold, then smoothed so the switch
    between refined and reference content is soft.
    """
    rgb = (image[:1].float() + 1.0) / 2.0
    g = (rgb * torch.tensor([0.299, 0.587, 0.114], device=rgb.device)[None, :, None, None]).sum(1, keepdim=True)
    lap = (4 * g - g.roll(1, 2) - g.roll(-1, 2) - g.roll(1, 3) - g.roll(-1, 3)).abs()
    h = F.avg_pool2d(lap, 65, 1, 32, count_include_pad=False)
    w = ((h - threshold) / threshold).clamp(0, 1)
    for _ in range(3):
        w = F.avg_pool2d(w, 17, 1, 8, count_include_pad=False)
    return w
