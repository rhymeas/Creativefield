"""CreativeField Slim for Ideogram 4.6 (2026-12-11, "Tiny Ideogram").

CreativeField Slim builds smaller copies of Ideogram 4.6's own files on this computer, in Comfy's existing low-bit
formats (w3a8_int8 picture network, asym_w4a8_int8 text model). It does not ship model weights. Until 2026-12-12 the
product was called "Ideogram 4.6 light"; the old node id CreativeFieldIdeogramLightText still loads saved workflows.

The older small reader:

Ideogram 4.6 dev reads the prompt with Qwen3-VL 8B (9.4 GB int8) and taps 13 of its layers (53248 numbers per token);
llm_cond_norm + llm_cond_proj turn those into the 4608-wide text rows the picture network attends to. A small Qwen3
(0.6B or 1.7B) plus a trained adapter predicts those 4608-wide rows directly (the idea of TC-JEPA: a small model guesses
the big model's features). This node runs the small reader once per prompt and:
  - returns a CONDITIONING of zeros with the right shape [1, tokens, 53248], so the rest of the graph
    (ReferenceMultiLatent, BasicGuider, the sampler) works unchanged and the 8B never loads;
  - returns the model with an APPLY_MODEL wrapper that, while the picture network runs, writes the predicted rows over
    the output of llm_cond_proj (a forward hook added and removed around each call, so the shared model is untouched).
With references, Ideogram drops the last 3 template tokens of the text; the hook writes only the rows that exist.

Reader folder: ComfyUI models/ideogram_slim/<name>/ holds the Qwen3 base in Hugging Face layout (config.json, tokenizer
files, *.safetensors) and adapter.safetensors (adapter.* weights, mu and sd: the per-channel mean and spread the adapter
was trained to predict in). Trained in ideogram-lab experiments/s2_readers.py / s4_smaller.py.

Since 2026-12-12 the Slim workflows read the prompt with Ideogram's own 8B text model at 4 bits
(CreativeFieldIdeogramSlimTextEncoder, built once from the int8 file beside it) instead of the small reader: the 1.7B reader
lost what an object is on long product prompts (a vacuum drawn as a hair dryer, 0 of 3) and dropped material edits
(0 of 3); the 4-bit 8B got both right 3 of 3 (ideogram-lab experiments/s13_text_bits.py). The small reader node stays
for graphs that still use it.

Since 2026-12-12 the pack also loads MiniMax H3 Image's picture network at 4 bits (CreativeFieldSlimH3Image, LATER-3744),
built once from the official int8 file beside it in the same way; the app's H3 Image graphs use it.

Only torch, safetensors, transformers and ComfyUI's own code; no network access.
"""
import logging
import os
import sys

import torch
from torch import nn

import comfy.model_management
import comfy.patcher_extension
import comfy.sd
import folder_paths

from .quant import load_quantized, quantize_linears, save_quantized
from .slim_build import lent, slim_copy as _slim_copy

FOLDER = "ideogram_slim"
TEMPLATE = "<|im_start|>user\n{}<|im_end|>\n<|im_start|>assistant\n"
TAP_WIDTH = 4096 * 13  # what the 8B reader would hand over per token
READER_BITS = 6  # rows at cosine 0.9993 to the bf16 reader's ( stage 5)

# The reader keeps several files per folder (base model, tokenizer, adapter): an empty extension set lists them all.
if "ideogram_slim" not in folder_paths.folder_names_and_paths:
    folder_paths.folder_names_and_paths["ideogram_slim"] = ([os.path.join(folder_paths.models_dir, FOLDER)], set())


class Adapter(nn.Module):
    """Same layout as ideogram-lab s2_readers.Adapter: per-layer LayerNorm, Linear, a few Transformer layers, MLP head."""

    def __init__(self, k: int, width: int, xf: int, hidden: int, out: int = 4608) -> None:
        super().__init__()
        self.norms = nn.ModuleList(nn.LayerNorm(width) for _ in range(k))
        self.inp = nn.Linear(k * width, hidden)
        layer = nn.TransformerEncoderLayer(hidden, 16, 4 * hidden, dropout=0.0, activation="gelu",
                                           batch_first=True, norm_first=True)
        self.xf = nn.TransformerEncoder(layer, xf, enable_nested_tensor=False) if xf else None
        self.head = nn.Sequential(nn.LayerNorm(hidden), nn.Linear(hidden, 2 * hidden), nn.GELU(),
                                  nn.Linear(2 * hidden, out))

    def forward(self, f: torch.Tensor) -> torch.Tensor:
        x = torch.cat([n(f[:, :, i].float()) for i, n in enumerate(self.norms)], -1)
        x = self.inp(x)
        if self.xf is not None:
            x = self.xf(x)
        return self.head(x)


def reader_layers(n_layers: int) -> list[int]:
    """The 8 evenly spaced layers the adapter was trained on (hidden_states index = layer + 1)."""
    return sorted({round(i * (n_layers - 1) / 7) for i in range(8)})


def build_adapter(state: dict[str, torch.Tensor], width: int) -> Adapter:
    """Reads the adapter's size from its weights, so one node loads every trained variant."""
    k = len({key.split(".")[1] for key in state if key.startswith("norms.")})
    hidden = state["inp.weight"].shape[0]
    xf = len({key.split(".")[2] for key in state if key.startswith("xf.layers.")})
    ad = Adapter(k, width, xf, hidden, state["head.3.weight"].shape[0])
    ad.load_state_dict(state)
    return ad


def overwrite_rows(output: torch.Tensor, rows: torch.Tensor) -> torch.Tensor:
    """llm_cond_proj output [B, L, 4608] with its first rows replaced by the predicted ones (all batch entries)."""
    n = min(rows.shape[0], output.shape[1])
    out = output.clone()
    out[:, :n] = rows[:n].to(device=out.device, dtype=out.dtype)
    return out


class SlimText:
    """APPLY_MODEL wrapper: hooks llm_cond_proj only for the duration of one model call."""

    def __init__(self, rows: torch.Tensor) -> None:
        self.rows = rows

    def apply_model(self, executor, *args, **kwargs):
        proj = executor.class_obj.diffusion_model.llm_cond_proj
        handle = proj.register_forward_hook(lambda _m, _i, output: overwrite_rows(output, self.rows))
        try:
            return executor(*args, **kwargs)
        finally:
            handle.remove()


_CACHE: dict[str, tuple] = {}


def reader_file(folder: str) -> str:
    return os.path.join(folder, f"reader_w{READER_BITS}.safetensors")


def load_reader_model(folder: str):
    """The reader's Qwen3 with 6-bit Linears. The first use quantizes the bf16 files and stores the result beside them
    (reader_w6.safetensors, a third of the size); later loads read that file straight into the 6-bit layers, so the
    bf16 weights are never held in memory again. A folder that ships only the 6-bit file works the same way."""
    from transformers import AutoConfig, AutoModel

    path = reader_file(folder)
    shards = [f for f in os.listdir(folder) if f.endswith(".safetensors") and f.startswith("model")]
    stale = os.path.isfile(path) and shards and os.path.getmtime(path) < max(os.path.getmtime(os.path.join(folder, f)) for f in shards)
    if not os.path.isfile(path) or stale:
        model = AutoModel.from_pretrained(folder, dtype=torch.bfloat16).eval().requires_grad_(False)
        swapped = quantize_linears(model, READER_BITS, comfy.model_management.get_torch_device(),
                                   comfy.model_management.unet_offload_device())
        save_quantized(model, path, READER_BITS)
        logging.info("CreativeField Ideogram slim reader: stored %d layers at %d bits in %s", swapped, READER_BITS, path)
        return model
    config = AutoConfig.from_pretrained(folder)
    with torch.device("meta"):
        model = AutoModel.from_config(config, dtype=torch.bfloat16)
    swapped = load_quantized(model, path)
    if hasattr(model, "rotary_emb"):  # its inv_freq is computed, not stored
        model.rotary_emb = type(model.rotary_emb)(config=config)
    logging.info("CreativeField Ideogram slim reader: loaded %d layers at %d bits from %s", swapped, READER_BITS, path)
    return model.eval().requires_grad_(False)


def load_reader(name: str):
    if name in _CACHE:
        return _CACHE[name]
    from safetensors.torch import load_file
    from transformers import AutoTokenizer

    folder = folder_paths.get_full_path_or_raise(FOLDER, os.path.join(name, "adapter.safetensors"))
    folder = os.path.dirname(folder)
    tok = AutoTokenizer.from_pretrained(folder)
    model = load_reader_model(folder)
    blob = load_file(os.path.join(folder, "adapter.safetensors"))
    state = {k[len("adapter."):]: v for k, v in blob.items() if k.startswith("adapter.")}
    adapter = build_adapter(state, model.config.hidden_size).eval().requires_grad_(False)
    entry = (tok, model, adapter, blob["mu"].float(), blob["sd"].float(), reader_layers(model.config.num_hidden_layers))
    _CACHE.clear()  # one reader at a time
    _CACHE[name] = entry
    return entry


def readers() -> list[str]:
    out = []
    for root in folder_paths.get_folder_paths(FOLDER):
        if os.path.isdir(root):
            out += [d for d in sorted(os.listdir(root)) if os.path.isfile(os.path.join(root, d, "adapter.safetensors"))]
    return out or ["(none installed)"]


@torch.no_grad()
def predict_rows(name: str, prompt: str) -> torch.Tensor:
    tok, model, adapter, mu, sd, layers = load_reader(name)
    device = comfy.model_management.get_torch_device()
    ids = tok(TEMPLATE.format(prompt), return_tensors="pt", add_special_tokens=False)["input_ids"]
    # The word table (0.6 GB) stays where it is: one lookup per prompt, then the vectors go to the card.
    table = model.get_input_embeddings()
    offload = comfy.model_management.unet_offload_device()
    try:
        # Inside the try: if the card runs out of memory halfway through the move, the finally still takes the
        # layers that already moved back off it (the reader stays in _CACHE, so they would otherwise stay on the card).
        for child in model.children():
            if child is not table:
                child.to(device)
        adapter.to(device)
        embeds = table(ids.to(table.weight.device)).to(device)
        with torch.autocast(device.type, dtype=torch.bfloat16):
            hs = model(inputs_embeds=embeds, attention_mask=torch.ones(ids.shape, dtype=torch.long, device=device),
                       output_hidden_states=True).hidden_states
            feats = torch.stack([hs[j + 1] for j in layers], 2)
            rows = adapter(feats).float()[0]
        rows = (rows * sd.to(device) + mu.to(device)).cpu()
        del embeds, hs, feats
    finally:
        for part in (model, adapter):
            try:
                part.to(offload)
            except Exception:
                _CACHE.pop(name, None)
                logging.exception("Slim reader offload failed, discarding the cached reader")
        comfy.model_management.soft_empty_cache()
    return rows


class CreativeFieldIdeogramSlimText:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "model": ("MODEL",),
            "reader": (readers(), {"tooltip": "Small reader folder in models/ideogram_slim."}),
            "text": ("STRING", {"multiline": True, "default": ""}),
        }}

    RETURN_TYPES = ("MODEL", "CONDITIONING")
    FUNCTION = "encode"
    CATEGORY = "CreativeField"
    DESCRIPTION = "Reads the prompt for Ideogram 4.6 with a small reader instead of the 8B; the 8B never loads."

    def encode(self, model, reader, text):
        dm = model.model.diffusion_model
        if not hasattr(dm, "llm_cond_proj"):
            raise ValueError("CreativeField Ideogram slim reader needs an Ideogram 4.6 model")
        rows = predict_rows(reader, text)
        logging.info("CreativeField Ideogram slim reader %s: %d text rows", reader, rows.shape[0])
        m = model.clone()
        m.add_wrapper_with_key(comfy.patcher_extension.WrappersMP.APPLY_MODEL, "creativefield_ideogram_slim",
                               SlimText(rows).apply_model)
        cond = torch.zeros(1, rows.shape[0], TAP_WIDTH, dtype=torch.bfloat16)
        return (m, [[cond, {}]])


def _sources(folder: str, suffix: str) -> list[str]:
    """The int8 files in a model folder, and those of which only the smaller copy is here."""
    names = folder_paths.get_filename_list(folder)
    return [*names, *(n for n in (c[:-len(suffix)] + ".safetensors" for c in names if c.endswith(suffix)) if n not in names)]


def _source(folder: str, name: str, suffix: str) -> str:
    """The int8 file's path; where only its smaller copy is here, the path it would have beside that copy."""
    if not folder_paths.get_full_path(folder, name):
        copy = folder_paths.get_full_path(folder, os.path.splitext(name)[0] + suffix)
        if copy:
            return os.path.join(os.path.dirname(copy), os.path.basename(name))
    return folder_paths.get_full_path_or_raise(folder, name)


class CreativeFieldIdeogramSlimModel:
    """Loads Ideogram's picture network with 3-bit weights, built once from the int8 file next to it."""

    @classmethod
    def INPUT_TYPES(cls):
        names = [n for n in _sources("diffusion_models", "_cf_w3a8.safetensors") if "ideogram" in n.lower() and "int8" in n.lower()]
        return {"required": {"unet_name": (names or ["ideogram_4.6_int8_convrot.safetensors"],
                                           {"tooltip": "Ideogram's int8 picture network; the 3-bit copy is made beside it once."})}}

    RETURN_TYPES = ("MODEL",)
    FUNCTION = "load"
    CATEGORY = "CreativeField"
    DESCRIPTION = "Ideogram 4.6 picture network at 3 bits (4.2 GB instead of 9.6 GB), made from the int8 file on first use."

    def load(self, unet_name):
        src = _source("diffusion_models", unet_name, "_cf_w3a8.safetensors")
        return (comfy.sd.load_diffusion_model(slim_copy(src, "_cf_w3a8.safetensors", "w3a8")),)


class CreativeFieldSlimH3Image:
    """Loads MiniMax H3 Image's picture network with 4-bit weights, built once from the official int8 file next to it
    (LATER-3744). A file Install downloaded for this is deleted afterwards; one that was already here stays."""

    @classmethod
    def INPUT_TYPES(cls):
        names = [n for n in _sources("diffusion_models", "_cf_w4a8.safetensors") if "minimax_h3_image" in n.lower() and n.lower().endswith("int8_convrot.safetensors")]
        return {"required": {"unet_name": (names or ["minimax_h3_image_pruned_int8_convrot.safetensors"],
                                           {"tooltip": "MiniMax H3 Image's int8 picture network; the 4-bit copy is made beside it once."})}}

    RETURN_TYPES = ("MODEL",)
    FUNCTION = "load"
    CATEGORY = "CreativeField"
    DESCRIPTION = "MiniMax H3 Image picture network at 4 bits (12.6 GB instead of 21.0 GB), made from the int8 file on first use."

    def load(self, unet_name):
        src = _source("diffusion_models", unet_name, "_cf_w4a8.safetensors")
        dest = slim_copy(src, "_cf_w4a8.safetensors", "h3_w4a8")
        return (comfy.sd.load_diffusion_model(dest),)


class CreativeFieldSlimFibo2:
    """Loads Fibo 2.0 Edit Turbo's picture network with 4-bit weights, built once from the int8 file next to it or downloaded ready-made. An int8 file that is here stays."""

    @classmethod
    def INPUT_TYPES(cls):
        names = [n for n in _sources("diffusion_models", "_cf_w4a8.safetensors") if "fibo2" in n.lower() and n.lower().endswith("int8_convrot.safetensors")]
        return {"required": {"unet_name": (names or ["fibo2_edit_turbo_int8_convrot.safetensors"],
                                           {"tooltip": "Fibo 2.0's int8 picture network; the 4-bit copy is made beside it once."})}}

    RETURN_TYPES = ("MODEL",)
    FUNCTION = "load"
    CATEGORY = "CreativeField"
    DESCRIPTION = "Fibo 2.0 picture network at 4 bits (4.9 GB instead of 8.4 GB), made from the int8 file on first use."

    def load(self, unet_name):
        src = _source("diffusion_models", unet_name, "_cf_w4a8.safetensors")
        dest = slim_copy(src, "_cf_w4a8.safetensors", "fibo_w4a8")
        return (comfy.sd.load_diffusion_model(dest),)


class CreativeFieldSlimFiboText:
    """Loads Fibo 2.0's Qwen3-VL-4B text model with 4-bit layers and an int8 vision tower, built once from the int8 file
    next to it (; until 2026-12-13 the vision tower stayed bf16 in a _cf_w4a8 copy, which is removed after the
    new copy is built). Use it where the graph had CLIPLoader with type fibo2 for the text model. Not for the 8B prompt writer:
    it writes its scene text one token at a time, and 4-bit layers unpack every weight on each call, so it ran at about
    4 tokens/s instead of about 20 (canvas, 2026-12-13); the writer keeps CLIPLoader and its int8 file."""

    @classmethod
    def INPUT_TYPES(cls):
        names = [n for n in _sources("text_encoders", "_cf_w4v8.safetensors") if n.lower().startswith("qwen3vl_") and n.lower().endswith("int8_convrot.safetensors")]
        return {"required": {"clip_name": (names or ["qwen3vl_4b_int8_convrot.safetensors"],
                                           {"tooltip": "The int8 Qwen3-VL file; the 4-bit copy is made beside it once."})}}

    RETURN_TYPES = ("CLIP",)
    FUNCTION = "load"
    CATEGORY = "CreativeField"
    DESCRIPTION = "Fibo 2.0 text model at 4 bits with an 8-bit vision part (2.9 GB instead of 4.9 GB), made from the int8 file on first use."

    def load(self, clip_name):
        src = _source("text_encoders", clip_name, "_cf_w4v8.safetensors")
        dest = slim_copy(src, "_cf_w4v8.safetensors", "fibo_text_w4v8")
        if dest != src:
            _remove_superseded(src, "_cf_w4a8.safetensors")
        return (comfy.sd.load_clip(ckpt_paths=[dest], embedding_directory=folder_paths.get_folder_paths("embeddings"),
                                   clip_type=comfy.sd.CLIPType.FIBO2),)


def _remove_superseded(src: str, suffix: str) -> None:
    """Delete an older smaller copy of src that a newer build replaced (disk space; the int8 source stays)."""
    old = os.path.join(os.path.dirname(src), os.path.splitext(os.path.basename(src))[0] + suffix)
    if os.path.isfile(old) and not lent(old):
        try:
            os.remove(old)
            logging.info("CreativeField Slim: removed the superseded %s", os.path.basename(old))
        except OSError as e:  # still open elsewhere (Windows): try again on the next load
            logging.info("CreativeField Slim: could not remove %s yet (%s)", os.path.basename(old), e)


def slim_copy(src: str, suffix: str, plan: str) -> str:
    """slim_build.py's smaller copy; before a second try, models ComfyUI holds make room."""
    def free_memory() -> None:
        comfy.model_management.unload_all_models()
        comfy.model_management.soft_empty_cache()

    return _slim_copy(src, suffix, plan, free_memory)


class CreativeFieldIdeogramSlimTextEncoder:
    """Loads Ideogram's 8B text model with 4-bit weights, built once from the int8 file next to it. Use it with the
    normal CLIP Text Encode node."""

    @classmethod
    def INPUT_TYPES(cls):
        names = [n for n in _sources("text_encoders", "_cf_w4a8.safetensors") if "qwen3vl_8b" in n.lower() and n.lower().endswith("int8_convrot.safetensors")]
        return {"required": {"clip_name": (names or ["qwen3vl_8b_int8_convrot.safetensors"],
                                           {"tooltip": "Ideogram's int8 text model; the 4-bit copy is made beside it once."})}}

    RETURN_TYPES = ("CLIP",)
    FUNCTION = "load"
    CATEGORY = "CreativeField"
    DESCRIPTION = "Ideogram 4.6 text model at 4 bits (6.0 GB instead of 9.4 GB), made from the int8 file on first use."

    def load(self, clip_name):
        src = _source("text_encoders", clip_name, "_cf_w4a8.safetensors")
        dest = slim_copy(src, "_cf_w4a8.safetensors", "text_w4a8")
        return (comfy.sd.load_clip(ckpt_paths=[dest], embedding_directory=folder_paths.get_folder_paths("embeddings"),
                                   clip_type=comfy.sd.CLIPType.IDEOGRAM4),)


class CreativeFieldIdeogramLightText(CreativeFieldIdeogramSlimTextEncoder):
    """The same node under its name before the rename to CreativeField Slim (2026-12-12), so saved workflows still load.
    Hidden from the node menu."""

    DEPRECATED = True


H3_READER_FOLDER = "h3_reader"
if "h3_reader" not in folder_paths.folder_names_and_paths:
    folder_paths.folder_names_and_paths["h3_reader"] = ([os.path.join(folder_paths.models_dir, H3_READER_FOLDER)], set())


class H3RowsAdapter(nn.Module):
    """The H3 reader's adapter (ideogram-lab experiments/h3/h3_reader.py): per-tap LayerNorm, concat, Linear, a few
    pre-norm transformer layers, MLP head to the 5120-wide H3 conditioning."""

    def __init__(self, k: int, src: int, width: int, xf: int, out: int) -> None:
        super().__init__()
        self.ln = nn.ModuleList(nn.LayerNorm(src) for _ in range(k))
        self.inp = nn.Linear(k * src, width)
        self.layers = nn.ModuleList([nn.TransformerEncoderLayer(width, 16, 4 * width, batch_first=True,
                                                                norm_first=True, activation="gelu",
                                                                dropout=0.0) for _ in range(xf)])
        self.norm = nn.LayerNorm(width)
        self.head = nn.Sequential(nn.Linear(width, 2 * width), nn.GELU(), nn.Linear(2 * width, out))

    def forward(self, hs, mask):
        x = torch.cat([ln(h.float()) for ln, h in zip(self.ln, hs)], dim=-1)
        x = self.inp(x)
        for layer in self.layers:
            x = layer(x, src_key_padding_mask=~mask.bool())
        return self.head(self.norm(x))


_H3_READER: dict[str, tuple] = {}


def load_h3_reader(name: str):
    """models/h3_reader/<name>/ holds adapter.safetensors (metadata: student, taps, width, xf) and the student in
    Hugging Face layout, stored at nf4 when it was quantised once (2.9 GB) or bf16 (8.7 GB)."""
    if name in _H3_READER:
        return _H3_READER[name]
    import json
    from safetensors import safe_open
    from safetensors.torch import load_file
    from transformers import AutoProcessor, Qwen3VLForConditionalGeneration

    folder = os.path.dirname(folder_paths.get_full_path_or_raise(H3_READER_FOLDER, os.path.join(name, "adapter.safetensors")))
    with safe_open(os.path.join(folder, "adapter.safetensors"), "pt") as s:
        meta = s.metadata() or {}
    blob = load_file(os.path.join(folder, "adapter.safetensors"))
    # The student beside the adapter wins: the stored path is where it was trained (a lab folder that may be gone).
    beside = os.path.join(folder, "student")
    student = beside if os.path.isdir(beside) else meta.get("student") or beside
    device = comfy.model_management.get_torch_device()
    config_file = os.path.join(student, "config.json")
    stored_quantised = False
    if os.path.isfile(config_file):
        with open(config_file, encoding="utf-8") as config:
            stored_quantised = "quantization_config" in json.load(config)
    try:
        from transformers import BitsAndBytesConfig
        qcfg = None if stored_quantised else BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4",
                                                               bnb_4bit_compute_dtype=torch.bfloat16,
                                                               bnb_4bit_use_double_quant=True)
        model = Qwen3VLForConditionalGeneration.from_pretrained(student, quantization_config=qcfg, dtype=torch.bfloat16,
                                                                device_map={"": device}, use_kernels=False).eval()
    except (MemoryError, torch.cuda.OutOfMemoryError):
        # A larger fallback while the failed load is still referenced only compounds an OOM.
        raise
    except Exception as e:   # no bitsandbytes: bf16 student (8.7 GB)
        logging.warning("CreativeField H3 reader: bf16 student (%s)", e)
        model = None
    if model is None:
        model = Qwen3VLForConditionalGeneration.from_pretrained(student, dtype=torch.bfloat16,
                                                                use_kernels=False).eval().to(device)
    for p in model.parameters():
        p.requires_grad_(False)
    tok = AutoProcessor.from_pretrained(student).tokenizer
    taps = [int(x) for x in (meta.get("taps") or "8").split(",")]
    n_taps = taps[0] if len(taps) == 1 else len(taps)   # the adapter stores the tap count
    width, xf = int(meta.get("width", 2048)), int(meta.get("xf", 2))
    cfg = model.config.text_config
    taps = [round(i * (cfg.num_hidden_layers - 1) / (n_taps - 1)) for i in range(n_taps)]
    adapter = H3RowsAdapter(len(taps), cfg.hidden_size, width, xf, 5120).eval().requires_grad_(False)
    adapter.load_state_dict({k[len("adapter."):]: v for k, v in blob.items() if k.startswith("adapter.")})
    adapter.to(device)
    _H3_READER.clear()
    _H3_READER[name] = (tok, model, adapter, blob["mu"].to(device), blob["sd"].to(device), taps)
    logging.info("CreativeField H3 reader: %s (student %s, %d taps)", name, student, len(taps))
    return _H3_READER[name]


def h3_reader_files(name: str) -> list[str]:
    """Size and date of the reader's files: a retrained reader under the same name is a new cache key."""
    folder = os.path.dirname(folder_paths.get_full_path_or_raise(H3_READER_FOLDER, os.path.join(name, "adapter.safetensors")))
    stamps = []
    for root, _, files in os.walk(folder):
        for file in sorted(files):
            if file.endswith((".safetensors", ".json")):
                stat = os.stat(os.path.join(root, file))
                stamps.append(f"{os.path.relpath(os.path.join(root, file), folder)}|{stat.st_size}|{int(stat.st_mtime)}")
    return sorted(stamps)


def free_h3_reader(step=None) -> None:
    """Moves the reader off the graphics card: it is loaded again (about 3 GB) only for a prompt not in the cache."""
    if not _H3_READER:
        return
    try:
        nbytes = sum(p.numel() * p.element_size() for entry in _H3_READER.values() for part in entry[1:3] for p in part.parameters())
    finally:
        _H3_READER.clear()
        comfy.model_management.soft_empty_cache()
    if step:
        step.note_text_model_done(nbytes)


def h3_readers() -> list[str]:
    out = []
    for root in folder_paths.get_folder_paths(H3_READER_FOLDER):
        if os.path.isdir(root):
            out += [d for d in sorted(os.listdir(root)) if os.path.isfile(os.path.join(root, d, "adapter.safetensors"))]
    return out or ["(none installed)"]


class CreativeFieldSlimH3Text:
    """MiniMax H3 Image with the trained small reader in place of the 27 GB text model (text prompts only).

    The reader predicts the rows the picture network reads and hands them over as the conditioning; the picture network
    runs its own condition_proj + token_refiner on them, unchanged, so the rest of the graph is the app's own graph."""

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"prompt": ("STRING", {"multiline": True, "default": ""}),
                             "width": ("INT", {"default": 2048, "min": 256, "max": 8192, "step": 32}),
                             "height": ("INT", {"default": 2048, "min": 256, "max": 8192, "step": 32})},
                "optional": {"reader": (h3_readers(),)}}

    RETURN_TYPES = ("CONDITIONING", "LATENT")
    RETURN_NAMES = ("positive", "latent")
    FUNCTION = "run"
    CATEGORY = "CreativeField/Slim"
    DESCRIPTION = "MiniMax H3 Image through the trained 4B text reader, %d GB instead of 27" % 3

    @torch.no_grad()
    def run(self, prompt, width, height, reader=None):
        name = reader or h3_readers()[0]

        def read():
            tok, model, adapter, mu, sd, taps = load_h3_reader(name)
            device = comfy.model_management.get_torch_device()
            enc = tok(prompt, return_tensors="pt", truncation=True, max_length=1024)
            ids, mask = enc["input_ids"].to(device), enc["attention_mask"].to(device)
            out = model.model.language_model(input_ids=ids, attention_mask=mask, output_hidden_states=True, use_cache=False)
            return (adapter([out.hidden_states[i] for i in taps], mask) * sd + mu).to(torch.float32).cpu()

        # The text step (scripts/text-step,): the same prompt comes from the prompt cache, and the reader
        # leaves the graphics card as soon as it has read, so the picture network has the room.
        step = sys.modules.get("creativefield_text_step")
        try:
            rows = step.cached(["h3_reader", h3_reader_files(name), prompt], read) if step else read()
        finally:   # also after an error (out of memory): the reader never stays on the card
            free_h3_reader(step)
        cond = [[rows, {"minimax_token_tags": torch.ones(rows.shape[1], dtype=torch.long)}]]
        latent = torch.zeros([1, 24, 1, height // 16, width // 16], device=comfy.model_management.intermediate_device())
        return (cond, {"samples": latent})


from .first_step import CreativeFieldIdeogramStart

NODE_CLASS_MAPPINGS = {"CreativeFieldIdeogramStart": CreativeFieldIdeogramStart,
                       "CreativeFieldIdeogramSlimText": CreativeFieldIdeogramSlimText,
                       "CreativeFieldIdeogramSlimModel": CreativeFieldIdeogramSlimModel,
                       "CreativeFieldIdeogramSlimTextEncoder": CreativeFieldIdeogramSlimTextEncoder,
                       "CreativeFieldIdeogramLightText": CreativeFieldIdeogramLightText,
                       "CreativeFieldSlimH3Image": CreativeFieldSlimH3Image,
                       "CreativeFieldSlimH3Text": CreativeFieldSlimH3Text,
                       "CreativeFieldSlimFibo2": CreativeFieldSlimFibo2,
                       "CreativeFieldSlimFiboText": CreativeFieldSlimFiboText}


def _reads_3bit() -> bool:
    """The Lite workflow's picture network is stored at 3 bits (w3a8_int8), which ComfyUI reads from 0.48 on (comfy_kitchen
    0.2.43). On an older ComfyUI the reader is not offered, so the app does not count that worker as ready for Lite (seen
    2026-12-13: the H3 worker on 0.45.1 listed the node and failed loading the network with KeyError 'w3a8_int8')."""
    try:
        from comfy.quant_ops import QUANT_ALGOS
        return "w3a8_int8" in QUANT_ALGOS
    except Exception:
        return False


if not _reads_3bit():
    NODE_CLASS_MAPPINGS.pop("CreativeFieldSlimH3Text")


NODE_DISPLAY_NAME_MAPPINGS = {"CreativeFieldIdeogramSlimText": "CreativeField Ideogram small reader (older)",
                              "CreativeFieldIdeogramSlimModel": "CreativeField Slim: Ideogram picture network (3 bit)",
                              "CreativeFieldIdeogramSlimTextEncoder": "CreativeField Slim: Ideogram text model (4 bit)",
                              "CreativeFieldIdeogramLightText": "CreativeField Slim: Ideogram text model (old name)",
                              "CreativeFieldSlimH3Image": "CreativeField Slim: MiniMax H3 Image picture network (4 bit)",
                              "CreativeFieldSlimH3Text": "CreativeField Slim: MiniMax H3 Image text reader (4 bit)",
                              "CreativeFieldSlimFibo2": "CreativeField Slim: Fibo 2.0 picture network (4 bit)",
                              "CreativeFieldSlimFiboText": "CreativeField Slim: Fibo 2.0 text model (4 bit)"}

