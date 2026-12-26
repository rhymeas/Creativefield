# Adapted from wertz6969/MOSSFET, Apache-2.0 (see LICENSE.txt).
# https://huggingface.co/wertz6969/MOSSFET/blob/30755bde023fbbbe19dc7dd960628d15643a2df5/comfyui_mossfet.py
# CreativeField: separate node ID and fixed v2 filename to coexist with upstream.
import logging
import re
from pathlib import Path

import comfy.sd
import comfy.utils
import folder_paths
from comfy import diffusers_convert, model_management
from comfy.ldm.modules.diffusionmodules.model import ResnetBlock
from comfy_api.latest import ComfyExtension, io
from torch import nn

_LOG = logging.getLogger("MOSSFET")
_RESNET = re.compile(r"decoder\.up_blocks\.([0-3])\.resnets\.(0|[1-9][0-9]*)\.(.+)")
_BASE_DEPTH = 3
# Both releases have at least these depths. A missing final block leaves no gap in the indices.
_MIN_DEPTHS = (23, 13, 9, 5)


class _ResnetTail(nn.ModuleList):
    """Run the last stock block and every added block before the upsampler."""

    @property
    def out_channels(self):
        return self[-1].out_channels

    def forward(self, x, *args, **kwargs):
        for block in self:
            x = block(x, *args, **kwargs)
        return x


def _split_weights(sd):
    base = {}
    extra = [{} for _ in _MIN_DEPTHS]
    indices = [set() for _ in extra]
    for key, tensor in sd.items():
        match = _RESNET.fullmatch(key)
        if match:
            stage, block = map(int, match.group(1, 2))
            indices[stage].add(block)
            if block >= _BASE_DEPTH:
                extra[stage][f"{block - _BASE_DEPTH}.{match[3]}"] = tensor
                continue
        base[key] = tensor

    depths = [len(ids) for ids in indices]
    for stage, ids in enumerate(indices):
        if ids != set(range(len(ids))) or len(ids) < _MIN_DEPTHS[stage]:
            raise ValueError(
                f"Expected a complete MOSSFET VAE with at least {_MIN_DEPTHS} residual blocks "
                f"per stage. Found {depths}. Check stage {stage} or select mossfet_v2.safetensors."
            )
    converted = diffusers_convert.convert_vae_state_dict(base)
    required = {
        "bn.running_mean",
        "bn.running_var",
        "decoder.conv_in.weight",
        "post_quant_conv.weight",
    }
    if len(converted) != len(base) or not required.issubset(converted):
        raise ValueError("Expected a complete MOSSFET FLUX.2 VAE in Diffusers format.")
    return converted, extra, depths


def _load_vae(path):
    sd = comfy.utils.load_torch_file(path)
    base, extra, depths = _split_weights(sd)
    # Keep ComfyUI's FLUX.2 packing, normalization, tiling and device management.
    vae = comfy.sd.VAE(sd=base)
    vae.throw_exception_if_invalid()
    expected = vae.get_sd().keys()
    if expected != base.keys():
        raise ValueError(
            f"Incomplete MOSSFET VAE. Missing {sorted(expected - base.keys())}, "
            f"unexpected {sorted(base.keys() - expected)}."
        )

    # ComfyUI numbers the stages backwards. Its regular decoder loops over a
    # fixed three slots, so simply appending modules to level.block skips them.
    levels = reversed(vae.first_stage_model.decoder.up)
    for level, state, depth in zip(levels, extra, depths, strict=True):
        if len(level.block) != _BASE_DEPTH:
            raise ValueError("Unexpected FLUX.2 decoder layout in ComfyUI.")
        last = level.block[-1]
        blocks = nn.ModuleList(
            ResnetBlock(in_channels=last.out_channels, temb_channels=0, fused_norm=last.fused_norm)
            for _ in range(depth - _BASE_DEPTH)
        ).to(vae.vae_dtype)
        model_management.archive_model_dtypes(blocks)
        blocks.load_state_dict(state, strict=True, assign=vae.patcher.is_dynamic())
        level.block[-1] = _ResnetTail([last, *blocks]).eval()

    vae.size = vae.patcher.size = model_management.module_size(vae.first_stage_model)
    vae.patcher.cached_patcher_init = (_reload_patcher, (path,))
    _LOG.info(
        "MOSSFET loaded %d tensors and %d decoder residual blocks across the upsampling stages %s",
        len(sd),
        sum(depths),
        depths,
    )
    return vae


def _reload_patcher(path, disable_dynamic=False):
    return _load_vae(path).patcher


class MOSSFETVAELoader(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        files = [name for name in folder_paths.get_filename_list("vae") if name == "mossfet_v2.safetensors"]
        return io.Schema(
            node_id="CreativeFieldMOSSFETV2",
            display_name="CreativeField MOSSFET v2",
            category="model/loaders",
            description="Load the full MOSSFET decoder for MOSS-Image and FLUX.2 latents.",
            inputs=[io.Combo.Input("vae_name", options=files, tooltip="Select MOSSFET v2.")],
            outputs=[io.Vae.Output()],
        )

    @classmethod
    def execute(cls, vae_name):
        if vae_name != "mossfet_v2.safetensors":
            raise ValueError("Select mossfet_v2.safetensors.")
        path = folder_paths.get_full_path_or_raise("vae", vae_name)
        return io.NodeOutput(_load_vae(path))


class MOSSFETExtension(ComfyExtension):
    async def get_node_list(self):
        return [MOSSFETVAELoader]


async def comfy_entrypoint():
    return MOSSFETExtension()
