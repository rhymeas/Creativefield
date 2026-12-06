# Smooth motion, 90 Hz (RTX)

Local finishing pack for NVIDIA RTX Video Frame Generation. It reads a project
video, generates intermediate frames on TensorRT/Optical Flow hardware (2x or 4x,
reaching 96 fps from a 24 fps clip), and rebuilds the clip with source audio kept.

## Bindings

- Source clip: `LoadVideo.file` (node 1).
- Multiplier: `RTXVideoFrameGeneration.generation_type.multiplier` (node 3), 2 or 4.
- Mode: `RTXVideoFrameGeneration.mode` (node 3), `LOW`, `MEDIUM`, or `HIGH`.
- Output FPS: `CreateVideo.fps` (node 4), computed from source FPS × multiplier via `fpsFromSource`.
- Runs after upscaling (`order: 30` vs upscale `order: 20`) so clean de-shimmered frames are interpolated once at the end.

## Install

Apache-2.0 (`ComfyUI_Nvidia_VFX_Nodes` at commit `38d790d`) plus external `nvidia-vfx` runtime wheel (`nvidia-vfx 0.2.0.0`, see [docs/NVIDIA-VFX.md](../../docs/NVIDIA-VFX.md)).
