"""CreativeField Part Grid sidecar (2026-12-01,): the canvas material drop's fast path, in its own process.

Inside ComfyUI a second thread doing model work killed ComfyUI's job thread (its model management is not made for two
threads). When SAM 2.1 ONNX weights exist under `<comfy>/models/sams/sam2.1-hiera-*-onnx`, this process uses
ONNX Runtime with CPU encoding and optional CUDA grid decoding, using the same semantic feature seeds.
Otherwise it falls back to slimmed PyTorch SAM 3.1. Answers over HTTP on 127.0.0.1 only:
  POST /part-grid  picture bytes in, every part packed as bits in a 512 x 512 PNG out (header X-Part-Key: SHA-1 of the
                   bytes); the picture's encoding is kept so points cost one decoder pass
  POST /point      {"key", "x", "y"} (0..1): SAM's three levels at that point, 1024 x 1024, packed the same way;
                   404 when that picture's encoding is gone
  POST /warm       stage the part finder (ONNX sessions or SAM 3.1 on GPU)
  GET  /health
  POST /analyze    the analysis service (analyzers.py,): picture or clip bytes in, ?analyzers=face&width=640
                   &points=eyes&smooth=2, JSON out (one result per frame, full-size pixels); 404 names absent analyzers
  GET  /analyze    which analyzers exist, are ready (their ONNX files are there) and are loaded
  POST /concepts   picture bytes in, ?prompts=person|wheel&threshold=0.4: each word's instance masks (concepts.py,);
                   404 when the word-search helper is not installed here
  POST /quick/matte picture bytes in, the picture with BiRefNet's soft edges as alpha out (quick_edit.py,)
  POST /quick/fill  multipart "picture" and "mask" in, LaMa's fill of the mask's white out; both answer 503 while the
                   warm helper starts (the caller then runs its queued workflow), 404 when neither model is installed
  POST /quick/warm  start that helper ahead of the first question
"""
import argparse
import asyncio
import ctypes
import errno
import gc
import hashlib
import importlib.util
import io
import json
import logging
import re
import os
import sys
import threading
import time
from collections import OrderedDict

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

# ComfyUI may pass its cudaMallocAsync setting to this separate process.
# Captured selector buffers must also be safe to free outside capture on idle.
# Leave the parent, other allocator options and non-CUDA machines alone.
if sys.platform == "win32":
    for setting in ("PYTORCH_ALLOC_CONF", "PYTORCH_CUDA_ALLOC_CONF"):
        if setting in os.environ:
            os.environ[setting] = re.sub(
                r"\bbackend\s*:\s*cudaMallocAsync\b", "backend:native", os.environ[setting]
            )

import numpy as np  # noqa: E402
from PIL import Image, UnidentifiedImageError  # noqa: E402
from aiohttp import web  # noqa: E402

def _use_private_runtime():
    # Only this subprocess may see the CUDA wheel. ComfyUI keeps its own
    # onnxruntime. A missing package, stale stamp or failed import stays CPU.
    try:
        with open(os.path.join(_HERE, ".creativefield-pack.json"), encoding="utf-8") as stamp:
            pin = json.load(stamp).get("cudaRuntime")
        if not isinstance(pin, str) or not re.fullmatch(r"onnxruntime-gpu==\d+\.\d+\.\d+", pin):
            return
        folder = os.path.join(_HERE + ".cuda.disabled", sys.implementation.cache_tag + "-" + pin)
        if not os.path.isfile(os.path.join(folder, "onnxruntime", "__init__.py")):
            return
    except (OSError, ValueError, AttributeError):
        return
    sys.path.insert(0, folder)
    try:
        import onnxruntime  # noqa: F401
    except Exception as exc:
        logging.warning("Private selector runtime unavailable, using worker runtime: %s", exc)
        for name in tuple(sys.modules):
            if name == "onnxruntime" or name.startswith("onnxruntime."):
                sys.modules.pop(name, None)
    finally:
        sys.path.remove(folder)


_use_private_runtime()
import onnx_engine  # noqa: E402
import analyzers  # noqa: E402
import concepts  # noqa: E402
import quick_edit  # noqa: E402

options = argparse.ArgumentParser()
options.add_argument("--comfy", required=True)
options.add_argument("--port", type=int, default=8199)
options.add_argument("--idle", type=float, default=None)
options.add_argument("--release", type=float, default=None)
options.add_argument("--onnx-dir", default="")
options.add_argument("--keep-alive", action="store_true", help="Keep process running after releasing weights")
cli = options.parse_args()
sys.argv = [sys.argv[0]]  # ComfyUI's own argument parser must see none of ours
logging.basicConfig(level=logging.INFO, format="[part-grid sidecar] %(message)s")

ONNX_SUB_DIR = onnx_engine.find_onnx_model_dir(cli.comfy, cli.onnx_dir or os.environ.get("CF_PART_GRID_ONNX_DIR", ""))
IDLE_S = cli.idle if cli.idle is not None else (180.0 if ONNX_SUB_DIR else 90.0)
RELEASE_S = cli.release if cli.release is not None else (1800.0 if ONNX_SUB_DIR else 240.0)

encodings = OrderedDict()
lock = threading.Lock()
_waiters_lock = threading.Lock()
_point_waiters = 0


def _enter_point_wait():
    global _point_waiters
    with _waiters_lock:
        _point_waiters += 1


def _leave_point_wait():
    global _point_waiters
    with _waiters_lock:
        _point_waiters = max(0, _point_waiters - 1)


def _yield_for_point():
    with _waiters_lock:
        waiting = _point_waiters > 0
    if waiting:
        lock.release()
        try:
            time.sleep(0.002)
        finally:
            lock.acquire()


class BusyOrMemoryError(Exception):
    """Raised when GPU or memory pressure prevents serving a part-grid request after recovery."""


class UnreadablePictureError(Exception):
    """Raised when incoming image bytes cannot be decoded as an image."""


def png_of_rgb(raw):
    out = io.BytesIO()
    Image.fromarray(raw, "RGB").save(out, format="PNG", compress_level=1)  # RGB, no alpha, no colour profile
    return out.getvalue()


def _commit_free_share(physical=False):
    if sys.platform != "win32":
        return None

    class Status(ctypes.Structure):
        _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [
            (n, ctypes.c_ulonglong)
            for n in ("total_phys", "avail_phys", "total_commit", "avail_commit", "total_virtual", "avail_virtual", "avail_extended")
        ]

    status = Status()
    status.length = ctypes.sizeof(Status)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)) or not status.total_commit:
        return None
    if physical:
        return status.avail_phys / status.total_phys if status.total_phys else None
    return status.avail_commit / status.total_commit


if ONNX_SUB_DIR:
    # ONNX SAM 2.1. Only qualified graphs can survive short idle on roomy devices.
    from preview_encoder import IdleRecovery, PreviewEncoder

    KEEP = 6
    KEEP_RAM = 3
    engine = onnx_engine.OnnxPartEngine(ONNX_SUB_DIR)
    preview = PreviewEncoder(engine)
    recovery = IdleRecovery(cli.idle is None and cli.release is None)
    state = {"used": time.time()}
    engine.accelerator = preview
    logging.info("using ONNX SAM 2.1 with optional full CUDA replay (%s)", ONNX_SUB_DIR)

    def read_parts(data, _side, _extra):
        start = time.perf_counter()
        preview.wake()
        try:
            rgb = np.asarray(Image.open(io.BytesIO(data)).convert("RGB"), dtype=np.uint8)
        except (UnidentifiedImageError, OSError, ValueError) as error:
            raise UnreadablePictureError("unreadable picture") from error
        key = hashlib.sha1(data).hexdigest()
        decoded = time.perf_counter()
        with lock:
            state["used"] = time.time()
            engine.grid_decoder.stage(engine.dec_path)
            cached_enc = encodings.get(key)
            reused = cached_enc is not None
            feats_f32 = None
            colour = engine.image_pool.submit(onnx_engine.colour_seeds, rgb) if preview.exact else None
            if cached_enc is None:
                if engine.loaded:
                    preview.stage(engine.enc_path)
                preview.prepare(data, rgb)
                cached_enc, feats_f32 = engine.encode_with_f32(rgb)
                encodings[key] = cached_enc
            encodings.move_to_end(key)
            while len(encodings) > KEEP:
                encodings.popitem(last=False)
            encoded = time.perf_counter()
            packed, enc, evals = engine.part_grid_rgb(
                rgb, enc=cached_enc, feats_f32=feats_f32, should_yield=_yield_for_point,
                colour=colour.result() if colour is not None else None,
            )
            encodings[key] = enc
            encodings.move_to_end(key)
            while len(encodings) > KEEP:
                encodings.popitem(last=False)
            logging.debug("onnx part-grid key=%s evals=%d kept=%d reused=%s", key[:8], evals, len(encodings), reused)
            out = png_of_rgb(packed)
            state["grid_ms"] = {
                "image": round((decoded-start)*1000),
                "features": round((encoded-decoded)*1000),
                "masks": round((time.perf_counter()-encoded)*1000),
            }
            return out, key

    def read_point(key, x, y):
        _enter_point_wait()
        try:
            lock.acquire()
        finally:
            _leave_point_wait()
        try:
            enc = encodings.get(key)
            if enc is None:
                return None
            state["used"] = time.time()
            encodings.move_to_end(key)
            return png_of_rgb(engine.point_parts_rgb(enc, x, y))
        finally:
            lock.release()

    def read_point_image(data, x, y):
        preview.wake()
        key = hashlib.sha1(data).hexdigest()
        _enter_point_wait()
        try:
            lock.acquire()
        finally:
            _leave_point_wait()
        try:
            state["used"] = time.time()
            enc = encodings.get(key)
            feats_f32 = None
            if enc is None:
                try:
                    rgb = np.asarray(Image.open(io.BytesIO(data)).convert("RGB"), dtype=np.uint8)
                except (UnidentifiedImageError, OSError, ValueError) as error:
                    raise UnreadablePictureError("unreadable picture") from error
                if not preview.exact:
                    preview.yield_to_pointer(data)
                enc, feats_f32 = engine.encode_with_f32(rgb)
                encodings[key] = enc
            encodings.move_to_end(key)
            while len(encodings) > KEEP:
                encodings.popitem(last=False)
            return png_of_rgb(engine.point_parts_rgb(enc, x, y, feats_f32=feats_f32)), key
        finally:
            lock.release()

    def read_box_image(data, box):
        preview.wake()
        key = hashlib.sha1(data).hexdigest()
        _enter_point_wait()
        try:
            lock.acquire()
        finally:
            _leave_point_wait()
        try:
            state["used"] = time.time()
            enc = encodings.get(key)
            feats_f32 = None
            if enc is None:
                try:
                    rgb = np.asarray(Image.open(io.BytesIO(data)).convert("RGB"), dtype=np.uint8)
                except (UnidentifiedImageError, OSError, ValueError) as error:
                    raise UnreadablePictureError("unreadable picture") from error
                enc, feats_f32 = engine.encode_with_f32(rgb)
                encodings[key] = enc
            encodings.move_to_end(key)
            while len(encodings) > KEEP:
                encodings.popitem(last=False)
            return png_of_rgb(engine.box_parts_rgb(enc, box, feats_f32=feats_f32)), key
        finally:
            lock.release()

    def warm():
        preview.wake()
        with lock:
            state["used"] = time.time()
            preview.stage_selector()
            return True

    def preload_once():
        # A managed CUDA install can pay session startup while the worker
        # comes online. No image reads. The normal idle clock still applies.
        try:
            free = _commit_free_share()
            if free is not None and free < 0.15:
                return
            if "CUDAExecutionProvider" in onnx_engine.ort.get_available_providers():
                warm()
        except Exception as error:
            logging.warning("Selector preload skipped. Will retry on demand: %s", error)

    def rest():
        while True:
            time.sleep(10)
            try:
                used = state["used"]
                unused = time.time() - used
                commit = _commit_free_share()
                tight_commit = commit is not None and commit < 0.10
                # Recheck demand after the GPU probe, which runs outside
                # the request lock. Never reload an expired model.
                if recovery.pending is not None and recovery.ready(
                    used, RELEASE_S-unused, _commit_free_share(physical=True), commit
                ):
                    with lock:
                        if (state["used"] == used and time.time()-used < RELEASE_S-30
                                and not preview.failed and not engine.grid_decoder.failed
                                and (_commit_free_share() or 0) >= 0.15
                                and (_commit_free_share(physical=True) or 0) >= 0.35):
                            logging.info("Selector pressure cleared. Restaging without an image.")
                            preview.stage_selector()
                            continue
                if engine._dec_sess is None and not encodings:
                    continue
                if unused < IDLE_S and not tight_commit:
                    continue
                with lock:
                    unused = time.time() - state["used"]
                    commit = _commit_free_share()
                    tight_commit = commit is not None and commit < 0.10
                    # An explicit --idle always means evict. The normal
                    # release deadline and pressure rules also take priority.
                    if unused < IDLE_S and not tight_commit:
                        continue
                    if (recovery.attempted == state["used"] and unused < RELEASE_S
                            and not tight_commit and (preview.loading or engine.grid_decoder.loading)):
                        # Both existing staging tickets expire after 30 seconds.
                        continue
                    parked = (cli.idle is None and unused < RELEASE_S and not tight_commit
                              and preview.park(_commit_free_share(physical=True), commit, idle_seconds=unused))
                    if not parked:
                        if unused < RELEASE_S:
                            recovery.evicted(state["used"], preview.exact)
                        preview.release()
                        engine.release_transient()
                    if unused >= RELEASE_S or tight_commit:
                        encodings.clear()
                        engine.unload()
                        logging.info("idle: ONNX sessions and encodings released (commit=%.2f)", commit or 1.0)
                    elif unused >= IDLE_S and len(encodings) > KEEP_RAM:
                        while len(encodings) > KEEP_RAM:
                            encodings.popitem(last=False)
                        gc.collect()
            except Exception as error:
                logging.warning("onnx rest loop error: %s", error)

    async def health(_request):
        return web.json_response({
            "ok": True,
            "loaded": engine.ready,
            "cpu_encoder": engine._enc_sess is not None,
            "kept": len(encodings),
            "on_gpu": engine.grid_decoder.session is not None,
            "gpu_mb": None if engine.grid_decoder.session is not None else 0,
            "backend": "onnx-sam2.1",
            "preview_ready": preview.ready,
            "exact_ready": preview.exact,
            "exact_mode": ("graph" if getattr(preview.session, "capture", None) is not None
                           else "direct" if preview.exact else None),
            "recovery_pending": recovery.pending is not None,
            "exact_runs": getattr(preview.session, "runs", 0),
            "grid_ms": state.get("grid_ms"),
            "encoder_reserved_mb": getattr(preview.session, "reserved_mb", 0),
            "prompt_replay": getattr(type(engine.grid_decoder.session), "fixed_prompts", False),
            "preview_runs": preview.runs,
            "cuda_prompts": engine.grid_decoder.completed,
            "encoder_runs": engine.encoder_runs,
            "encoder_reuses": engine.encoder_reuses,
        })

else:
    # ── Slimmed PyTorch SAM 3.1 fallback (only when ONNX weights are absent) ─────────────────────────────────────────
    os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "max_split_size_mb:64")
    sys.path.insert(0, cli.comfy)
    os.chdir(cli.comfy)

    import torch  # noqa: E402
    import comfy.model_management  # noqa: E402
    import comfy.sd  # noqa: E402
    import folder_paths  # noqa: E402

    os.environ["_CF_IS_SIDECAR"] = "1"
    spec = importlib.util.spec_from_file_location("creativefield_part_grid", os.path.join(_HERE, "__init__.py"))
    grid = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(grid)

    CHECKPOINT = "sam3.1_multiplex_fp16.safetensors"
    KEEP = 3
    KEEP_RAM = 2
    state = {"model": None, "used": time.time(), "warm": False, "on_gpu": False}
    light = {}
    SHORT_GB, ROOM_GB, BUSY_S = 3.0, 6.0, 20.0

    def model():
        if state["model"] is None:
            path = folder_paths.get_full_path_or_raise("checkpoints", CHECKPOINT)
            loaded = comfy.sd.load_checkpoint_guess_config(path, output_vae=False, output_clip=False, embedding_directory=folder_paths.get_folder_paths("embeddings"))[0]
            sam3 = getattr(loaded.model, "diffusion_model", None)
            if sam3 is not None:
                backbone = getattr(getattr(sam3, "detector", None), "backbone", None)
                if backbone is not None and "language_backbone" in backbone:
                    del backbone["language_backbone"]
                for head in ("transformer", "geometry_encoder", "segmentation_head", "dot_prod_scoring"):
                    if hasattr(sam3.detector, head):
                        setattr(sam3.detector, head, None)
                for head in ("transformer", "maskmem_backbone", "obj_ptr_proj", "interactive_obj_ptr_proj"):
                    if hasattr(sam3.tracker, head):
                        setattr(sam3.tracker, head, None)
                gc.collect()
            state["model"] = loaded
        return state["model"]

    def png_of(packed):
        return png_of_rgb((255.0 * packed[0]).numpy().astype(np.uint8))

    def _is_oom_error(error):
        if isinstance(error, torch.cuda.OutOfMemoryError):
            return True
        msg = str(error).lower()
        return isinstance(error, RuntimeError) and ("out of memory" in msg or "cuda" in msg)

    def _evict_to_cpu():
        for kept_enc in encodings.values():
            grid.place_encoding(kept_enc, "cpu")
        grid.place_light(light, "cpu")
        comfy.model_management.unload_all_models()
        state["on_gpu"] = False
        gc.collect()
        comfy.model_management.soft_empty_cache()

    def _run_with_oom_retry(fn):
        for attempt in range(2):
            # A transfer can fail halfway. The idle sweep must see that ownership too.
            state["on_gpu"] = True
            try:
                return fn()
            except Exception as error:
                if not _is_oom_error(error):
                    raise
                logging.warning("Part-grid memory pressure on attempt %d (%s)", attempt + 1, str(error))
            # Exit the exception handler before collecting. The traceback holds the failed
            # call's frames and tensors. A second failure must release the cache as well.
            _evict_to_cpu()
        raise BusyOrMemoryError("GPU memory is currently busy")

    def read_parts(data, side, extra):
        try:
            picture = np.asarray(Image.open(io.BytesIO(data)).convert("RGB"), dtype=np.float32) / 255.0
        except (UnidentifiedImageError, OSError, ValueError) as error:
            raise UnreadablePictureError("unreadable picture") from error
        with lock:
            def _work():
                state["used"] = time.time()
                enc = {}
                packed = grid.CreativeFieldPartGrid().run(model(), torch.from_numpy(picture)[None], side, extra, keep=enc)[0]
                state["on_gpu"] = True
                key = hashlib.sha1(data).hexdigest()
                encodings[key] = grid.keep_light(enc, light)
                encodings.move_to_end(key)
                while len(encodings) > KEEP:
                    encodings.popitem(last=False)
                out = png_of(packed.cpu())
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
                return out, key
            return _run_with_oom_retry(_work)

    def read_point(key, x, y):
        with lock:
            if key not in encodings:
                return None
            def _work():
                state["used"] = time.time()
                enc = encodings.get(key)
                if enc is None:
                    return None
                encodings.move_to_end(key)
                grid.ready_for_point(enc, light)
                state["on_gpu"] = True
                out = png_of_rgb(grid.point_parts_rgb(enc, x, y))
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
                return out
            return _run_with_oom_retry(_work)

    def read_point_image(data, x, y):
        key = hashlib.sha1(data).hexdigest()
        png = read_point(key, x, y)
        if png is not None:
            return png, key
        _grid, key = read_parts(data, 16, 64)
        png = read_point(key, x, y)
        if png is None:
            raise RuntimeError("point decoding failed after encoding")
        return png, key

    def warm():
        with lock:
            loaded = state["model"] is not None and state["model"] in comfy.model_management.loaded_models()
            if not loaded and free_gb() < ROOM_GB:
                return False
            state["used"] = time.time()
            m = model()
            state["on_gpu"] = True
            if m not in comfy.model_management.loaded_models():
                comfy.model_management.load_models_gpu([m], force_full_load=True)
            if not state["warm"]:
                grid.CreativeFieldPartGrid().run(m, torch.zeros(1, 64, 64, 3), 4, 0)
                state["warm"] = True
            return True

    def free_gb():
        try:
            return torch.cuda.mem_get_info()[0] / 2**30
        except Exception:
            return float("inf")

    def rest_step():
        on_gpu = state["on_gpu"]
        # A point query can put the saved encoding and light decoder back on the
        # device long after the full model was released in keep-alive mode.
        loaded = state["model"] is not None or on_gpu
        return grid.rest_step(
            time.time() - state["used"], loaded, on_gpu,
            free_gb() if loaded and on_gpu else float("inf"),
            _commit_free_share() if loaded else None, IDLE_S, RELEASE_S, BUSY_S, SHORT_GB, tight=0.15,
        )

    def rest():
        while True:
            time.sleep(5)
            try:
                if rest_step() == "keep":
                    continue
                with lock:
                    step = rest_step()
                    if step == "keep":
                        continue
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
                        if not cli.keep_alive:
                            logging.info("idle: exiting sidecar to return all RAM/commit to OS (restarts automatically on next part read)")
                            sys.stdout.flush()
                            sys.stderr.flush()
                            os._exit(0)
                        logging.info("idle: SAM 3.1 left RAM (reloads on the next part read); %d pictures kept (%.0f MB)", *kept)
                    else:
                        logging.info("idle: SAM 3.1 left the GPU; %d pictures kept in RAM (%.0f MB)", *kept)
            except Exception as error:
                logging.warning("rest loop error: %s", error)

    async def health(_request):
        gpu_mb = torch.cuda.memory_allocated() / 2**20 if torch.cuda.is_available() else 0
        return web.json_response({"ok": True, "loaded": state["model"] is not None, "kept": len(encodings), "on_gpu": state["on_gpu"], "gpu_mb": round(gpu_mb), "backend": "pytorch-sam3.1"})


BOX_READER = globals().get("read_box_image")  # the ONNX SAM 2.1 mode only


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


async def preview_image(request):
    """Optional display-only lane. Never occupies either authoritative executor slot."""
    if not ONNX_SUB_DIR:
        return web.Response(status=204)
    if not preview.ready:
        if engine.loaded:
            engine.grid_decoder.stage(engine.dec_path)
            preview.stage(engine.enc_path)
        return web.Response(status=204)
    point = None
    if request.query:
        try:
            x, y = float(request.query["x"]), float(request.query["y"])
            if not (0 <= x < 1 and 0 <= y < 1):
                raise ValueError()
            point = (x, y)
        except (KeyError, ValueError):
            return web.Response(status=400)
    data = await request.read()
    if not data or len(data) > 40 * 1024 * 1024:
        return web.Response(status=400)
    if (preview.pointer if point is not None else preview.grid).locked():
        return web.Response(status=204)
    state["used"] = time.time()
    try:
        packed = await asyncio.wait_for(asyncio.to_thread(
            preview.read, data, point, time.monotonic() + 1.0), timeout=1.1)
    except asyncio.TimeoutError:
        preview.release(failed=True)
        return web.Response(status=204)
    if packed is None:
        return web.Response(status=204)
    return web.Response(body=png_of_rgb(packed), content_type="image/png",
                        headers={"Cache-Control": "no-store", "X-Part-Kind": "preview"})


async def point_image(request):
    try:
        x = float(request.query.get("x", -1))
        y = float(request.query.get("y", -1))
    except (TypeError, ValueError):
        return web.json_response({"error": "bad point"}, status=400)
    if not (0 <= x < 1 and 0 <= y < 1):
        return web.json_response({"error": "bad point"}, status=400)
    data = await request.read()
    if not data or len(data) > 40 * 1024 * 1024:
        return web.json_response({"error": "picture missing or too large"}, status=400)
    png, key = await run_in_worker(read_point_image, data, x, y)
    return web.Response(body=png, content_type="image/png", headers={"X-Part-Key": key})


async def box_image(request):
    """The object inside a rough box (0..1 of the picture), from the picture's kept encoding or a fresh read."""
    if not BOX_READER:
        return web.json_response({"error": "no box search here"}, status=404)
    try:
        box = tuple(float(request.query.get(k, -1)) for k in ("x0", "y0", "x1", "y1"))
    except (TypeError, ValueError):
        return web.json_response({"error": "bad box"}, status=400)
    if not (0 <= box[0] < box[2] <= 1 and 0 <= box[1] < box[3] <= 1):
        return web.json_response({"error": "bad box"}, status=400)
    data = await request.read()
    if not data or len(data) > 40 * 1024 * 1024:
        return web.json_response({"error": "picture missing or too large"}, status=400)
    png, key = await run_in_worker(BOX_READER, data, box)
    return web.Response(body=png, content_type="image/png", headers={"X-Part-Key": key})


async def warm_route(_request):
    staged = await run_in_worker(warm)
    return web.json_response({"warm": staged}, status=200 if staged else 202)


analysis = analyzers.Analysis(cli.comfy, _commit_free_share)


async def analyze(request):
    data = await request.read()
    if not data or len(data) > 400 * 1024 * 1024:
        return web.json_response({"error": "picture or clip missing or too large"}, status=400)
    names = [n for n in request.query.get("analyzers", "").split(",") if n]
    params = {k: request.query[k] for k in ("width", "points", "smooth") if k in request.query}
    try:
        answer = await asyncio.get_running_loop().run_in_executor(analysis_pool, analysis.analyze, data, names, params)
    except KeyError as error:
        return web.json_response({"error": "no such analyzer here", "missing": str(error.args[0]).split(",")}, status=404)
    except analyzers.BadMedia as error:
        return web.json_response({"error": str(error)}, status=400)
    return web.json_response(answer)


async def analyze_status(_request):
    return web.json_response(analysis.status())


words = concepts.Concepts(cli.comfy)


async def concepts_route(request):
    if not words.available():
        return web.json_response({"error": "no word search here"}, status=404)
    data = await request.read()
    if not data or len(data) > 40 * 1024 * 1024:
        return web.json_response({"error": "picture missing or too large"}, status=400)
    prompts = [p.strip() for p in request.query.get("prompts", "").split("|") if p.strip()][:16]
    if not prompts:
        return web.json_response({"error": "no prompts"}, status=400)
    try:
        threshold = min(0.95, max(0.05, float(request.query.get("threshold", 0.4))))
    except ValueError:
        return web.json_response({"error": "bad threshold"}, status=400)
    started = time.time()
    found = await asyncio.get_running_loop().run_in_executor(concepts_pool, words.ask, data, prompts, threshold)
    if found is None:
        return web.json_response({"error": "the word search failed"}, status=502)
    return web.json_response({"concepts": found, "ms": round((time.time() - started) * 1000)})


quick = quick_edit.QuickEdit(cli.comfy)


async def quick_route(request):
    if not quick.available():
        return web.json_response({"error": "no warm edges or fill here"}, status=404)
    verb = request.match_info["verb"]
    if verb == "warm":
        # The word search is woken with it: Decompose asks it first (concepts.py,).
        if words.available():
            concepts_pool.submit(words.warm)
        return web.json_response({"state": quick.warm()})
    if verb == "matte":
        inputs = [await request.read()]
    else:
        form = await request.post()
        inputs = [getattr(form.get(name), "file", None) for name in ("picture", "mask")]
        inputs = [part.read() if part is not None else b"" for part in inputs]
    if not all(inputs) or sum(len(one) for one in inputs) > 80 * 1024 * 1024:
        return web.json_response({"error": "picture missing or too large"}, status=400)
    started = time.time()
    png = await asyncio.get_running_loop().run_in_executor(quick_pool, quick.matte if verb == "matte" else quick.fill, *inputs)
    if png is None:
        return web.json_response({"error": "not ready"}, status=503)
    return web.Response(body=png, content_type="image/png", headers={"X-Ms": str(round((time.time() - started) * 1000))})


@web.middleware
async def failures(request, handler):
    try:
        return await handler(request)
    except web.HTTPException:
        raise
    except UnreadablePictureError:
        return web.json_response({"error": "unreadable picture"}, status=400)
    except BusyOrMemoryError:
        return web.json_response({"error": "busy"}, status=503)
    except Exception as error:  # a bad picture or a missing checkpoint: the caller falls back to the queued workflow
        logging.warning("%s failed: %s", request.path, error)
        return web.json_response({"error": "failed"}, status=500)


if __name__ == "__main__":
    from concurrent.futures import ThreadPoolExecutor
    executor = ThreadPoolExecutor(max_workers=2)  # point requests preempt background grid passes via _yield_for_point
    analysis_pool = ThreadPoolExecutor(max_workers=1)  # analysis has its own lane: a clip never holds up a hover
    concepts_pool = ThreadPoolExecutor(max_workers=1)  # word search has its own lane and its own process
    if ONNX_SUB_DIR:
        executor.submit(preload_once)
    threading.Thread(target=rest, daemon=True).start()
    threading.Thread(target=analysis.rest_forever, daemon=True).start()
    quick_pool = ThreadPoolExecutor(max_workers=1)  # warm edges and fill: one job at a time, own lane
    threading.Thread(target=words.rest_forever, daemon=True).start()
    threading.Thread(target=quick.rest_forever, daemon=True).start()
    app = web.Application(middlewares=[failures], client_max_size=400 * 1024 * 1024)
    app.add_routes([web.post("/part-grid", part_grid), web.post("/point", point), web.post("/point-image", point_image), web.post("/preview", preview_image), web.post("/box-image", box_image), web.post("/warm", warm_route), web.get("/health", health),
                    web.post("/analyze", analyze), web.get("/analyze", analyze_status), web.post("/concepts", concepts_route),
                    web.post(r"/quick/{verb:matte|fill|warm}", quick_route)])
    try:
        web.run_app(app, host="127.0.0.1", port=cli.port, print=None)
    except OSError as error:
        if error.errno == errno.EADDRINUSE or getattr(error, "winerror", None) == 10048:
            logging.info("part grid sidecar already listening on 127.0.0.1:%d", cli.port)
            sys.exit(0)
        raise
