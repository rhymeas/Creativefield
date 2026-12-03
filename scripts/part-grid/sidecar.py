"""CreativeField Part Grid sidecar (2026-12-01,): the canvas material drop's fast path, in its own process.

Inside ComfyUI a second thread doing model work killed ComfyUI's job thread (its model management is not made for two
threads). This process loads its own SAM 3.1 with ComfyUI's code and answers over HTTP on 127.0.0.1 only:
  POST /part-grid  picture bytes in, every part packed as bits in a 512 x 512 PNG out (header X-Part-Key: SHA-1 of the
                   bytes); the picture's encoding is kept (last 8) so points cost one decoder pass
  POST /point      {"key", "x", "y"} (0..1): SAM's three levels at that point, 1024 x 1024, packed the same way;
                   404 when that picture's encoding is gone
  POST /warm       stage SAM 3.1 on the GPU (a carry started, an edit finished)
  GET  /health
One worker thread does all model work. After `--idle` seconds unused, SAM 3.1 and the kept encodings leave the GPU so
renders get the memory back; after `--release` seconds, or sooner when Windows commit runs out, SAM 3.1 leaves RAM too
(grid.rest_step) and the next part read loads it again. Started by the node pack (creativefield-part-grid) with ComfyUI's own python:
  python -s sidecar.py --comfy <ComfyUI folder> --port 8199
"""
import argparse
import asyncio
import gc
import hashlib
import importlib.util
import io
import logging
import os
import sys
import threading
import time
from collections import OrderedDict

options = argparse.ArgumentParser()
options.add_argument("--comfy", required=True)
options.add_argument("--port", type=int, default=8199)
options.add_argument("--idle", type=float, default=180.0)
options.add_argument("--release", type=float, default=600.0)
cli = options.parse_args()
sys.argv = [sys.argv[0]]  # ComfyUI's own argument parser must see none of ours
sys.path.insert(0, cli.comfy)
os.chdir(cli.comfy)

import numpy as np  # noqa: E402
import torch  # noqa: E402
from PIL import Image  # noqa: E402
from aiohttp import web  # noqa: E402
import comfy.model_management  # noqa: E402
import comfy.sd  # noqa: E402
import folder_paths  # noqa: E402

spec = importlib.util.spec_from_file_location("creativefield_part_grid", os.path.join(os.path.dirname(os.path.abspath(__file__)), "__init__.py"))
grid = importlib.util.module_from_spec(spec)
spec.loader.exec_module(grid)

CHECKPOINT = "sam3.1_multiplex_fp16.safetensors"
KEEP = 8
KEEP_RAM = 4      # pictures kept in RAM while SAM 3.1 is off the GPU
logging.basicConfig(level=logging.INFO, format="[part-grid sidecar] %(message)s")
state = {"model": None, "used": time.time(), "warm": False, "on_gpu": False}
encodings = OrderedDict()
# The prompt encoder and mask decoder every kept picture answers points with (grid.keep_light): a few MB that stay
# when SAM 3.1 leaves the GPU, so a point on a picture already read never waits for the image encoder.
light = {}
lock = threading.Lock()


def model():
    if state["model"] is None:
        path = folder_paths.get_full_path_or_raise("checkpoints", CHECKPOINT)
        state["model"] = comfy.sd.load_checkpoint_guess_config(path, output_vae=False, output_clip=False, embedding_directory=folder_paths.get_folder_paths("embeddings"))[0]
    return state["model"]


def png_of(packed):
    raw = (255.0 * packed[0]).numpy().astype(np.uint8)  # the same truncation ComfyUI's SaveImage applies
    out = io.BytesIO()
    Image.fromarray(raw, "RGB").save(out, format="PNG", compress_level=1)  # RGB, no alpha, no colour profile
    return out.getvalue()


def read_parts(data, side, extra):
    with lock:
        state["used"] = time.time()
        picture = np.asarray(Image.open(io.BytesIO(data)).convert("RGB"), dtype=np.float32) / 255.0
        enc = {}
        packed = grid.CreativeFieldPartGrid().run(model(), torch.from_numpy(picture)[None], side, extra, keep=enc)[0]
        state["on_gpu"] = True
        key = hashlib.sha1(data).hexdigest()
        encodings[key] = grid.keep_light(enc, light)
        encodings.move_to_end(key)
        while len(encodings) > KEEP:
            encodings.popitem(last=False)
        return png_of(packed.cpu()), key


def read_point(key, x, y):
    with lock:
        state["used"] = time.time()
        enc = encodings.get(key)
        if enc is None:
            return None
        encodings.move_to_end(key)
        # Kept in RAM while a render had the card: only this picture's tensors and the small decoder come back.
        grid.ready_for_point(enc, light)
        state["on_gpu"] = True
        return png_of(grid.pack_bits(grid.point_parts(enc, x, y)).cpu())


def warm():
    """Stage SAM 3.1 ahead of a read; not while a render holds the card (False then)."""
    with lock:
        loaded = state["model"] is not None and state["model"] in comfy.model_management.loaded_models()
        if not loaded and free_gb() < ROOM_GB:
            return False
        state["used"] = time.time()
        m = model()
        if m not in comfy.model_management.loaded_models():
            comfy.model_management.load_models_gpu([m], force_full_load=True)
        if not state["warm"]:
            grid.CreativeFieldPartGrid().run(m, torch.zeros(1, 64, 64, 3), 4, 0)
            state["warm"] = True
        state["on_gpu"] = True
        return True


# A render needs the card (2026-12-03: a MiniMax H3 Image edit stages 20 GB and waited 11 minutes at "Model
# Initializing" while SAM 3.1 sat here): below SHORT free, SAM leaves the GPU once unused for BUSY seconds, and a warm-up
# does not stage it below ROOM free (the first real read loads it).
SHORT_GB, ROOM_GB, BUSY_S = 3.0, 6.0, 20.0


def free_gb():
    try:
        return torch.cuda.mem_get_info()[0] / 2**30
    except Exception:  # no CUDA: nothing to share
        return float("inf")


def rest_step():
    loaded, on_gpu = state["model"] is not None, state["on_gpu"]
    return grid.rest_step(time.time() - state["used"], loaded, on_gpu, free_gb() if loaded and on_gpu else float("inf"),
                          grid.commit_free_share() if loaded else None, cli.idle, cli.release, BUSY_S, SHORT_GB)


def rest():
    """Give the GPU back after `--idle` seconds unused, or sooner when a render runs short of memory; give RAM back after
    `--release` seconds, or sooner when Windows commit runs out."""
    while True:
        time.sleep(5)
        if rest_step() == "keep":
            continue
        with lock:
            step = rest_step()
            if step == "keep":
                continue
            # The pictures already read stay, in RAM (the latest KEEP_RAM, about 64 MB each): their points are answered
            # again without the image encoder.
            while len(encodings) > KEEP_RAM:
                encodings.popitem(last=False)
            for enc in encodings.values():
                grid.place_encoding(enc, "cpu")
            grid.place_light(light, "cpu")
            comfy.model_management.unload_all_models()
            comfy.model_management.soft_empty_cache()
            state["on_gpu"] = False
            kept = (len(encodings), sum(grid.encoding_mb(e) for e in encodings.values()))
            if step == "release":
                state["model"], state["warm"] = None, False
                gc.collect()
                comfy.model_management.soft_empty_cache()
                # Measured 2026-12-03: 10.8 GB committed after a read, 6.5 GB off the GPU, 4.7 GB released; the rest is the CUDA
                # runtime, which stays until the process ends.
                logging.info("idle: SAM 3.1 left RAM (reloads on the next part read); %d pictures kept (%.0f MB)", *kept)
            else:
                logging.info("idle: SAM 3.1 left the GPU; %d pictures kept in RAM (%.0f MB)", *kept)


async def run_in_worker(fn, *args):
    return await asyncio.get_running_loop().run_in_executor(executor, fn, *args)


async def part_grid(request):
    data = await request.read()
    if not data or len(data) > 40 * 1024 * 1024:
        return web.json_response({"error": "picture missing or too large"}, status=400)
    side = max(4, min(32, int(request.query.get("points_per_side", 16))))
    extra = max(0, min(256, int(request.query.get("extra_points", 64))))
    png, key = await run_in_worker(read_parts, data, side, extra)
    return web.Response(body=png, content_type="image/png", headers={"X-Part-Key": key})


async def point(request):
    body = await request.json()
    key, x, y = str(body.get("key", "")), float(body.get("x", -1)), float(body.get("y", -1))
    if not (0 <= x < 1 and 0 <= y < 1) or len(key) != 40:
        return web.json_response({"error": "bad point"}, status=400)
    png = await run_in_worker(read_point, key, x, y)
    if png is None:
        return web.json_response({"error": "unknown picture"}, status=404)
    return web.Response(body=png, content_type="image/png")


async def warm_route(_request):
    staged = await run_in_worker(warm)
    return web.json_response({"warm": staged}, status=200 if staged else 202)


async def health(_request):
    gpu_mb = torch.cuda.memory_allocated() / 2**20 if torch.cuda.is_available() else 0
    return web.json_response({"ok": True, "loaded": state["model"] is not None, "kept": len(encodings), "on_gpu": state["on_gpu"], "gpu_mb": round(gpu_mb)})


@web.middleware
async def failures(request, handler):
    try:
        return await handler(request)
    except web.HTTPException:
        raise
    except Exception as error:  # a bad picture or a missing checkpoint: the caller falls back to the queued workflow
        logging.warning("%s failed: %s", request.path, error)
        return web.json_response({"error": "failed"}, status=500)


if __name__ == "__main__":
    from concurrent.futures import ThreadPoolExecutor
    executor = ThreadPoolExecutor(max_workers=1)  # one thread for all model work
    threading.Thread(target=rest, daemon=True).start()
    app = web.Application(middlewares=[failures], client_max_size=48 * 1024 * 1024)
    app.add_routes([web.post("/part-grid", part_grid), web.post("/point", point), web.post("/warm", warm_route), web.get("/health", health)])
    web.run_app(app, host="127.0.0.1", port=cli.port, print=None)
