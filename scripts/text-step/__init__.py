"""CreativeField text step: one rule for every text model in this ComfyUI, from any workflow and any client.

1. Prompt cache. A text model's result for a prompt is stored on disk. When the same text model gets the same prompt
   again, the stored result is used and the text model never goes to the graphics card.
2. Load, process, unload. When a picture or video model asks for the graphics card, every text model is moved off it
   first, so the picture model has the room. This happens at that request and not after each encode, so a positive and
   a negative prompt share one load.
No separate read-ahead of the picture model: ComfyUI 0.48 already streams model weights from disk while it works
(dynamic VRAM), and a second reader beside it made a cold H3 Image run 4x slower (99 s against 24 s, 2026-12-13).

It hooks comfy.sd.CLIP.encode_from_tokens and comfy.model_management.load_models_gpu (plus
execution.PromptExecutor.execute_async for one summary line per run in the worker log), and falls back to the unchanged behaviour on any error. Own text readers that are not
ComfyUI CLIP models (the H3 Lite reader) use `cached` and `note_text_model_done` from this module.
No network, process or eval. CREATIVEFIELD_TEXT_STEP=0 turns all of it off; CREATIVEFIELD_TEXT_CACHE_GB sets the cache
size (default 3).
"""
import hashlib
import logging
import os
import re
import sys
import time
import uuid
from contextlib import suppress

import torch

import comfy.model_management as mm
import comfy.sd
import folder_paths

ENABLED = os.environ.get("CREATIVEFIELD_TEXT_STEP", "1") != "0"
CACHE_BYTES = int(float(os.environ.get("CREATIVEFIELD_TEXT_CACHE_GB", "3")) * 2**30)
LAYOUT = "1"                     # changes when the stored form changes: old entries are then simply not found

_stats = {"hit": 0, "miss": 0, "moved": 0, "moved_bytes": 0}


def cache_dir() -> str:
    folder = os.path.join(folder_paths.get_user_directory(), "creativefield", "text-cache")
    os.makedirs(folder, exist_ok=True)
    return folder


class _Unhashable(Exception):
    pass


def _feed(h, value) -> None:
    """Hashes plain values, tensors and nested lists, tuples and dicts; anything else makes the step uncacheable."""
    if value is None or isinstance(value, (bool, int, float, str, bytes)):
        h.update(repr((type(value).__name__, value)).encode())
    elif isinstance(value, torch.Tensor):
        t = value.detach().to("cpu").contiguous()
        h.update(f"T{t.dtype}{tuple(t.shape)}".encode())
        if t.numel():
            h.update(t.reshape(-1).view(torch.uint8).numpy().tobytes())
    elif isinstance(value, (list, tuple)):
        h.update(b"[" if isinstance(value, list) else b"(")
        for item in value:
            _feed(h, item)
        h.update(b"]")
    elif isinstance(value, dict):
        h.update(b"{")
        for key in sorted(value, key=str):
            _feed(h, str(key))
            _feed(h, value[key])
        h.update(b"}")
    elif hasattr(value, "tobytes") and hasattr(value, "shape"):   # numpy arrays
        h.update(f"A{value.dtype}{tuple(value.shape)}".encode() + value.tobytes())
    else:
        raise _Unhashable(type(value).__name__)


def file_stamp(path: str) -> str:
    stat = os.stat(path)
    return f"{os.path.abspath(path)}|{stat.st_size}|{int(stat.st_mtime)}"


def _clip_identity(clip):
    """What makes this text model give its results: the files it came from (with size and date), how it was loaded and
    its patches (LoRAs). None when unknown, then nothing is cached."""
    init = getattr(clip.patcher, "cached_patcher_init", None)
    if not init or len(init) < 2 or not init[1]:
        return None
    loader, args = init[0], init[1]
    paths = args[0] if isinstance(args[0], (list, tuple)) else [args[0]]
    if not all(isinstance(p, str) and os.path.isfile(p) for p in paths):
        return None
    options = []
    for arg in args[1:]:
        options.append(repr(sorted(arg.items(), key=str)) if isinstance(arg, dict) else repr(arg))
    patcher = clip.patcher
    patches = f"{len(getattr(patcher, 'patches', {}) or {})}|{getattr(patcher, 'patches_uuid', '')}" if getattr(patcher, "patches", None) else "0"
    return [getattr(loader, "__name__", "?"), [file_stamp(p) for p in paths], options, patches, repr(getattr(clip, "layer_idx", None))]


def make_key(parts) -> str | None:
    try:
        h = hashlib.sha256()
        _feed(h, [LAYOUT, parts])
        return h.hexdigest()
    except _Unhashable as error:
        logging.debug("CreativeField text step: not cached (%s)", error)
        return None


def _load(key: str):
    try:
        path = os.path.join(cache_dir(), key + ".pt")
        if os.stat(path).st_size > CACHE_BYTES:
            return None
    except OSError:
        return None
    try:
        value = torch.load(path, weights_only=True)
        with suppress(OSError):
            os.utime(path)
        return value
    except (OSError, MemoryError, torch.OutOfMemoryError):
        return None
    except Exception as error:   # a damaged or older entry is dropped
        logging.warning("CreativeField text step: dropped a cache entry (%s)", error)
        try:
            os.remove(path)
        except OSError:
            pass
        return None


def _save(key: str, value) -> None:
    if CACHE_BYTES <= 0:
        return
    try:
        folder = cache_dir()
    except OSError:
        return
    final = os.path.join(folder, key + ".pt")
    part = os.path.join(folder, f"{key}.{os.getpid()}.{uuid.uuid4().hex}.part")
    try:
        torch.save(value, part)
        # Reject a single oversized result before it can evict the whole working set.
        if os.stat(part).st_size > CACHE_BYTES:
            return
        # Validation must never allocate a second copy on the original GPU. Real hits keep their device.
        torch.load(part, weights_only=True, map_location="cpu")
        os.replace(part, final)
    except Exception as error:
        logging.debug("CreativeField text step: result not stored (%s)", error)
        return
    finally:
        with suppress(OSError):
            os.remove(part)
    _prune(folder)


def _prune(folder: str) -> None:
    entries = []
    try:
        names = os.listdir(folder)
    except OSError:
        return
    stale = time.time() - 86400
    for name in names:
        path = os.path.join(folder, name)
        with suppress(OSError):
            if re.fullmatch(r"[a-f0-9]{64}\.pt", name):
                stat = os.lstat(path)
                entries.append((stat.st_mtime, stat.st_size, path))
            elif re.fullmatch(r"[a-f0-9]{64}\.\d+(?:\.[a-f0-9]{32})?\.part", name) and os.lstat(path).st_mtime < stale:
                os.remove(path)
    total = sum(size for _, size, _ in entries)
    for _, size, path in sorted(entries):
        if total <= CACHE_BYTES:
            break
        try:
            os.remove(path)
            total -= size
        except OSError:
            pass


def cached(parts, compute):
    """The stored result for `parts`, or compute() stored for next time. For text readers outside ComfyUI's CLIP."""
    key = make_key(parts) if ENABLED else None
    if key:
        value = _load(key)
        if value is not None:
            _stats["hit"] += 1
            return value
    value = compute()
    _stats["miss"] += 1
    if key:
        _save(key, value)
    return value


def note_text_model_done(nbytes: int = 0) -> None:
    """An own text reader freed the graphics card itself (counted in the run's summary line)."""
    _stats["moved"] += 1
    _stats["moved_bytes"] += nbytes


# 1. Prompt cache ----------------------------------------------------------------------------------------------------

_encode = comfy.sd.CLIP.encode_from_tokens


def encode_from_tokens(self, tokens, return_pooled=False, return_dict=False):
    key = None
    try:
        if ENABLED and getattr(self.patcher, "forced_hooks", None) is None:
            identity = _clip_identity(self)
            if identity:
                key = make_key([identity, str(return_pooled), bool(return_dict), tokens])
    except Exception as error:
        logging.debug("CreativeField text step: no cache key (%s)", error)
    if key:
        value = _load(key)
        if value is not None:
            _stats["hit"] += 1
            return value
    value = _encode(self, tokens, return_pooled=return_pooled, return_dict=return_dict)
    _stats["miss"] += 1
    if key:
        _save(key, value)
    return value


# 2. Text models off the card before the picture or video model ----------------------------------------------------------

_load_models_gpu = mm.load_models_gpu


def _is_diffusion_model(patcher) -> bool:
    import comfy.model_base
    return isinstance(getattr(patcher, "model", None), comfy.model_base.BaseModel)


def load_models_gpu(models, *args, **kwargs):
    if ENABLED:
        try:
            if any(_is_diffusion_model(m) for m in models):
                wanted = {id(m) for m in models}
                for loaded in list(mm.current_loaded_models):
                    patcher = loaded.model
                    if patcher is None or not getattr(patcher, "is_clip", False) or id(patcher) in wanted:
                        continue
                    size = loaded.model_loaded_memory() if hasattr(loaded, "model_loaded_memory") else 0
                    mm.unload_model_and_clones(patcher, unload_additional_models=False)
                    _stats["moved"] += 1
                    _stats["moved_bytes"] += size
        except Exception as error:
            logging.warning("CreativeField text step: could not move a text model off the card (%s)", error)
    return _load_models_gpu(models, *args, **kwargs)


# Run summary ------------------------------------------------------------------------------------------------------

def _summary(before: dict) -> None:
    """One line per run in the worker log: what changed since the run started. Runs that overlap on one ComfyUI each
    count what happened while they ran."""
    d = {key: _stats[key] - before.get(key, 0) for key in _stats}
    if any(d.values()):
        logging.info("CreativeField text step: %d from the prompt cache, %d encoded, %d text model(s) moved off the "
                     "card (%.1f GB)", d["hit"], d["miss"], d["moved"], d["moved_bytes"] / 2**30)


def _wrap_execute_async(execute_async):
    async def run(self, prompt, prompt_id, *args, **kwargs):
        before = dict(_stats)
        try:
            return await execute_async(self, prompt, prompt_id, *args, **kwargs)
        finally:
            _summary(before)
    run.__wrapped__ = execute_async
    return run


def install() -> bool:
    if not ENABLED or getattr(comfy.sd.CLIP.encode_from_tokens, "__creativefield__", False):
        return False
    encode_from_tokens.__creativefield__ = True
    comfy.sd.CLIP.encode_from_tokens = encode_from_tokens
    mm.load_models_gpu = load_models_gpu
    try:
        import execution
        execution.PromptExecutor.execute_async = _wrap_execute_async(execution.PromptExecutor.execute_async)
    except Exception as error:   # the summary line is the optional part
        logging.warning("CreativeField text step: no run summary (%s)", error)
    with suppress(OSError):
        folder = cache_dir()
        _prune(folder)
        logging.info("CreativeField text step: prompt cache in %s (up to %.0f GB), text models leave the card before the picture model",
                     folder, CACHE_BYTES / 2**30)
    return True


install()
# ComfyUI registers a node folder under its full path; own readers (the H3 Lite reader) find this module by this name.
if sys.modules.get(__name__) is not None:
    sys.modules.setdefault("creativefield_text_step", sys.modules[__name__])


class CreativeFieldTextCacheClear:
    """Empties the prompt cache, for example after replacing a text model file by hand with one of the same size and date."""

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {}}

    RETURN_TYPES = ()
    OUTPUT_NODE = True
    FUNCTION = "clear"
    CATEGORY = "CreativeField"
    DESCRIPTION = "Empties CreativeField's prompt cache (stored text model results)."

    def clear(self):
        folder = cache_dir()
        for name in os.listdir(folder):
            if re.fullmatch(r"[a-f0-9]{64}\.pt", name):
                try:
                    os.remove(os.path.join(folder, name))
                except OSError:
                    pass
        return {}


NODE_CLASS_MAPPINGS = {"CreativeFieldTextCacheClear": CreativeFieldTextCacheClear}
NODE_DISPLAY_NAME_MAPPINGS = {"CreativeFieldTextCacheClear": "CreativeField: clear the prompt cache"}
