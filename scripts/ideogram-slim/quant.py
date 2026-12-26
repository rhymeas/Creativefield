"""Fewer bits for CreativeField Slim for Ideogram 4.6 ( stage 5), with ComfyUI's own comfy_kitchen quantizers and kernels.

- The reader (Qwen3 1.7B) runs its Linear layers as 6-bit grouped weights with int8 activations (QuantLinear): its rows
  stay at cosine 0.9993 to the bf16 reader's (ideogram-lab results/s5/reader_bits.json; 4 bit 0.992, 3 bit 0.948).
- The picture network is re-stored from Ideogram's int8 ConvRot file as 3-bit codebook weights (w3a8_int8, a format
  ComfyUI loads natively): 9.59 GB -> 4.15 GB, text read back as well as int8 on the stage 5 set (results/s5/s5.json).
  Each computer builds the file once from the int8 file it already has, so no derived weights are distributed.
"""
from __future__ import annotations

import json
import logging
import os
import time
import traceback

import torch
from torch import nn

GROUP = 16      # weights per scale
ROTATION = 256  # ConvRot block size (the int8 file's and the kernels' default)


class QuantLinear(nn.Module):
    """A Linear stored as grouped low-bit weights; runs on comfy_kitchen's W4A8/W6A8 kernel."""

    def __init__(self, linear: nn.Linear, bits: int, device: torch.device):
        super().__init__()
        import comfy_kitchen as ck
        w = linear.weight.data.to(device=device, dtype=torch.bfloat16)
        q, s_rel, s_ch, corr, book = ck.quantize_w4a8_int8_weight(w, group_size=GROUP, convrot_groupsize=ROTATION,
                                                                 codebook=bits in (3, 4), bits=bits)
        self.out_features, self.in_features = w.shape
        self.register_buffer("qdata", q)
        self.register_buffer("s_rel", s_rel)
        self.register_buffer("s_channel", s_ch)
        self.register_buffer("codebook", book if book is not None else torch.empty(0, device=device))
        self.register_buffer("correction", corr if corr is not None else torch.empty(0, device=device))
        self.register_buffer("bias", linear.bias.data.to(device=device, dtype=torch.bfloat16) if linear.bias is not None
                             else torch.empty(0, device=device))

    @classmethod
    def shell(cls, in_features: int, shapes: dict[str, tuple[torch.Size, torch.dtype]]) -> "QuantLinear":
        """An empty QuantLinear with the buffer shapes of a saved one, filled by load_state_dict(assign=True)."""
        self = nn.Module.__new__(cls)
        nn.Module.__init__(self)
        for name, (shape, dtype) in shapes.items():
            self.register_buffer(name, torch.empty(shape, dtype=dtype, device="meta"))
        self.out_features, self.in_features = shapes["qdata"][0][0], in_features
        return self

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        import comfy_kitchen as ck
        flat = x.reshape(-1, self.in_features).to(torch.bfloat16)
        y = ck.w4a8_int8_linear(flat, self.qdata, self.s_rel, self.s_channel,
                                codebook=self.codebook if self.codebook.numel() else None,
                                correction=self.correction if self.correction.numel() else None,
                                bias=self.bias if self.bias.numel() else None,
                                group_size=GROUP, convrot_groupsize=ROTATION, out_dtype=torch.bfloat16)
        return y.reshape(*x.shape[:-1], self.out_features)


def quantize_linears(model: nn.Module, bits: int, device: torch.device, offload: torch.device) -> int:
    """Swap every Linear whose input width the kernel supports; returns how many were swapped."""
    count = 0
    for parent in list(model.modules()):
        for name, child in list(parent.named_children()):
            if isinstance(child, nn.Linear) and child.in_features % ROTATION == 0:
                setattr(parent, name, QuantLinear(child, bits, device).to(offload))
                count += 1
    return count


def save_quantized(model: nn.Module, path: str, bits: int) -> None:
    """Store a model whose Linears are QuantLinear (weights, buffers, the swapped layers' input widths). Atomic."""
    from safetensors.torch import save_file

    layers = {n: m.in_features for n, m in model.named_modules() if isinstance(m, QuantLinear)}
    state = {k: v.detach().cpu().contiguous() for k, v in model.state_dict().items()}
    part = path + ".part"
    save_file(state, part, metadata={"format": "pt", "creativefield_bits": str(bits), "quant_layers": json.dumps(layers)})
    os.replace(part, path)


def load_quantized(model: nn.Module, path: str) -> int:
    """Fill a model built on the meta device from save_quantized's file: QuantLinear shells take the listed Linears'
    places, then every tensor is assigned from the file (no bf16 copy of the weights is ever made)."""
    from safetensors import safe_open

    with safe_open(path, "pt", device="cpu") as f:
        layers = json.loads(f.metadata()["quant_layers"])
        state = {k: f.get_tensor(k) for k in f.keys()}
    for name, width in layers.items():
        parent_name, _, child = name.rpartition(".")
        parent = model.get_submodule(parent_name) if parent_name else model
        prefix = name + "."
        shapes = {k[len(prefix):]: (v.shape, v.dtype) for k, v in state.items() if k.startswith(prefix)}
        setattr(parent, child, QuantLinear.shell(width, shapes))
    missing, unexpected = model.load_state_dict(state, strict=False, assign=True)
    if unexpected or any(not k.endswith("inv_freq") for k in missing):
        raise RuntimeError(f"{os.path.basename(path)}: missing {missing[:3]}, unexpected {unexpected[:3]}")
    return len(layers)


def _layer_bits(name: str, plan: str) -> int | None:
    """Bits for one quantized layer; None keeps it as it is.
    w3a8: the picture network, every layer at 3 bits.
    text_w4a8: Ideogram's 8B text model at 4 bits (s13: at 3 bits it drops edit instructions such as a material
    change, 0 of 3; at 4 bits 3 of 3 like int8). Its word table stays int8: ComfyUI reads the model size from it.
    h3_w4a8: MiniMax H3 Image's picture network, every quantized layer at 4 bits (its 200 block layers; the token
    refiner, embedders and heads are not int8 in the source and stay as they are). LATER-3744: ties today's int8 route
    in a blind judge (3-4-53 of 60) and on edits, 20 MP eyes stay crisp; the skin comes out a little smoother.
    fibo_w4a8: Fibo 2.0 Edit Turbo's picture network, every int8 layer at 4 bits (: hard cases kept; 3 bits
    shifted the look). Its 4B text model and 8B prompt writer use text_w4a8 (3 bits lost the vacuum's identity).
    fibo_text_w4v8: Fibo 2.0's Qwen3-VL-4B text model, layers at 4 bits as text_w4a8, and its vision tower (bf16 in the
    source, 0.83 GB) at int8 ConvRot (convert_fibo_text_model)."""
    if plan == "w3a8":
        return 3
    if plan in ("h3_w4a8", "fibo_w4a8"):
        return 4
    if plan in ("text_w4a8", "fibo_text_w4v8"):
        return None if "embed" in name else 4
    raise ValueError(f"unknown plan {plan}")


_FORMATS = {3: "w3a8_int8", 4: "asym_w4a8_int8", 5: "w5a8_int8", 6: "w6a8_int8"}


def convert_text_model(src: str, dest: str) -> None:
    """Re-store Ideogram's int8 ConvRot 8B text model (9.4 GB) at 4 bits (6.0 GB). Writes dest atomically."""
    convert_picture_network(src, dest, "text_w4a8")


def convert_fibo_text_model(src: str, dest: str) -> None:
    """Re-store Fibo 2.0's int8 ConvRot Qwen3-VL-4B text model (4.86 GB) as 4-bit layers plus an int8 vision tower
    (2.86 GB). (ideogram-lab experiments/fibo/fibo_enc_lab.py, results/fibo/enc): on 48 real Fibo inputs the 15
    layers Fibo reads stay at cosine 0.988 to the int8 model (4-bit only: 0.989); only edits move, since the vision tower
    reads the edit picture; vacuum, lettering, portrait, copper and removal probes look like the 4-bit-only file. A 4-bit
    vision tower drifted on edits (worst 1 % of tokens 0.70 against 0.91), so it stays int8. Writes dest atomically."""
    convert_picture_network(src, dest, "fibo_text_w4v8")


def convert_picture_network(src: str, dest: str, plan: str = "w3a8", part: str | None = None) -> None:
    """Re-store an int8 ConvRot file of Ideogram (picture network, or the text model with plan text_w4a8) with fewer
    bits per layer. Writes dest atomically. A build that fails (out of memory, disk full) leaves no half file behind
    and gives the card memory it used back to the worker."""
    start = time.time()
    part = part or f"{dest}.{os.getpid()}.part"  # two builds of one file never write into each other
    try:
        _build(src, part, plan)
        os.replace(part, dest)
    except BaseException as error:
        # The traceback keeps _build's locals (the last layer's tensors on the card) alive until the error is
        # handled; clear them so the cache below can really free that memory. File and line stay in the traceback.
        traceback.clear_frames(error.__traceback__)
        try:
            os.remove(part)
        except FileNotFoundError:
            pass
        except OSError:
            logging.warning("[CreativeField] Slim: could not remove the half-built %s", part, exc_info=True)
        raise
    finally:
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    logging.info("[CreativeField] Slim: built %s (%.2f GB) in %.0f s", os.path.basename(dest),
                 os.path.getsize(dest) / 1e9, time.time() - start)


def _build(src: str, part: str, plan: str) -> None:
    """The GPU work of convert_picture_network: every layer re-quantized on the card, the result saved to part."""
    import comfy_kitchen as ck  # noqa: F401  (registers torch.ops.comfy_kitchen)
    from comfy_kitchen.tensor.int8 import _INT8_DEQUANT_DTYPE_TO_CODE
    try:
        from .slim_io import Reader, Writer
    except ImportError:  # run as a script (slim_build.py)
        from slim_io import Reader, Writer

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    code = _INT8_DEQUANT_DTYPE_TO_CODE[torch.bfloat16]
    with Reader(src) as s:
        out = Writer(part, s.header_bytes * 3 + 1_000_000)
        try:
            source_meta = _layers(s, out, plan, ck, code, device)
        except BaseException:
            out.abort()
            raise
        out.close({**source_meta, "format": "pt", "source": os.path.basename(src), "creativefield_plan": plan})


def _layers(s, out, plan: str, ck, code: int, device: torch.device) -> dict[str, str]:
    """Writes every tensor of the source to out, the plan's layers with fewer bits; returns the source's metadata."""
    # The source's metadata carries model settings some loaders need (MiniMax H3 Image keeps its sampling grid,
    # pdd_sigmas, in "config"); keep it all and add ours.
    source_meta = dict(s.metadata() or {})
    keys = list(s.keys())
    layers = [k[: -len(".comfy_quant")] for k in keys if k.endswith(".comfy_quant")]
    # llm_cond_proj (bf16 in the source) at 3 bits as well: measured with the full text model (s13, copper edit
    # 3 of 3, vacuum prompt 3 of 3), so it costs nothing visible.
    if plan == "w3a8" and "llm_cond_proj.weight" in keys:
        layers.append("llm_cond_proj")
    done: set[str] = set()
    for layer in layers:
        bits = _layer_bits(layer, plan)
        if bits is None:
            continue
        if f"{layer}.comfy_quant" in keys:
            conf = json.loads(bytes(s.get_tensor(f"{layer}.comfy_quant").tolist()))
            if conf.get("format") != "int8_tensorwise":
                continue
            q = s.get_tensor(f"{layer}.weight").to(device)
            scale = s.get_tensor(f"{layer}.weight_scale").to(device)
            if conf.get("convrot"):
                w = torch.ops.comfy_kitchen.dequantize_int8_convrot_weight_dtype(q, scale, int(conf.get("convrot_groupsize", ROTATION)), code)
            else:
                w = torch.ops.comfy_kitchen.dequantize_int8_simple_dtype(q, scale, code)
        else:
            w = s.get_tensor(f"{layer}.weight").to(device)
        w = w.to(torch.bfloat16)
        qd, s_rel, s_ch, corr, book = ck.quantize_w4a8_int8_weight(w, group_size=GROUP, convrot_groupsize=ROTATION,
                                                                  codebook=bits in (3, 4), bits=bits)
        if corr is not None:
            raise RuntimeError(f"{layer}: unexpected correction tensor")
        out[f"{layer}.weight"] = qd.cpu()
        out[f"{layer}.weight_s_rel"] = s_rel.cpu()
        out[f"{layer}.weight_s_channel"] = s_ch.cpu()
        if book is not None:
            out[f"{layer}.weight_codebook"] = book.cpu()
        meta = {"format": _FORMATS[bits], "group_size": GROUP, "convrot_groupsize": ROTATION}
        out[f"{layer}.comfy_quant"] = torch.tensor(list(json.dumps(meta).encode()), dtype=torch.uint8)
        done |= {f"{layer}.weight", f"{layer}.weight_scale", f"{layer}.comfy_quant"}
    if plan == "fibo_text_w4v8":
        _vision_int8(s, keys, out, done)
    for k in keys:
        if k not in done and k not in out:
            out[k] = s.get_tensor(k)
    return source_meta


def _vision_int8(s, keys: list[str], out: dict, done: set) -> None:
    """The bf16 vision tower's Linear layers (attention, MLP, mergers) as int8 ConvRot, the format of the int8 language
    layers; the patch embedding (a convolution) and the position table stay bf16."""
    from comfy_kitchen.backends.eager.quantization import quantize_int8_convrot_weight
    conf = torch.tensor(list(json.dumps({"format": "int8_tensorwise", "convrot": True, "convrot_groupsize": ROTATION}).encode()),
                        dtype=torch.uint8)
    for k in keys:
        if not (k.startswith("model.visual.") and k.endswith(".weight")) or f"{k[:-7]}.comfy_quant" in keys:
            continue
        name = k[: -len(".weight")].rsplit(".", 1)[-1]
        if name not in ("qkv", "proj", "linear_fc1", "linear_fc2"):
            continue
        w = s.get_tensor(k)
        if w.dim() != 2 or w.shape[1] % ROTATION:
            continue
        q, scale = quantize_int8_convrot_weight(w.float().cuda() if torch.cuda.is_available() else w.float(), ROTATION)
        layer = k[: -len(".weight")]
        out[k] = q.to(torch.int8).cpu().contiguous()
        out[f"{layer}.weight_scale"] = scale.float().reshape(w.shape[0], 1).cpu().contiguous()
        out[f"{layer}.comfy_quant"] = conf.clone()
        done.add(k)
