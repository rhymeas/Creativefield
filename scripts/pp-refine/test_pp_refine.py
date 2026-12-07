"""Tiny random-H3 self-test for CreativeField P&P Self-Refine Sampler ( Task 1).

  <H3 worker venv python> scripts/pp-refine/test_pp_refine.py <ComfyUI-H3 src folder>

Checks on a tiny random MiniMaxH3Model (2 blocks, 256 wide, ModelSamplingAV shift 12 / audio 3, 4-step pi-Flow sigmas):
  1. refine_steps=0 is bit-identical to sample_euler on packed [video, audio] with exactly 4 model calls.
  2. first_step=0, last_step=0 skips sigma_0=1.0 cleanly (4 calls, bit-identical to sample_euler).
  3. Exact call counts: (refine_steps=1, 1..2)=6, (1, 1..-1)=7, (2, 1..2)=8.
  4. refine_steps=1 with tau=0.0, tau=0.25, and eta=0.5 modifies video meaningfully and stays finite.
  5. High tau=1e6 freezes all regions -> bit-identical to sample_euler (proves uncertainty mask math).
  6. refine_audio=False never perturbs the audio slice during inner P&P calls; refine_audio=True stays finite.
  7. Same seed gives bit-identical output across repeated runs.
  8. Unpacked 5D video tensor (latent_shapes=None) works cleanly and refine_steps=0 equals sample_euler.
  9. CreativeFieldPPRefineSampler().get_sampler(...) returns a valid comfy.samplers.KSAMPLER.
"""
import importlib.util
import os
import sys

src = os.path.abspath(sys.argv[1])
sys.path.insert(0, src)
sys.argv = [sys.argv[0]]
os.chdir(src)

import torch  # noqa: E402
import comfy.k_diffusion.sampling as k_sampling  # noqa: E402
import comfy.ldm.minimax.model as h3  # noqa: E402
import comfy.model_sampling  # noqa: E402
import comfy.ops  # noqa: E402
import comfy.samplers  # noqa: E402
import comfy.utils  # noqa: E402

spec = importlib.util.spec_from_file_location(
    "pp_refine", os.path.join(os.path.dirname(os.path.abspath(__file__)), "__init__.py")
)
pp_refine = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pp_refine)

torch.manual_seed(0)
dev = torch.device("cuda" if torch.cuda.is_available() else "cpu")
dt = torch.bfloat16 if dev.type == "cuda" else torch.float32

dm = h3.MiniMaxH3Model(
    hidden_size=256,
    num_layers=2,
    token_refiner_num_layers=1,
    num_attention_heads=2,
    attention_head_dim=128,
    ffn_hidden_size=512,
    text_dim=96,
    time_embed_hidden_size=256,
    time_embed_dim=128,
    dtype=dt,
    device=dev,
    operations=comfy.ops.disable_weight_init,
)
with torch.no_grad():
    for name, prm in dm.named_parameters():
        prm.copy_(torch.randn_like(prm, dtype=torch.float32).mul_(0.05 if "weight" in name else 0.01).to(prm.dtype))
        if "norm" in name:
            prm.fill_(1.0)
    dm.rope.inv_freq.copy_(1.0 / (10000 ** (torch.arange(16, dtype=torch.float32) / 16)))
dm.requires_grad_(False)

class AVConstSampling(comfy.model_sampling.ModelSamplingAV, comfy.model_sampling.CONST):
    pass


model_sampling = AVConstSampling()
model_sampling.set_parameters(shift=12.0, audio_shift=3.0, timesteps=1000)

# Exact 4-step pi-Flow shifted schedule: steps=4, min_raw_t=0, max_raw_t=1, final_step_size_scale=0.5
raw_t = torch.linspace(1.0, 0.5 / 3.5, 4)
sigmas = torch.cat(
    [torch.tensor([model_sampling.percent_to_sigma(1.0 - t) for t in raw_t.tolist()], dtype=torch.float32),
     torch.zeros(1, dtype=torch.float32)]
).to(dev)

torch.manual_seed(42)
video = torch.randn(1, 24, 2, 8, 8, device=dev, dtype=torch.float32)
audio = torch.randn(1, 32, 2, 4, device=dev, dtype=torch.float32)
pos = torch.randn(1, 7, 96, device=dev, dtype=dt)
with torch.inference_mode():
    ctx = dm.preprocess_text_embeds(pos)

packed_x, latent_shapes = comfy.utils.pack_latents([video, audio])


class TinyAVInnerModel:
    """Mimics BaseModel wrapper interface (latent_shapes, model_sampling, audio_scale, calculate_denoised)."""

    def __init__(self, shapes):
        self.latent_shapes = shapes
        self.model_sampling = model_sampling
        self.calls = 0
        self.recorded_x = []

    def audio_scale(self):
        return getattr(self.model_sampling, "audio_scale", 1.0) if self.latent_shapes and len(self.latent_shapes) > 1 else 1.0

    def __call__(self, x, sigma_vec, **extra_args):
        self.calls += 1
        self.recorded_x.append(x.detach().clone())
        with torch.inference_mode():
            if self.latent_shapes and len(self.latent_shapes) > 1:
                v_in, a_in = comfy.utils.unpack_latents(x, self.latent_shapes)
                a_in = a_in / self.audio_scale()
                v_out, a_out = dm._forward(
                    [v_in, a_in],
                    sigma_vec,
                    ctx,
                    transformer_options={"sigmas": sigma_vec / 1000.0},
                    minimax_payload={},
                )
                model_out, _ = comfy.utils.pack_latents([v_out, a_out * self.audio_scale()])
            else:
                v_out, _ = dm._forward(
                    [x, torch.zeros(1, 32, 2, 4, device=dev, dtype=x.dtype)],
                    sigma_vec,
                    ctx,
                    transformer_options={"sigmas": sigma_vec / 1000.0},
                    minimax_payload={},
                )
                model_out = v_out
            return self.model_sampling.calculate_denoised(sigma_vec, model_out.float(), x.float()).to(x.dtype)


def run_euler(x_in, shapes):
    m = TinyAVInnerModel(shapes)
    out = k_sampling.sample_euler(m, x_in.clone(), sigmas, extra_args={"seed": 123})
    return out, m


def run_pp(x_in, shapes, **kw):
    m = TinyAVInnerModel(shapes)
    seed = kw.pop("seed", 123)
    out = pp_refine.sample_pp_refine(m, x_in.clone(), sigmas, extra_args={"seed": seed}, **kw)
    return out, m


base_out, base_m = run_euler(packed_x, latent_shapes)
off_out, off_m = run_pp(packed_x, latent_shapes, refine_steps=0, tau=0.25, eta=1.0, first_step=1, last_step=2)
skip0_out, skip0_m = run_pp(packed_x, latent_shapes, refine_steps=2, tau=0.25, eta=1.0, first_step=0, last_step=0)
pp_zero_tau, m_zero_tau = run_pp(packed_x, latent_shapes, refine_steps=1, tau=0.0, eta=1.0, first_step=1, last_step=2)
pp_tau, m_tau = run_pp(packed_x, latent_shapes, refine_steps=1, tau=0.25, eta=1.0, first_step=1, last_step=2)
pp_tau_repeat, _ = run_pp(packed_x, latent_shapes, refine_steps=1, tau=0.25, eta=1.0, first_step=1, last_step=2)
pp_eta, m_eta = run_pp(packed_x, latent_shapes, refine_steps=1, tau=0.25, eta=0.5, first_step=1, last_step=2)
_, m_all_steps = run_pp(packed_x, latent_shapes, refine_steps=1, tau=0.25, eta=1.0, first_step=1, last_step=-1)
_, m_two_k = run_pp(packed_x, latent_shapes, refine_steps=2, tau=0.25, eta=1.0, first_step=1, last_step=2)
high_tau_out, m_high_tau = run_pp(packed_x, latent_shapes, refine_steps=1, tau=1e6, eta=1.0, first_step=1, last_step=2)
pp_audio_out, m_audio = run_pp(packed_x, latent_shapes, refine_steps=1, tau=0.0, eta=1.0, first_step=1, last_step=2, refine_audio=True)

# Check that refine_audio=False never perturbs audio between baseline predict (call k) and inner predict (call k+1) on step 1
_, a_step1_base = comfy.utils.unpack_latents(m_zero_tau.recorded_x[1], latent_shapes)
_, a_step1_inner = comfy.utils.unpack_latents(m_zero_tau.recorded_x[2], latent_shapes)
_, a_step1_audio_on = comfy.utils.unpack_latents(m_audio.recorded_x[2], latent_shapes)

# Unpacked 5D check
euler_5d, _ = run_euler(video, None)
off_5d, _ = run_pp(video, None, refine_steps=0, tau=0.25, eta=1.0, first_step=1, last_step=2)
pp_5d, _ = run_pp(video, None, refine_steps=1, tau=0.25, eta=1.0, first_step=1, last_step=2)

# Node instantiation check
node_out = pp_refine.CreativeFieldPPRefineSampler().get_sampler(1, 0.25, 1.0, 1, 2, False)

v_base, _ = comfy.utils.unpack_latents(base_out, latent_shapes)
v_tau, _ = comfy.utils.unpack_latents(pp_tau, latent_shapes)
v_zero, _ = comfy.utils.unpack_latents(pp_zero_tau, latent_shapes)
v_eta, _ = comfy.utils.unpack_latents(pp_eta, latent_shapes)

checks = [
    ("refine_steps=0 bit-identical to sample_euler", torch.equal(off_out, base_out) and off_m.calls == 4 and base_m.calls == 4),
    ("sigma_0=1.0 skipped even with first_step=0", torch.equal(skip0_out, base_out) and skip0_m.calls == 4),
    ("call counts (6 for k=1 1..2, 7 for 1..-1, 8 for k=2 1..2)", m_tau.calls == 6 and m_all_steps.calls == 7 and m_two_k.calls == 8),
    ("tau=0, tau=0.25, eta=0.5 modify video cleanly", (
        torch.isfinite(pp_zero_tau).all()
        and torch.isfinite(pp_tau).all()
        and torch.isfinite(pp_eta).all()
        and (v_zero - v_base).abs().mean() > 1e-3
        and (v_tau - v_base).abs().mean() > 1e-4
        and (v_eta - v_base).abs().mean() > 1e-4
    )),
    ("high tau=1e6 freezes all regions (bit-identical to Euler)", torch.equal(high_tau_out, base_out) and m_high_tau.calls == 6),
    ("refine_audio=False leaves inner audio unperturbed; True alters it safely", (
        torch.equal(a_step1_base, a_step1_inner)
        and (a_step1_audio_on - a_step1_base).abs().mean() > 1e-3
        and torch.isfinite(pp_audio_out).all()
        and pp_audio_out.shape == base_out.shape
    )),
    ("same seed deterministic across runs", torch.equal(pp_tau, pp_tau_repeat)),
    ("unpacked 5D latent works and refine_steps=0 matches Euler", torch.equal(off_5d, euler_5d) and torch.isfinite(pp_5d).all() and (pp_5d - euler_5d).abs().mean() > 1e-4),
    ("node returns KSAMPLER", len(node_out) == 1 and isinstance(node_out[0], comfy.samplers.KSAMPLER)),
]

ok = True
for label, cond in checks:
    cond = bool(cond)
    ok &= cond
    print(("PASS " if cond else "FAIL ") + label)

print(
    "mean |v_tau - v_base| =", float((v_tau - v_base).abs().mean()),
    "mean |v_zero - v_base| =", float((v_zero - v_base).abs().mean()),
)
sys.exit(0 if ok else 1)
