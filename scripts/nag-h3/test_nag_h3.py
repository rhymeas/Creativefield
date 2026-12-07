"""Check of CreativeField NAG (H3) on a tiny random H3 model (same code, 2 blocks, 256 wide), on the GPU.

  <H3 worker venv python> scripts/nag-h3/test_nag_h3.py <ComfyUI-H3 src folder>

1. scale 1 leaves the model's output unchanged (NAG off is exactly today's model);
2. scale 4 changes the video prediction and stays finite;
3. a negative prompt of another length than the positive one works.
"""
import importlib.util
import os
import sys

src = os.path.abspath(sys.argv[1])
sys.path.insert(0, src)
sys.argv = [sys.argv[0]]
os.chdir(src)

import torch  # noqa: E402
import comfy.ops  # noqa: E402
import comfy.model_patcher  # noqa: E402
import comfy.ldm.minimax.model as h3  # noqa: E402

spec = importlib.util.spec_from_file_location("nag_h3", os.path.join(os.path.dirname(os.path.abspath(__file__)), "__init__.py"))
nag = importlib.util.module_from_spec(spec)
spec.loader.exec_module(nag)

torch.manual_seed(0)
dev, dt = torch.device("cuda"), torch.bfloat16
dm = h3.MiniMaxH3Model(hidden_size=256, num_layers=2, token_refiner_num_layers=1, num_attention_heads=2,
                       attention_head_dim=128, ffn_hidden_size=512, text_dim=96, time_embed_hidden_size=256,
                       time_embed_dim=128, dtype=dt, device=dev, operations=comfy.ops.disable_weight_init)
with torch.no_grad():
    for name, prm in dm.named_parameters():
        prm.copy_(torch.randn_like(prm, dtype=torch.float32).mul_(0.05 if "weight" in name else 0.01).to(prm.dtype))
        if "norm" in name:
            prm.fill_(1.0)
    dm.rope.inv_freq.copy_(1.0 / (10000 ** (torch.arange(16, dtype=torch.float32) / 16)))
dm.requires_grad_(False)

video = torch.randn(1, 24, 2, 8, 8, device=dev)
audio = torch.randn(1, 32, 2, 4, device=dev)
pos = torch.randn(1, 7, 96, device=dev, dtype=dt)
neg = torch.randn(1, 4, 96, device=dev, dtype=dt)
t = torch.tensor([600.0], device=dev)


class Holder:  # what NagNode.patch reads from a ModelPatcher
    def __init__(self):
        self.model = type("M", (), {"diffusion_model": dm})()
        self.model_options = {"transformer_options": {}}

    def clone(self):
        c = Holder()
        c.model_options = {"transformer_options": {"patches_replace": {}}}
        return c

    def add_wrapper_with_key(self, kind, key, fn):
        self.model_options["transformer_options"].setdefault("wrappers", {}).setdefault(kind, {}).setdefault(key, []).append(fn)

    def set_model_patch_replace(self, patch, name, block, number):
        self.model_options["transformer_options"]["patches_replace"].setdefault(name, {})[(block, number)] = patch


def run(options):
    with torch.inference_mode():
        ctx = dm.preprocess_text_embeds(pos)
        return dm._forward([video, audio], t, ctx, transformer_options=dict(options, sigmas=t / 1000.0),
                           minimax_payload={})


def patched(scale, negative=neg):
    m = nag.CreativeFieldNAGH3().patch(Holder(), [[negative, {}]], scale, 2.5, 0.25, 0.0, 0, -1)[0]
    return m.model_options["transformer_options"]


base = run({})
same = run(patched(1.0))
guided = run(patched(4.0))
long_neg = run(patched(4.0, torch.randn(1, 12, 96, device=dev, dtype=dt)))

ok = True
for label, cond in [
    ("scale 1 = unchanged video", torch.allclose(same[0].float(), base[0].float(), atol=2e-3, rtol=2e-2)),
    ("scale 1 = unchanged audio", torch.allclose(same[1].float(), base[1].float(), atol=2e-3, rtol=2e-2)),
    ("scale 4 changes the video", (guided[0].float() - base[0].float()).abs().mean() > 1e-3),
    ("scale 4 is finite", bool(torch.isfinite(guided[0]).all() and torch.isfinite(guided[1]).all())),
    ("longer negative works", bool(torch.isfinite(long_neg[0]).all()) and long_neg[0].shape == base[0].shape),
]:
    ok &= bool(cond)
    print(("PASS " if cond else "FAIL ") + label)
print("max |same - base| video", float((same[0].float() - base[0].float()).abs().max()),
      "mean |guided - base| video", float((guided[0].float() - base[0].float()).abs().mean()))
sys.exit(0 if ok else 1)
