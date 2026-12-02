# Part grid (SAM 3.1)

Authored by CreativeField for the canvas material drop. `CreativeFieldPartGrid` (scripts/part-grid) runs
ComfyUI core's SAM 3.1 image encoder once, then its mask decoder on a 24 x 24 grid of single-point prompts in batches,
three mask levels per point. Weak masks are dropped (predicted IoU, stability), near duplicates merged by IoU, and up
to 24 parts are packed smallest first as bits into one 512 x 512 PNG (mask k = bit k % 8 of channel k // 8). The
canvas reads it once per picture into a Uint32 array, so the part under the pointer is one lookup while dragging.

The canvas's fast path is the pack's sidecar (scripts/part-grid/sidecar.py): its own process with its own SAM 3.1 on
127.0.0.1:8199, started by the pack with ComfyUI (the pack answers GET /creativefield/part-grid/where). It reads a picture
in about 0.4 s and keeps its encoding, so a resting pointer gets SAM's three precise levels at that point in about
0.07 s. It gives the GPU back after three idle minutes. No model work runs inside ComfyUI's server: an earlier route
there collided with ComfyUI's own model unloading and stopped its job thread. This queued workflow is the fallback.

Sources: ComfyUI core SAM 3 (GPL-3.0); the point-grid method of Meta's Segment Anything automatic mask generator;
the SAM 3.1 checkpoint (Meta SAM License) already used by sam3-image-segment. No new models.
