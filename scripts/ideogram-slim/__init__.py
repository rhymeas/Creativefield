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

import torch
from torch import nn

import comfy.model_management
import comfy.patcher_extension
import comfy.sd
import folder_paths

from .quant import convert_picture_network, convert_text_model, load_quantized, quantize_linears, save_quantized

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
    for child in model.children():
        if child is not table:
            child.to(device)
    adapter.to(device)
    try:
        embeds = table(ids.to(table.weight.device)).to(device)
        with torch.autocast(device.type, dtype=torch.bfloat16):
            hs = model(inputs_embeds=embeds, attention_mask=torch.ones(ids.shape, dtype=torch.long, device=device),
                       output_hidden_states=True).hidden_states
            feats = torch.stack([hs[j + 1] for j in layers], 2)
            rows = adapter(feats).float()[0]
        rows = rows * sd.to(device) + mu.to(device)
    finally:
        offload = comfy.model_management.unet_offload_device()
        model.to(offload)
        adapter.to(offload)
        comfy.model_management.soft_empty_cache()
    return rows.cpu()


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


class CreativeFieldIdeogramSlimModel:
    """Loads Ideogram's picture network with 3-bit weights, built once from the int8 file next to it."""

    @classmethod
    def INPUT_TYPES(cls):
        names = [n for n in folder_paths.get_filename_list("diffusion_models") if "ideogram" in n.lower() and "int8" in n.lower()]
        return {"required": {"unet_name": (names or ["ideogram_4.6_int8_convrot.safetensors"],
                                           {"tooltip": "Ideogram's int8 picture network; the 3-bit copy is made beside it once."})}}

    RETURN_TYPES = ("MODEL",)
    FUNCTION = "load"
    CATEGORY = "CreativeField"
    DESCRIPTION = "Ideogram 4.6 picture network at 3 bits (4.2 GB instead of 9.6 GB), made from the int8 file on first use."

    def load(self, unet_name):
        src = folder_paths.get_full_path_or_raise("diffusion_models", unet_name)
        return (comfy.sd.load_diffusion_model(slim_copy(src, "_cf_w3a8.safetensors", convert_picture_network)),)


class CreativeFieldSlimH3Image:
    """Loads MiniMax H3 Image's picture network with 4-bit weights, built once from the official int8 file next to it
    (LATER-3744). The int8 file stays: it is the source, and the way back is to load it with UNETLoader again."""

    @classmethod
    def INPUT_TYPES(cls):
        names = [n for n in folder_paths.get_filename_list("diffusion_models") if "minimax_h3_image" in n.lower() and n.lower().endswith("int8_convrot.safetensors")]
        return {"required": {"unet_name": (names or ["minimax_h3_image_pruned_int8_convrot.safetensors"],
                                           {"tooltip": "MiniMax H3 Image's int8 picture network; the 4-bit copy is made beside it once."})}}

    RETURN_TYPES = ("MODEL",)
    FUNCTION = "load"
    CATEGORY = "CreativeField"
    DESCRIPTION = "MiniMax H3 Image picture network at 4 bits (12.6 GB instead of 21.0 GB), made from the int8 file on first use."

    def load(self, unet_name):
        src = folder_paths.get_full_path_or_raise("diffusion_models", unet_name)
        dest = slim_copy(src, "_cf_w4a8.safetensors", lambda s, d: convert_picture_network(s, d, "h3_w4a8"))
        return (comfy.sd.load_diffusion_model(dest),)


def slim_copy(src: str, suffix: str, build) -> str:
    """The smaller copy beside an int8 file, built once (and again when the int8 file is newer)."""
    dest = os.path.join(os.path.dirname(src), os.path.splitext(os.path.basename(src))[0] + suffix)
    if not os.path.isfile(dest) or os.path.getmtime(dest) < os.path.getmtime(src):
        logging.info("CreativeField Slim: building %s once from %s", os.path.basename(dest), os.path.basename(src))
        build(src, dest)
    return dest


class CreativeFieldIdeogramSlimTextEncoder:
    """Loads Ideogram's 8B text model with 4-bit weights, built once from the int8 file next to it. Use it with the
    normal CLIP Text Encode node."""

    @classmethod
    def INPUT_TYPES(cls):
        names = [n for n in folder_paths.get_filename_list("text_encoders") if "qwen3vl_8b" in n.lower() and n.lower().endswith("int8_convrot.safetensors")]
        return {"required": {"clip_name": (names or ["qwen3vl_8b_int8_convrot.safetensors"],
                                           {"tooltip": "Ideogram's int8 text model; the 4-bit copy is made beside it once."})}}

    RETURN_TYPES = ("CLIP",)
    FUNCTION = "load"
    CATEGORY = "CreativeField"
    DESCRIPTION = "Ideogram 4.6 text model at 4 bits (6.0 GB instead of 9.4 GB), made from the int8 file on first use."

    def load(self, clip_name):
        src = folder_paths.get_full_path_or_raise("text_encoders", clip_name)
        dest = slim_copy(src, "_cf_w4a8.safetensors", convert_text_model)
        return (comfy.sd.load_clip(ckpt_paths=[dest], embedding_directory=folder_paths.get_folder_paths("embeddings"),
                                   clip_type=comfy.sd.CLIPType.IDEOGRAM4),)


class CreativeFieldIdeogramLightText(CreativeFieldIdeogramSlimTextEncoder):
    """The same node under its name before the rename to CreativeField Slim (2026-12-12), so saved workflows still load.
    Hidden from the node menu."""

    DEPRECATED = True


NODE_CLASS_MAPPINGS = {"CreativeFieldIdeogramSlimText": CreativeFieldIdeogramSlimText,
                       "CreativeFieldIdeogramSlimModel": CreativeFieldIdeogramSlimModel,
                       "CreativeFieldIdeogramSlimTextEncoder": CreativeFieldIdeogramSlimTextEncoder,
                       "CreativeFieldIdeogramLightText": CreativeFieldIdeogramLightText,
                       "CreativeFieldSlimH3Image": CreativeFieldSlimH3Image}
NODE_DISPLAY_NAME_MAPPINGS = {"CreativeFieldIdeogramSlimText": "CreativeField Ideogram small reader (older)",
                              "CreativeFieldIdeogramSlimModel": "CreativeField Slim: Ideogram picture network (3 bit)",
                              "CreativeFieldIdeogramSlimTextEncoder": "CreativeField Slim: Ideogram text model (4 bit)",
                              "CreativeFieldIdeogramLightText": "CreativeField Slim: Ideogram text model (old name)",
                              "CreativeFieldSlimH3Image": "CreativeField Slim: MiniMax H3 Image picture network (4 bit)"}
