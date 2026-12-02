# Style LoRA, trained (Z-Image Turbo)

Authored by CreativeField. The second half of [Style LoRA](../style-lora-z-image/README.md): a saved style
trains its LoRA once there; this workflow loads that file (`LoraLoaderModelOnly`) and makes the picture from
"cfstyle, <prompt>" with the same Z-Image Turbo sampler, so later pictures in the style skip the training.

The LoRA is named by the app (`src/capabilities/style-lora.ts`: `creativefield-style-<key>_00001_.safetensors`); the
local ComfyUI lists `output/loras` as a LoRA folder through `extra_model_paths.yaml`. The workflow is `appOnly`: the
Canvas Style block starts it for a trained saved style; it is never offered in a model picker.

Sources: ComfyUI core nodes (GPL-3.0); generation part after the Comfy-Org Z-Image Turbo template (MIT). No custom
nodes, no new models.
