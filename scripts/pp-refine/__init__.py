"""CreativeField P&P Self-Refine Sampler for MiniMax H3 / pi-H3 (2026-12-06, /).

Implements Predict-and-Perturb (P&P) and uncertainty-aware selective self-refinement from Sangwon Jang, Taekyung Ki,
Jaehyeong Jo, Saining Xie, Jaehong Yoon, and Sung Ju Hwang ("Self-Refining Video Sampling", ICML 2026,
arXiv:2601.18577; reference code AGWMon/self-refine-video), adapted for 4-step CFG-free pi-H3 in ComfyUI.

Why as a sampler node for pi-H3:
  The 4-step pi-H3 workflow samples through pi-Flow Scheduler + BasicGuider + SamplerCustomAdvanced + Euler without CFG
  (sigmas on shift 12: ~[1.0, 0.9677, 0.9000, 0.6667, 0.0]; step 3 is decoded directly by DWD pixel head).
  Reinterpreting the flow-matching predictor as a denoising autoencoder at fixed noise level sigma:
    - Step 0 (sigma >= 0.999, pure noise) is always skipped because (1 - sigma) == 0 discards the prediction.
    - On each selected step i in [first_step, last_step], K = refine_steps inner P&P cycles run at fixed sigma:
        1. Perturb: x_cand = (1 - sigma) * denoised + sigma * eps_mix, where
           eps_mix = sqrt(1 - eta^2) * eps_curr + eta * eps_fresh.
           (eta = 1.0 matches the paper's full re-noising; eta = 0.0 disables perturbation.)
        2. Predict: denoised_cand = model(x_cand, sigma * s_in, **extra_args).
        3. Uncertainty gate (when tau > 0): compute channel-mean L1 change
           U = mean_C(|denoised_cand - denoised|). Only regions with U > tau take (x_cand, denoised_cand);
           confident regions (U <= tau) keep (x, denoised) so static background does not over-refine or flicker.
    - For packed MiniMax H3 [video, audio] latents, refine_audio=False (default) keeps the audio stream unperturbed
      during inner P&P passes while letting the final Predict synchronize audio with the refined video; when
      refine_audio=True, audio L1 uncertainty is divided by ModelSamplingAV.audio_scale before thresholding with tau.
    - After inner refinement, a standard Euler step advances to sigmas[i + 1]. With refine_steps = 0, the loop
      executes standard sample_euler equations identically (bit-identical in tests).

Only torch, math, and ComfyUI's own sampler modules; no files, network, or processes.
"""
import math

import torch

import comfy.samplers
import comfy.utils
from comfy.k_diffusion.sampling import to_d
from comfy.utils import model_trange as trange


def _unwrap_base_model(model):
    """Walk inner_model / model_patcher wrappers safely to reach BaseModel (holding latent_shapes & model_sampling)."""
    seen = set()
    cur = model
    for _ in range(8):
        if cur is None or id(cur) in seen:
            return None
        seen.add(id(cur))
        if hasattr(cur, "latent_shapes") or hasattr(cur, "model_sampling"):
            return cur
        patcher = getattr(cur, "model_patcher", None)
        if patcher is not None and getattr(patcher, "model", None) is not None and patcher.model is not cur:
            cur = patcher.model
            continue
        cur = getattr(cur, "inner_model", None)
    return None


def _make_generator(seed):
    if seed is None:
        return None
    return torch.Generator(device="cpu").manual_seed((int(seed) + 10007) & 0xFFFFFFFFFFFFFFFF)


def _sample_noise_like(x, generator):
    if generator is None:
        return torch.randn_like(x)
    return torch.randn(x.size(), dtype=torch.float32, generator=generator, device="cpu").to(
        device=x.device, dtype=x.dtype
    )


def _perturb_tensor(x_curr, denoised, sigma_val, eps, eta):
    """Interpolate predicted clean endpoint back to noise level sigma_val (variance-preserving mix by eta)."""
    if eta <= 1e-6:
        return x_curr
    denoised_f = denoised.float()
    eps_f = eps.float()
    if eta >= 1.0 - 1e-6:
        out = (1.0 - sigma_val) * denoised_f + sigma_val * eps_f
    else:
        eps_curr = (x_curr.float() - (1.0 - sigma_val) * denoised_f) / max(sigma_val, 1e-6)
        eps_mix = math.sqrt(max(0.0, 1.0 - eta * eta)) * eps_curr + eta * eps_f
        out = (1.0 - sigma_val) * denoised_f + sigma_val * eps_mix
    return out.to(x_curr.dtype)


def _stream_l1_mask(prev_tensor, new_tensor, threshold, scale=1.0):
    if threshold <= 0.0:
        return torch.ones_like(new_tensor)
    diff = (new_tensor.float() - prev_tensor.float()).abs().mean(dim=1, keepdim=True)
    if scale != 1.0:
        diff = diff / max(float(scale), 1e-6)
    return (diff > threshold).to(new_tensor.dtype).expand_as(new_tensor)


def _uncertainty_mask(denoised_prev, denoised_new, tau, latent_shapes=None, refine_audio=False, audio_scale=1.0):
    """Per-token/spatiotemporal mask (1 = refine, 0 = keep previous) from prediction discrepancy U > tau."""
    if latent_shapes is not None and len(latent_shapes) > 1:
        prev_streams = comfy.utils.unpack_latents(denoised_prev, latent_shapes)
        new_streams = comfy.utils.unpack_latents(denoised_new, latent_shapes)
        masks = [_stream_l1_mask(prev_streams[0], new_streams[0], tau, scale=1.0)]
        for prev_s, new_s in zip(prev_streams[1:], new_streams[1:]):
            if not refine_audio:
                masks.append(torch.zeros_like(new_s))
            else:
                masks.append(_stream_l1_mask(prev_s, new_s, tau, scale=audio_scale))
        packed, _ = comfy.utils.pack_latents(masks)
        return packed
    if tau <= 0.0:
        return None
    return ((denoised_new.float() - denoised_prev.float()).abs().mean(dim=1, keepdim=True) > tau).to(denoised_new.dtype)


def _video_only_mask(x, latent_shapes):
    """Packed mask = 1 on video stream (index 0) and 0 on audio/extra streams."""
    if latent_shapes is None or len(latent_shapes) <= 1:
        return None
    streams = comfy.utils.unpack_latents(x, latent_shapes)
    masks = [torch.ones_like(streams[0])] + [torch.zeros_like(s) for s in streams[1:]]
    packed, _ = comfy.utils.pack_latents(masks)
    return packed


@torch.no_grad()
def sample_pp_refine(
    model,
    x,
    sigmas,
    extra_args=None,
    callback=None,
    disable=None,
    refine_steps=1,
    tau=0.25,
    eta=1.0,
    first_step=1,
    last_step=2,
    refine_audio=False,
):
    """Euler flow-matching sampler with inner Predict-and-Perturb (P&P) self-refinement (arXiv:2601.18577)."""
    extra_args = {} if extra_args is None else extra_args
    s_in = x.new_ones([x.shape[0]])
    nfe = len(sigmas) - 1
    if nfe <= 0:
        return x

    end_step = nfe - 1 if last_step < 0 else min(int(last_step), nfe - 1)
    start_step = max(0, int(first_step))
    refine_k = max(0, int(refine_steps))

    base = _unwrap_base_model(model)
    latent_shapes = getattr(base, "latent_shapes", None)
    if base is not None and callable(getattr(base, "audio_scale", None)):
        audio_scale = float(base.audio_scale())
    else:
        audio_scale = float(getattr(getattr(base, "model_sampling", None), "audio_scale", 1.0))

    generator = _make_generator(extra_args.get("seed")) if refine_k > 0 else None
    stream_mask = (
        _video_only_mask(x, latent_shapes)
        if refine_k > 0 and not refine_audio and latent_shapes is not None and len(latent_shapes) > 1
        else None
    )

    for i in trange(nfe, disable=disable):
        sigma = sigmas[i]
        sigma_val = float(sigma)
        denoised = model(x, sigma * s_in, **extra_args)

        if refine_k > 0 and start_step <= i <= end_step and 0.0 < sigma_val < 0.999:
            active_mask = stream_mask
            for _ in range(refine_k):
                eps = _sample_noise_like(x, generator)
                x_cand = _perturb_tensor(x, denoised, sigma_val, eps, float(eta))
                if active_mask is not None:
                    x_cand = x_cand * active_mask + x * (1.0 - active_mask)
                denoised_cand = model(x_cand, sigma * s_in, **extra_args)
                u_mask = _uncertainty_mask(
                    denoised,
                    denoised_cand,
                    float(tau),
                    latent_shapes=latent_shapes,
                    refine_audio=refine_audio,
                    audio_scale=audio_scale,
                )
                if u_mask is None:
                    x = x_cand
                    denoised = denoised_cand
                else:
                    inv_mask = 1.0 - u_mask
                    x = x_cand * u_mask + x * inv_mask
                    denoised = denoised_cand * u_mask + denoised * inv_mask
                    active_mask = u_mask

        d = to_d(x, sigma, denoised)
        if callback is not None:
            callback({"x": x, "i": i, "sigma": sigma, "sigma_hat": sigma, "denoised": denoised})
        dt = sigmas[i + 1] - sigma
        x = x + d * dt
    return x


class CreativeFieldPPRefineSampler:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "refine_steps": (
                    "INT",
                    {
                        "default": 1,
                        "min": 0,
                        "max": 6,
                        "tooltip": "Inner Predict-and-Perturb cycles per refined step; 0 = plain Euler (off).",
                    },
                ),
                "tau": (
                    "FLOAT",
                    {
                        "default": 0.25,
                        "min": 0.0,
                        "max": 2.0,
                        "step": 0.01,
                        "tooltip": "Uncertainty L1 threshold for selective refinement; 0 = refine all regions.",
                    },
                ),
                "eta": (
                    "FLOAT",
                    {
                        "default": 1.0,
                        "min": 0.0,
                        "max": 1.0,
                        "step": 0.05,
                        "tooltip": "Fresh noise fraction in perturbation (1.0 = full P&P re-noise).",
                    },
                ),
                "first_step": (
                    "INT",
                    {
                        "default": 1,
                        "min": 0,
                        "max": 100,
                        "tooltip": "First outer step index to refine (step 0 at sigma=1.0 is always skipped).",
                    },
                ),
                "last_step": (
                    "INT",
                    {
                        "default": 2,
                        "min": -1,
                        "max": 100,
                        "tooltip": "Last outer step index to refine (-1 = final step; keep 2 so DWD step stays clean).",
                    },
                ),
                "refine_audio": (
                    "BOOLEAN",
                    {
                        "default": False,
                        "tooltip": "Also perturb audio during inner P&P cycles (off keeps audio cleaner).",
                    },
                ),
            }
        }

    RETURN_TYPES = ("SAMPLER",)
    FUNCTION = "get_sampler"
    CATEGORY = "CreativeField"
    DESCRIPTION = (
        "Predict-and-Perturb self-refine sampler (arXiv:2601.18577) for CFG-free 4-step pi-H3: "
        "iteratively refines high-uncertainty regions at fixed noise level before stepping."
    )

    def get_sampler(self, refine_steps, tau, eta, first_step, last_step, refine_audio):
        sampler = comfy.samplers.KSAMPLER(
            sample_pp_refine,
            extra_options={
                "refine_steps": refine_steps,
                "tau": tau,
                "eta": eta,
                "first_step": first_step,
                "last_step": last_step,
                "refine_audio": refine_audio,
            },
        )
        return (sampler,)


NODE_CLASS_MAPPINGS = {"CreativeFieldPPRefineSampler": CreativeFieldPPRefineSampler}
NODE_DISPLAY_NAME_MAPPINGS = {"CreativeFieldPPRefineSampler": "CreativeField P&P Self-Refine Sampler"}
