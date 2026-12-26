"""Local-only LoopHR checkpoint adapters. No remote code or implicit downloads."""

import math

import torch

from .guidance import default_stages
from .model import LoopedMMDiT

SIZES = (2, 4, 6, 8, 12, 16)
PROMPT_LENGTH = 256


def stages_for(height, width, megapixels):
    """Use the original field of view throughout. Never shrink a large source to a first rung."""
    if megapixels not in SIZES or min(height, width) < 2:
        raise ValueError("Choose a supported size and a larger source picture.")
    pixels = height * width
    if megapixels * 1024**2 < 1.5 * pixels:
        raise ValueError("Choose a larger size to enlarge this picture.")

    def shape(mp):
        scale = math.sqrt(mp * 1024**2 / pixels)
        return tuple(round(side * scale) for side in (height, width))

    target = shape(megapixels)
    if min(target) < 512:
        raise ValueError("This format is too narrow. Choose a larger size or crop the picture first.")
    sizes = [target]
    if megapixels > 4 and pixels < 4 * 1024**2 and min(shape(4)) >= 512:
        sizes.insert(0, shape(4))
    # A rounded side can differ by half a pixel. Fit without inventing a border.
    return default_stages(sizes, fit_mode="stretch", t_start=0.8, tile_batch_size=2)


def load_denoiser(checkpoint, device, dtype):
    weights = torch.load(checkpoint, map_location="cpu", weights_only=True)
    cfg = weights["config"]
    if (cfg["image_size"], cfg["patch_size"], cfg["prompt_length"], cfg["text_encoder"]) != (
        512, 16, PROMPT_LENGTH, "google/flan-t5-large"
    ):
        raise ValueError("Reinstall the Looped-DiT B/16 checkpoint.")
    model = LoopedMMDiT(patch_size=16, use_xsa=True)
    model.load_state_dict(weights["ema"], strict=True)
    return model.to(device=device, dtype=dtype).eval().requires_grad_(False)


def tokenize(spiece, prompt):
    # FLAN-T5 uses a SentencePiece vocabulary, one EOS and right padding.
    # Load its published vocabulary directly, independent of Transformers' tokenizer defaults.
    import sentencepiece

    tokenizer = sentencepiece.SentencePieceProcessor(model_file=spiece)
    tokens = tokenizer.encode(prompt.strip())[:PROMPT_LENGTH - 1] + [tokenizer.eos_id()]
    ids = torch.zeros((1, PROMPT_LENGTH), dtype=torch.long)
    mask = torch.zeros_like(ids)
    ids[0, :len(tokens)] = torch.tensor(tokens)
    mask[0, :len(tokens)] = 1
    return ids, mask


def encode(files, prompt, device):
    from transformers import T5Config, T5EncoderModel
    from safetensors import safe_open

    ids, mask = tokenize(files("flan-t5-large/spiece.model"), prompt)
    config = T5Config.from_json_file(files("flan-t5-large/config.json"))
    # The publisher ships a complete encoder-decoder. Map only the encoder.
    with safe_open(files("flan-t5-large/model.safetensors"), framework="pt", device="cpu") as sf:
        weights = {key: sf.get_tensor(key) for key in sf.keys() if key.startswith("encoder.")}
        weights["shared.weight"] = sf.get_tensor("shared.weight")
        weights["encoder.embed_tokens.weight"] = weights["shared.weight"]
    encoder = T5EncoderModel(config)
    encoder.load_state_dict(weights, strict=True)
    encoder = encoder.eval().requires_grad_(False).to(device)
    result = encoder(input_ids=ids.to(device), attention_mask=mask.to(device)).last_hidden_state
    # ComfyUI may cache the result of this node. Keep only the small CPU tensors.
    return result.cpu(), mask
