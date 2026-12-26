"""I716-STD. Local model assets only. No persistent hooks on the shared UNet."""
import hashlib
import logging
import os

import comfy.patcher_extension
import folder_paths
from safetensors.torch import load_file

SHA = "4c6399acce9a9b05ccd32b398035167cfc3888c5322d24db61e818cf3d93c6af"


def adapter():
    return folder_paths.get_full_path("ideogram_slim", os.path.join("i716", "adapter.safetensors"))


class CreativeFieldIdeogramStart:
    RETURN_TYPES = ("MODEL",)
    FUNCTION = "apply"
    CATEGORY = "CreativeField/Ideogram"

    @classmethod
    def INPUT_TYPES(cls):
        ready = (adapter() and folder_paths.get_full_path("diffusion_models", "ideogram46_s65_w4g256.safetensors")
                 and folder_paths.get_full_path("text_encoders", "ideogram46_s33_textonly_w4a8.safetensors"))
        return {"required": {"model": ("MODEL",), "profile": (["I716-STD"] if ready else [],)}}

    def apply(self, model, profile):
        path = adapter()
        if profile != "I716-STD" or not path:
            raise ValueError("Missing Ideogram I716 adapter")
        with open(path, "rb") as f:
            if hashlib.sha256(f.read()).hexdigest() != SHA:
                raise ValueError("Unexpected Ideogram I716 adapter")
        state = load_file(path)
        m = model.clone()

        def correct(module, inputs, output):
            u, v, bias = (state[k].to(output.device).float() for k in "uvb")
            logging.info("I716-STD rank 24 applied at block 0")
            return (output.float() + ((output.float() @ u) @ v) + bias).to(output.dtype)

        def call(executor, x, t, *args, **kwargs):
            if abs(float(t.flatten()[0]) - 0.9998766183853149) > 1e-5:
                return executor(x, t, *args, **kwargs)
            hook = executor.class_obj.diffusion_model.layers[0].register_forward_hook(correct)
            try:
                return executor(x, t, *args, **kwargs)
            finally:
                hook.remove()

        m.add_wrapper_with_key(comfy.patcher_extension.WrappersMP.APPLY_MODEL, "ideogram_i716", call)
        return (m,)
