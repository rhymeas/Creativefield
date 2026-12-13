"""Checks for the text step against a real ComfyUI source tree (no model files, no GPU needed):
python scripts/text-step/test_text_step.py <ComfyUI src folder>"""
import importlib.util
import os
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

src = os.path.abspath(sys.argv[1])
sys.path.insert(0, src)
os.chdir(src)
sys.argv = [sys.argv[0], "--cpu"]
import comfy.options
comfy.options.enable_args_parsing()
import torch
import folder_paths
import comfy.model_management as mm
import comfy.sd

scratch = tempfile.TemporaryDirectory(prefix="cf-text-step-")
user = scratch.name
folder_paths.set_user_directory(user)
here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("G:_x_custom_nodes_x_text_step", os.path.join(here, "__init__.py"))
step = importlib.util.module_from_spec(spec)
sys.modules["G:_x_custom_nodes_x_text_step"] = step   # ComfyUI names a node folder by its path
spec.loader.exec_module(step)
checks = 0


def check(condition, what):
    global checks
    assert condition, what
    checks += 1


check(comfy.sd.CLIP.encode_from_tokens is step.encode_from_tokens, "encode is hooked")
check(mm.load_models_gpu is step.load_models_gpu, "loading is hooked")
check(not step.install(), "installing twice changes nothing")
check(sys.modules.get("creativefield_text_step") is step, "own readers find the text step by its short name")

# 1. Prompt cache: the second identical encode comes from disk and never reaches the text model.
weights = os.path.join(user, "te.safetensors")
open(weights, "wb").write(b"x" * 64)
calls = []


class Patcher:
    forced_hooks = None
    patches = {}
    cached_patcher_init = (comfy.sd.load_clip_model_patcher, ([weights], None, "minimax", {}))


class FakeClip:
    layer_idx = None
    patcher = Patcher()


def fake_encode(self, tokens, return_pooled=False, return_dict=False):
    calls.append(1)
    return {"cond": torch.full((1, 3, 4), float(len(calls))), "pooled_output": None, "attention_mask": torch.ones(1, 3)}


step._encode = fake_encode
tokens = {"qwen3vl": [[(151644, 1.0), (872, 1.0)]]}
first = step.encode_from_tokens(FakeClip(), tokens, return_pooled=True, return_dict=True)
second = step.encode_from_tokens(FakeClip(), tokens, return_pooled=True, return_dict=True)
check(len(calls) == 1 and torch.equal(first["cond"], second["cond"]), "same prompt: stored result, text model not called")
step.encode_from_tokens(FakeClip(), {"qwen3vl": [[(151644, 1.0), (873, 1.0)]]}, return_pooled=True, return_dict=True)
check(len(calls) == 2, "another prompt is encoded")
os.utime(weights, (1, 1))
step.encode_from_tokens(FakeClip(), tokens, return_pooled=True, return_dict=True)
check(len(calls) == 3, "a changed text model file is a new key")


class Hooked(FakeClip):
    class patcher(Patcher):
        forced_hooks = object()


step.encode_from_tokens(Hooked(), tokens, return_pooled=True, return_dict=True)
step.encode_from_tokens(Hooked(), tokens, return_pooled=True, return_dict=True)
check(len(calls) == 5, "text models with hooks are never cached")
check(step.make_key([object()]) is None, "an unknown value makes the step uncacheable")
check(step.cached(["reader", "a"], lambda: torch.ones(2)).sum() == 2 and step.cached(["reader", "a"], lambda: torch.zeros(2)).sum() == 2,
      "own readers share the cache")

# 2. Text models leave the card when a picture model asks for it, not when another text model or the VAE does.
import comfy.model_base


class Loaded:
    def __init__(self, model):
        self.model = model

    def model_loaded_memory(self):
        return 2**30


text = type("TextPatcher", (), {"is_clip": True})()
picture = type("PicturePatcher", (), {"is_clip": False, "model": comfy.model_base.BaseModel.__new__(comfy.model_base.BaseModel)})()
vae = type("VaePatcher", (), {"is_clip": False, "model": torch.nn.Linear(1, 1)})()
unloaded, passed = [], []
mm.unload_model_and_clones = lambda model, unload_additional_models=True, all_devices=False: unloaded.append(model)
step._load_models_gpu = lambda models, *a, **k: passed.append(models)
mm.current_loaded_models[:] = [Loaded(text)]
step.load_models_gpu([vae])
check(unloaded == [], "the VAE leaves the text model where it is")
step.load_models_gpu([picture])
check(unloaded == [text] and passed[-1] == [picture], "the picture model gets the card without the text model")
mm.current_loaded_models[:] = []

step.CreativeFieldTextCacheClear().clear()
check(not [n for n in os.listdir(step.cache_dir()) if n.endswith(".pt")], "the clear node empties the cache")
folder = Path(step.cache_dir())
key = step.make_key(["resident"])
with patch.object(torch, "load", wraps=torch.load) as load:
    step._save(key, torch.ones(2))
    check(load.call_args.kwargs.get("map_location") == "cpu", "validation cannot reallocate on the graphics card")
    check(step._load(key).sum() == 2 and "map_location" not in load.call_args.kwargs, "real hits keep the device")
step.CACHE_BYTES = (folder / (key + ".pt")).stat().st_size
step._save(step.make_key(["large"]), torch.ones(16384))
check(step._load(key).sum() == 2 and len(list(folder.iterdir())) == 1, "oversize result cannot flush the cache")
with patch.object(torch, "load", side_effect=RuntimeError("bad write")):
    step._save(key, torch.zeros(2))
check(step._load(key).sum() == 2 and not list(folder.glob("*.part")), "failed replacement releases its own file")
old, active, other = folder / (key + ".7.part"), folder / (key + ".7." + "a" * 32 + ".part"), folder / "other.pt"
for file in (old, active, other):
    file.write_bytes(b"test")
os.utime(old, (1, 1))
step._prune(str(folder))
check(not old.exists() and active.exists() and other.exists(), "only stale cache writes are removed")
step.CreativeFieldTextCacheClear().clear()
check(other.exists() and active.exists(), "clear leaves unrelated files and live writes alone")
with patch.object(step, "cache_dir", side_effect=PermissionError("read only")):
    check(step.cached(["readonly"], lambda: 42) == 42, "cache unavailable still computes")
scratch.cleanup()
print(f"text step: {checks} checks passed")
