"""CreativeField's reference-image LoopHR nodes. All weights are managed by Install."""

import logging
import os

import torch
import comfy.model_management as mm
import comfy.utils
import folder_paths

from . import guidance, model
from .runtime import SIZES, encode, load_denoiser, stages_for
from .sampler import loophr_from_image

if "loophr" not in folder_paths.folder_names_and_paths:
    folder_paths.folder_names_and_paths["loophr"] = (
        [os.path.join(folder_paths.models_dir, "loophr")], {".pt", ".safetensors", ".model", ".json"}
    )


def local_file(name):
    return folder_paths.get_full_path_or_raise("loophr", name)


def gpu(required_gib):
    mm.throw_exception_if_processing_interrupted()
    device = mm.get_torch_device()
    if device.type != "cuda":
        raise RuntimeError("LoopHR needs a CUDA graphics card. Choose another upscaler on this computer.")
    mm.free_memory(required_gib * 1024**3, device)
    return device


class LoopHRText:
    CATEGORY = "CreativeField/Upscale"
    FUNCTION = "read"
    RETURN_TYPES = ("CF_LOOPHR_TEXT",)

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"reader": (["flan-t5-large"],), "prompt": ("STRING", {"multiline": True})}}

    @torch.inference_mode()
    def read(self, reader, prompt):
        device = gpu(4)
        try:
            return (encode(local_file, prompt, device),)
        finally:
            mm.soft_empty_cache()


class LoopHR:
    CATEGORY = "CreativeField/Upscale"
    FUNCTION = "refine"
    RETURN_TYPES = ("IMAGE",)

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "image": ("IMAGE",),
            "conditioning": ("CF_LOOPHR_TEXT",),
            "megapixels": ("INT", {"default": 4, "min": 2, "max": 16, "step": 2}),
            "seed": ("INT", {"default": 42, "min": 0, "max": 2147483647}),
            "skip_flat": ("BOOLEAN", {"default": True}),
        }}

    @torch.inference_mode()
    def refine(self, image, conditioning, megapixels, seed, skip_flat):
        if image.shape[0] != 1:
            raise ValueError("Choose a single still picture for LoopHR.")
        stages = stages_for(image.shape[1], image.shape[2], megapixels)
        progress = comfy.utils.ProgressBar(sum(stage.steps for stage in stages))
        device = gpu(6 + megapixels // 3)
        dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float32
        try:
            output, stats = self.sample(image, conditioning, stages, device, dtype, seed, skip_flat, progress)
            logging.info("LoopHR stages (height, width, skipped / total, elapsed s): %s", [
                (s["shape"], s["skipped"], s["total_tiles"], s["seconds"]) for s in stats
            ])
            return (output,)
        finally:
            guidance._WINDOW_CACHE.clear()
            model._ROPE_CACHE.clear()
            mm.soft_empty_cache()

    @staticmethod
    def sample(image, conditioning, stages, device, dtype, seed, skip_flat, progress):
        denoiser = load_denoiser(local_file("looped-dit-b16.pt"), device, dtype)
        text, mask = conditioning
        result = loophr_from_image(
            denoiser, text.to(device=device, dtype=dtype), mask.to(device),
            image[..., :3].movedim(-1, 1) * 2 - 1, stages=stages,
            generator=torch.Generator(device=device).manual_seed(seed),
            skip_flat=skip_flat, check=mm.throw_exception_if_processing_interrupted,
            advance=lambda: progress.update(1),
        )
        output = result.image.movedim(1, -1).float().cpu()
        if not torch.isfinite(output).all():
            raise RuntimeError("LoopHR produced invalid pixels. Try a smaller size.")
        return (output + 1) / 2, result.info["stages"]


NODE_CLASS_MAPPINGS = {"CreativeFieldLoopHRText": LoopHRText, "CreativeFieldLoopHR": LoopHR}
