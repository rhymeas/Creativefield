# Style LoRA (Z-Image Turbo)

Authored by CreativeField. Up to 30 pictures of one style (fewer are repeated to fill the 30 inputs) are scaled to 384 px and turned into a training set
(`MakeTrainingDataset`, caption "cfstyle"); `TrainLoraNode` trains a rank-8 LoRA on Z-Image Turbo loaded in fp8 (bypass
mode, gradient checkpointing depth 3, offloading, so it fits beside other workers on a 24 GB card); `LoraModelLoader`
applies it at once and the Z-Image Turbo sampler makes the picture from "cfstyle, <prompt>". `SaveLoRA` keeps the
file: for a saved style under `output/loras/creativefield-style-<key>_00001_.safetensors` (control `style_key`, a key the
app makes, checked by `src/capabilities/style-lora.ts`), otherwise under `loras/creativefield/`. The trained style is
reused by [Style LoRA, trained](../style-lora-trained-z-image/README.md) without training again.

Sources: ComfyUI core training nodes (comfy_extras/nodes_train.py, GPL-3.0); generation part after the Comfy-Org
Z-Image Turbo template (MIT). No custom nodes, no new models.
