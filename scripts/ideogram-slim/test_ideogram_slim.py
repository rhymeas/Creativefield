"""Check of the CreativeField Ideogram slim reader's plumbing (no model weights needed).

  <Ideogram worker venv python> scripts/ideogram-slim/test_ideogram_slim.py <ComfyUI-Ideogram src folder>

1. the adapter is rebuilt from its weights alone (size, depth, width) and gives the same numbers;
2. the reader layers match the training script (8 evenly spaced, 28 layers -> 0..27);
3. predicted rows replace the first rows of llm_cond_proj, also when references cut the text shorter;
4. the hook is only there during a model call: the shared model is unchanged afterwards;
5. a 6-bit QuantLinear gives the Linear's output (cosine > 0.999) on comfy_kitchen's kernel (needs CUDA);
6. converting an int8 ConvRot file gives w3a8_int8 layers ComfyUI can read, and keeps every other tensor; Fibo's text
   model gets 4-bit layers and an int8 vision tower, and the older copy is removed;
7. the reader stored at 6 bits loads straight into 6-bit layers (no bf16 copy) and answers like the first build.
"""
import importlib.util
import os
import sys
import types

src = os.path.abspath(sys.argv[1])
sys.path.insert(0, src)
sys.argv = [sys.argv[0]]
os.chdir(src)

import torch  # noqa: E402

here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("ideogram_slim", os.path.join(here, "__init__.py"), submodule_search_locations=[here])
slim = importlib.util.module_from_spec(spec)
sys.modules["ideogram_slim"] = slim
spec.loader.exec_module(slim)

torch.manual_seed(0)

# 1
ad = slim.Adapter(3, 64, 2, 128, 32).eval()
again = slim.build_adapter({k: v.clone() for k, v in ad.state_dict().items()}, 64).eval()
f = torch.randn(1, 5, 3, 64)
assert torch.allclose(ad(f), again(f)), "rebuilt adapter differs"
assert len(again.xf.layers) == 2 and again.inp.out_features == 128

# 2
assert slim.reader_layers(28) == [0, 4, 8, 12, 15, 19, 23, 27], slim.reader_layers(28)

# 3
out = torch.zeros(2, 4, 6)
rows = torch.ones(5, 6)
got = slim.overwrite_rows(out, rows)
assert got[:, :4].eq(1).all() and out.eq(0).all(), "rows not written, or input changed"
got = slim.overwrite_rows(torch.zeros(1, 9, 6), rows)
assert got[:, :5].eq(1).all() and got[:, 5:].eq(0).all()

# 4
dm = types.SimpleNamespace(llm_cond_proj=torch.nn.Linear(6, 6))


class Exec:
    class_obj = types.SimpleNamespace(diffusion_model=dm)

    def __call__(self, x):
        return dm.llm_cond_proj(x)


x = torch.randn(1, 3, 6)
patched = slim.SlimText(torch.full((2, 6), 7.0)).apply_model(Exec(), x)
assert patched[:, :2].eq(7).all() and not patched[:, 2].eq(7).any()
assert not dm.llm_cond_proj(x)[:, :2].eq(7).any(), "hook left on the shared model"
# 5
quant = sys.modules["ideogram_slim.quant"]
cuda = torch.device("cuda")
lin = torch.nn.Linear(512, 384).to(cuda, torch.bfloat16)
ql = quant.QuantLinear(lin, 6, cuda)
xs = torch.randn(2, 5, 512, device=cuda, dtype=torch.bfloat16)
cos = torch.nn.functional.cosine_similarity(ql(xs).float(), lin(xs).float(), dim=-1).mean().item()
assert ql(xs).shape == (2, 5, 384) and cos > 0.999, cos
holder = torch.nn.Sequential(torch.nn.Linear(256, 8), torch.nn.Linear(8, 4))
assert quant.quantize_linears(holder, 6, cuda, torch.device("cpu")) == 1  # widths the kernel cannot take stay

# 6
import json, tempfile  # noqa: E401,E402
import comfy_kitchen  # noqa: E402,F401
from comfy_kitchen.tensor.int8 import _INT8_DEQUANT_DTYPE_TO_CODE  # noqa: E402
from safetensors.torch import save_file, load_file  # noqa: E402
_code = _INT8_DEQUANT_DTYPE_TO_CODE[torch.bfloat16]
w = torch.randn(256, 512, device=cuda, dtype=torch.bfloat16) * 0.02
q, scale = torch.ops.comfy_kitchen.quantize_int8_convrot_weight(w, 256)
conf = torch.tensor(list(json.dumps({"format": "int8_tensorwise", "convrot": True, "convrot_groupsize": 256}).encode()), dtype=torch.uint8)
tmp = tempfile.mkdtemp()
save_file({"layers.0.ff.weight": q.cpu().contiguous(), "layers.0.ff.weight_scale": scale.cpu().contiguous(), "layers.0.ff.comfy_quant": conf,
           "llm_cond_proj.weight": torch.randn(256, 512, dtype=torch.bfloat16), "norm.weight": torch.ones(8)}, os.path.join(tmp, "src.safetensors"),
          metadata={"config": '{"transformer": {"pdd_steps": 6}}'})
quant.convert_picture_network(os.path.join(tmp, "src.safetensors"), os.path.join(tmp, "out.safetensors"))
got = load_file(os.path.join(tmp, "out.safetensors"))
from safetensors import safe_open  # noqa: E402
with safe_open(os.path.join(tmp, "out.safetensors"), "pt") as fh:  # the source's model settings survive (MiniMax H3 Image's pdd_sigmas)
    assert fh.metadata()["config"] == '{"transformer": {"pdd_steps": 6}}' and fh.metadata()["creativefield_plan"] == "w3a8"
for layer in ("layers.0.ff", "llm_cond_proj"):
    assert json.loads(bytes(got[f"{layer}.comfy_quant"].tolist()))["format"] == "w3a8_int8"
    assert got[f"{layer}.weight"].shape == (256, 512 * 3 // 8) and f"{layer}.weight_codebook" in got
assert "layers.0.ff.weight_scale" not in got and got["norm.weight"].eq(1).all()
# MiniMax H3 Image (h3_w4a8): the int8 layers at 4 bits, nothing else touched, the source's settings kept
quant.convert_picture_network(os.path.join(tmp, "src.safetensors"), os.path.join(tmp, "h3.safetensors"), "h3_w4a8")
got = load_file(os.path.join(tmp, "h3.safetensors"))
assert json.loads(bytes(got["layers.0.ff.comfy_quant"].tolist()))["format"] == "asym_w4a8_int8"
assert got["layers.0.ff.weight"].shape == (256, 512 // 2) and "llm_cond_proj.comfy_quant" not in got
assert got["llm_cond_proj.weight"].dtype == torch.bfloat16
with safe_open(os.path.join(tmp, "h3.safetensors"), "pt") as fh:
    assert fh.metadata()["config"] == '{"transformer": {"pdd_steps": 6}}' and fh.metadata()["creativefield_plan"] == "h3_w4a8"
# the text model: layers at 4 bits, the word table kept int8 (ComfyUI reads the model size from it), no llm_cond_proj step
save_file({"model.layers.0.mlp.weight": q.cpu().contiguous(), "model.layers.0.mlp.weight_scale": scale.cpu().contiguous(), "model.layers.0.mlp.comfy_quant": conf,
           "model.embed_tokens.weight": q.cpu().clone(), "model.embed_tokens.weight_scale": scale.cpu().clone(), "model.embed_tokens.comfy_quant": conf.clone()},
          os.path.join(tmp, "te.safetensors"))
quant.convert_text_model(os.path.join(tmp, "te.safetensors"), os.path.join(tmp, "te_out.safetensors"))
got = load_file(os.path.join(tmp, "te_out.safetensors"))
assert json.loads(bytes(got["model.layers.0.mlp.comfy_quant"].tolist()))["format"] == "asym_w4a8_int8"
assert got["model.embed_tokens.weight"].dtype == torch.int8 and got["model.embed_tokens.weight"].shape == (256, 512)
assert "model.embed_tokens.weight_scale" in got
# Fibo 2.0's text model: the same 4-bit layers, plus its bf16 vision tower's linears at int8 ConvRot; the patch
# convolution, norms and position table stay as they are
vis = torch.randn(256, 512, dtype=torch.bfloat16) * 0.02
save_file({"model.language_model.layers.0.mlp.down_proj.weight": q.cpu().contiguous(),
           "model.language_model.layers.0.mlp.down_proj.weight_scale": scale.cpu().contiguous(),
           "model.language_model.layers.0.mlp.down_proj.comfy_quant": conf.clone(),
           "model.visual.blocks.0.attn.qkv.weight": vis, "model.visual.merger.linear_fc2.weight": vis.clone(),
           "model.visual.blocks.0.norm1.weight": torch.ones(512), "model.visual.patch_embed.proj.weight": torch.randn(8, 3, 2, 16, 16),
           "model.visual.pos_embed.weight": torch.randn(16, 512)}, os.path.join(tmp, "fibo_te.safetensors"))
quant.convert_fibo_text_model(os.path.join(tmp, "fibo_te.safetensors"), os.path.join(tmp, "fibo_te_out.safetensors"))
got = load_file(os.path.join(tmp, "fibo_te_out.safetensors"))
assert json.loads(bytes(got["model.language_model.layers.0.mlp.down_proj.comfy_quant"].tolist()))["format"] == "asym_w4a8_int8"
for layer in ("model.visual.blocks.0.attn.qkv", "model.visual.merger.linear_fc2"):
    assert json.loads(bytes(got[f"{layer}.comfy_quant"].tolist())) == {"format": "int8_tensorwise", "convrot": True, "convrot_groupsize": 256}
    assert got[f"{layer}.weight"].dtype == torch.int8 and got[f"{layer}.weight_scale"].shape == (256, 1)
    back = torch.ops.comfy_kitchen.dequantize_int8_convrot_weight_dtype(got[f"{layer}.weight"].to(cuda), got[f"{layer}.weight_scale"].to(cuda), 256,
                                                                       _code).float().cpu()
    assert torch.nn.functional.cosine_similarity(back.flatten(), vis.float().flatten(), dim=0) > 0.999
for k in ("model.visual.blocks.0.norm1.weight", "model.visual.patch_embed.proj.weight", "model.visual.pos_embed.weight"):
    assert got[k].dtype != torch.int8 and f"{k[:-7]}.comfy_quant" not in got
with safe_open(os.path.join(tmp, "fibo_te_out.safetensors"), "pt") as fh:
    assert fh.metadata()["creativefield_plan"] == "fibo_text_w4v8"
# the node keeps one copy: the 4-bit-only copy it built before 2026-12-13 is removed once the new one exists
open(os.path.join(tmp, "fibo_te_cf_w4a8.safetensors"), "wb").close()
slim._remove_superseded(os.path.join(tmp, "fibo_te.safetensors"), "_cf_w4a8.safetensors")
assert not os.path.exists(os.path.join(tmp, "fibo_te_cf_w4a8.safetensors"))

# 7
from transformers import AutoModel, Qwen3Config  # noqa: E402
cfg = Qwen3Config(vocab_size=128, hidden_size=256, intermediate_size=512, num_hidden_layers=2, num_attention_heads=4,
                  num_key_value_heads=2, head_dim=64)
small = AutoModel.from_config(cfg, dtype=torch.bfloat16).eval()
cfg.save_pretrained(tmp)
small.save_pretrained(tmp)
os.replace(os.path.join(tmp, "model.safetensors"), os.path.join(tmp, "model-00001-of-00001.safetensors"))
with open(os.path.join(tmp, "model.safetensors.index.json"), "w") as fh:
    json.dump({"metadata": {}, "weight_map": {k: "model-00001-of-00001.safetensors" for k in small.state_dict()}}, fh)
ids = torch.tensor([[1, 5, 9, 33]])
first = slim.load_reader_model(tmp)  # quantizes and stores reader_w6.safetensors
assert os.path.isfile(slim.reader_file(tmp))
again = slim.load_reader_model(tmp)  # straight from the 6-bit file
assert not any(p.is_meta for p in again.parameters()) and not any(b.is_meta for b in again.buffers())
for m in (first, again):
    m.to(cuda)
a = first(input_ids=ids.to(cuda)).last_hidden_state.float()
b = again(input_ids=ids.to(cuda)).last_hidden_state.float()
assert torch.allclose(a, b, atol=1e-2), (a - b).abs().max()
assert os.path.getsize(slim.reader_file(tmp)) < os.path.getsize(os.path.join(tmp, "model-00001-of-00001.safetensors"))
# Out of memory halfway through moving the reader to the card: the layers that already moved go back off it
# (HF discussion #1 on the Slim repo, 2026-12-13).
class _Tok:
    def __call__(self, text, **kw):
        return {"input_ids": torch.ones(1, 3, dtype=torch.long)}


class _Reader(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.table, self.block = torch.nn.Embedding(4, 8), torch.nn.Linear(8, 8)

    def get_input_embeddings(self):
        return self.table


class _FullCard(torch.nn.Linear):
    def to(self, *args, **kwargs):
        raise torch.OutOfMemoryError("CUDA out of memory (test)")


reader, real_load = _Reader(), slim.load_reader
slim.load_reader = lambda name: (_Tok(), reader, _FullCard(8, 8), torch.zeros(1), torch.ones(1), [0])
try:
    slim.predict_rows("test", "a prompt")
    raise AssertionError("predict_rows should pass the out-of-memory error on")
except torch.OutOfMemoryError:
    pass
finally:
    slim.load_reader = real_load
assert reader.block.weight.device.type == "cpu", "a layer stayed on the card after out of memory"
print("ideogram slim: 8 checks passed (6 with the text model)")
