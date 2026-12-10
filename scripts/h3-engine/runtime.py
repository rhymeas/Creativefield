"""Exact H3 engine switch inside ComfyUI 0.45 (dynamic VRAM / comfy-aimdo). See __init__.py for the node.

Where the weights live: every weight's source is a read-only mmap of the base .safetensors file; VRAM (vbar) and
pinned RAM only cache copies of it, refilled from the source whenever a page was evicted ("fault"). So the other
engine is never written into RAM. Instead:

  fault modules   (cast modules > 16 KB: the int8 trunk, token refiner, heads, projections, 8-wide AdaLN linears)
                  When the other engine is active, the module's bytes get the package delta right after ComfyUI
                  copied them from the source into VRAM and before ComfyUI applies LoRA patches to them
                  (wrapper on comfy.ops.resolve_cast_module_with_vbar). int8 codes: fast2-esc2 (v2) or fast2-nib4
                  (v1) add + the target's row scales; floats: i16d8 / xor. The delta streams from the package's
                  mmap through two reusable pinned staging buffers on a side stream.
  swap tensors    (force-loaded small params: norms; buffers: adaln_t_table) are replaced by their exact target
                  copies (decoded once, ~3 MB) before ComfyUI copies them to the GPU.
  converted       ComfyUI casts non-quantized F32 / F16 file tensors to the compute dtype (bf16) while loading, so
                  RAM holds a converted copy, not file bytes. For those the target is rebuilt in file dtype from the
                  base file + package, cast the same way (the cast is first checked on the base data), and the delta
                  becomes the XOR of the two converted copies.

The active engine is a field of the shared diffusion model object (all ModelPatcher clones see it). A patcher asks
for an engine through its attachment; ModelPatcherDynamic.load (called before every sampling run) compares the two:
same engine = nothing; different = swap tensors exchanged + ComfyUI's own dirty mark, so every VRAM copy is
faulted again from the source and the transform runs on fresh bytes. The delta is therefore never applied twice and
never accumulates. A load that fails leaves `pending` set, so the next load marks everything dirty again; a transform
that fails leaves the module's old VRAM signature, so ComfyUI faults it again. A patcher without the attachment (the
plain UNETLoader output) always gets the base engine.

Checks: every switch bumps an epoch; a VRAM copy used as resident after a switch without having been faulted since
counts as a stale hit (logged as a warning; 0 in all acceptance runs). Debug env: CF_H3_ENGINE_PROFILE=1 times each
transform with a GPU sync; CF_H3_ENGINE_VERIFY=<stock target .safetensors> compares every transformed tensor with the
stock file (slow). Acceptance (2026-12-08,): latents torch.equal to the stock Ref2VA file in matched states,
see Pad.

Negative controls (debug only,; acceptance/README.md): each breaks the engine on purpose so a check above must
fire. CF_H3_ENGINE_DEBUG_SKIP_DIRTY=<n>: switch number n of this model bumps the epoch but does not mark VRAM copies
dirty, so resident copies keep the other engine's bytes -> stale hits > 0 and the warning. (Skipping the epoch bump
instead would not fire: the dirty mark re-faults every module, and the counter is what guards that mark.)
CF_H3_ENGINE_DEBUG_FLIP=<tensor name>: flips bit 0 of the middle byte of that tensor's first delta array in its device
copy at every transform (the package on disk is untouched) -> verify mode reports that tensor bad.
"""
from __future__ import annotations

import json
import logging
import os
import time

import numpy as np
import torch

import comfy.memory_management
import comfy.model_management
import comfy.model_patcher
import comfy.ops
import comfy.utils
from comfy.quant_ops import QuantizedTensor

from . import codec, container

LOG = "[CreativeFieldH3Engine]"
STATE = "_cf_h3_engine"    # EngineState on the shared BaseModel
FAULT = "_cf_h3_fault"     # FaultModule on a module whose VRAM copy gets the delta
ATTACH = "cf_h3_engine"    # ModelPatcher attachment: {"engine", "home", "package"}
STAGING_BYTES = 128 << 20  # two pinned buffers of this size per device
SMALL = 16 * 1024          # ModelPatcherDynamic.load force-loads cast modules up to this size (same rule)
PROFILE = os.environ.get("CF_H3_ENGINE_PROFILE") == "1"
VERIFY = os.environ.get("CF_H3_ENGINE_VERIFY")  # path of the stock target file: check every transform (slow, debug)
SKIP_DIRTY = int(os.environ.get("CF_H3_ENGINE_DEBUG_SKIP_DIRTY") or 0)  # negative control: this switch is not dirty
FLIP = os.environ.get("CF_H3_ENGINE_DEBUG_FLIP") or None  # negative control: damage this tensor's delta on the GPU


def log(event: str, **fields):
    logging.info("%s %s", LOG, json.dumps(dict(event=event, **fields)))


# ---------------------------------------------------------------------------------------------- package parts
class Part:
    """One tensor's delta: its codec and its sections as views into the package mmap."""

    ARRAYS = {"fast2-esc2": codec.ESC2_SECTIONS, "fast2-nib4": ("packed", "nibbles", "l3"), "replace": ("values",),
              "i16d8": ("d8", "esc16"), "xor": ("xor",)}

    def __init__(self, reader: container.Reader, name: str):
        e = reader.tensors[name]
        self.name, self.entry, self.codec = name, e, e["codec"]
        if self.codec not in self.ARRAYS:
            raise ValueError(f"{name}: codec {self.codec!r} is not known to this node")
        self.arrays = [reader.section(name, k) for k in self.ARRAYS[self.codec]]
        self.nbytes = sum(a.size for a in self.arrays)
        if self.codec == "fast2-esc2":  # v2 trunk: numbers and indexes here, the four streams go to the GPU
            self.meta = {k: e[k] for k in ("n", "chunk", "n_esc", "n_nib", "n_raw", "esc_values")}
            self.meta.update({k: np.array(reader.section(name, k, np.int64)) for k in codec.ESC2_INDEXES})
            codec.esc2_layout(dict(self.meta, **dict(zip(codec.ESC2_SECTIONS, self.arrays))))
        elif self.codec == "fast2-nib4":
            self.esc_index = np.array(reader.section(name, "esc_index", np.int64))
            self.l3_index = np.array(reader.section(name, "l3_index", np.int64))
        elif self.codec == "i16d8":
            self.esc_index = codec.i16d8_index(self.arrays[0])

    def apply(self, t: torch.Tensor, dev: list) -> None:
        """In place on t (any device), with this part's arrays already on t's device (dev)."""
        if self.codec == "fast2-esc2":
            codec.apply_fast2_esc2(t, dict(self.meta, **dict(zip(codec.ESC2_SECTIONS, dev))))
        elif self.codec == "fast2-nib4":
            codec.apply_fast2(t, {"packed": dev[0], "nibbles": dev[1], "l3": dev[2], "esc_index": self.esc_index,
                                  "l3_index": self.l3_index, "n": self.entry["n"], "chunk": self.entry["chunk"]})
        elif self.codec == "replace":
            t.view(torch.uint8).view(-1).copy_(dev[0])
        elif self.codec == "i16d8":
            codec.apply_i16d8(t, dev[0], dev[1], +1, self.esc_index)
        else:
            codec.apply_xor(t, dev[0])

    def apply_cpu(self, t: torch.Tensor) -> None:
        self.apply(t, [torch.from_numpy(np.array(a)) for a in self.arrays])


class ConvertedPart:
    """For a tensor ComfyUI converts while loading (F32 / F16 file data cast to the model's compute dtype, a private
    RAM copy): the XOR of the converted base and the converted target, made once at attach from the base file and the
    package. Exact because the conversion is a fixed cast, checked on the base bytes before it is trusted."""

    codec = "xor"

    def __init__(self, name: str, x: np.ndarray):
        self.name, self.arrays, self.nbytes = name, [x], int(x.size)

    def apply(self, t: torch.Tensor, dev: list) -> None:
        codec.apply_xor(t, dev[0])

    def apply_cpu(self, t: torch.Tensor) -> None:
        codec.apply_xor(t, torch.from_numpy(self.arrays[0]))


class BaseFile:
    """The base .safetensors file the package was made from, found next to the package and checked by size and
    header hash. Read only for tensors ComfyUI converted on load (a few hundred KB to ~100 MB)."""

    DTYPES = {"I8": torch.int8, "U8": torch.uint8, "BF16": torch.bfloat16, "F16": torch.float16, "F32": torch.float32}

    def __init__(self, package_path: str, meta: dict):
        p = os.path.join(os.path.dirname(package_path), meta["file"])
        if not os.path.isfile(p) or os.path.getsize(p) != meta["size"]:
            raise RuntimeError(f"{LOG} the package's base file {meta['file']} must sit next to it "
                               f"({os.path.dirname(package_path)})")
        self.header, self.data, sha = container.safetensors_header(p)
        if sha != meta["header_sha256"]:
            raise RuntimeError(f"{LOG} {meta['file']} is not the file the package was made from (header differs)")
        self.path, self.f = p, None

    def read(self, name: str) -> torch.Tensor:
        if self.f is None:
            self.f = open(self.path, "rb", buffering=0)
        info = self.header[name]
        s, e = info["data_offsets"]
        a = np.empty(e - s, dtype=np.uint8)
        self.f.seek(self.data + s)
        self.f.readinto(memoryview(a))
        return torch.from_numpy(a).view(self.DTYPES[info["dtype"]]).view(info["shape"])

    def close(self) -> None:
        if self.f is not None:
            self.f.close()
            self.f = None


class FaultModule:
    def __init__(self, state, module, name: str):
        self.state, self.module, self.name = state, module, name
        self.parts: list[tuple[str, Part]] = []  # (where: weight | scale | bias, part)
        self.epoch = 0  # engine epoch of the bytes this module's VRAM copy was last faulted with

    def targets(self, weight, bias):
        for where, part in self.parts:
            if where == "weight":
                yield (weight._qdata if isinstance(weight, QuantizedTensor) else weight), part
            elif where == "scale":
                yield weight._params.scale, part
            else:
                yield bias, part


# ---------------------------------------------------------------------------------------------- staging
class Staging:
    """Host -> GPU through two reusable pinned buffers: the CPU fills one while the side stream copies the other.
    The package itself stays pageable (mmap), so Windows never pins gigabytes."""

    def __init__(self, device: torch.device, size: int = STAGING_BYTES):
        self.device, self.size = device, size
        self.bufs = [torch.empty(size, dtype=torch.uint8, pin_memory=True) for _ in range(2)]
        self.host = [b.numpy() for b in self.bufs]
        self.events = [None, None]
        self.turn = 0
        self.stream = torch.cuda.Stream(device)

    def upload(self, arrays: list) -> list:
        offsets, total = [], 0
        for a in arrays:
            offsets.append(total)
            total += (a.size + 255) // 256 * 256
        with torch.cuda.stream(self.stream):
            dst = torch.empty(max(total, 1), dtype=torch.uint8, device=self.device)
        pos = 0
        while pos < total:
            k = self.turn % 2
            self.turn += 1
            if self.events[k] is not None:
                self.events[k].synchronize()  # the side stream has finished reading this buffer
            end = min(total, pos + self.size)
            for a, off in zip(arrays, offsets):
                lo, hi = max(pos, off), min(end, off + a.size)
                if lo < hi:
                    np.copyto(self.host[k][lo - pos:hi - pos], a[lo - off:hi - off])
            with torch.cuda.stream(self.stream):
                dst[pos:end].copy_(self.bufs[k][:end - pos], non_blocking=True)
                ev = torch.cuda.Event()
                ev.record(self.stream)
            self.events[k] = ev
            pos = end
        current = torch.cuda.current_stream(self.device)
        current.wait_stream(self.stream)
        dst.record_stream(current)
        return [dst[off:off + a.size] for a, off in zip(arrays, offsets)]


class Verifier:
    """Debug (CF_H3_ENGINE_VERIFY=<stock target .safetensors>): at every transform, the VRAM bytes must equal the
    module's RAM source before the delta and the stock target file (cast like ComfyUI casts it) after."""

    def __init__(self, path: str):
        self.header, self.data, _ = container.safetensors_header(path)
        self.mm = np.memmap(path, dtype=np.uint8, mode="r")
        self.stats = {"checked": 0, "pre_bad": 0, "post_bad": 0, "bad": []}

    def target(self, name: str, dtype) -> np.ndarray:
        info = self.header[name]
        a, b = info["data_offsets"]
        t = torch.from_numpy(np.array(self.mm[self.data + a:self.data + b])).view(BaseFile.DTYPES[info["dtype"]])
        return _raw(t.to(dtype) if t.dtype != dtype else t)

    def check(self, fm, s, gpu_targets, pre: list) -> None:
        for (t, part), (src, _), p in zip(gpu_targets, fm.targets(s.weight, s.bias), pre):
            ok_pre = np.array_equal(p, _raw(src))
            ok_post = np.array_equal(_raw(t), self.target(part.name, t.dtype))
            self.stats["checked"] += 1
            self.stats["pre_bad"] += not ok_pre
            self.stats["post_bad"] += not ok_post
            if (not ok_pre or not ok_post) and len(self.stats["bad"]) < 20:
                self.stats["bad"].append(f"{part.name}:{'pre' if not ok_pre else ''}{'post' if not ok_post else ''}")


# ---------------------------------------------------------------------------------------------- state
class EngineState:
    def __init__(self, path: str, reader: container.Reader):
        self.path, self.reader = path, reader
        self.home = reader.header["base"]["engine"]
        self.other = reader.header["target"]["engine"]
        self.active = self.home
        self.pending = False  # a switch whose load has not finished: the next load marks everything dirty again
        self.fault_modules: list[FaultModule] = []
        self.swaps: list[tuple[str, bool, torch.Tensor, torch.Tensor]] = []  # (model key, is buffer, home, other)
        self.staging: dict = {}
        self.stats = {"switches": 0, "same_engine_loads": 0, "transforms": 0, "bytes": 0, "seconds": 0.0,
                      "stale_hits": 0}
        self.stale_names: list[str] = []
        self.epoch = 0  # +1 per switch; a VRAM copy faulted in an older epoch holds the other engine's bytes
        self.switch_no = 0  # switches started on this model (CF_H3_ENGINE_DEBUG_SKIP_DIRTY counts these)
        self.mtime = os.path.getmtime(path)
        self.verifier = Verifier(VERIFY) if VERIFY else None

    def transform(self, s, prefetch, device) -> None:
        fm = s.__dict__[FAULT]
        t0 = time.perf_counter()
        weight, bias = comfy.memory_management.interpret_gathered_like([s.weight, s.bias], prefetch["xfer_dest"])
        pre = None
        if self.verifier is not None:
            torch.cuda.synchronize(device) if device.type == "cuda" else None
            pre = [_raw(t) for t, _ in fm.targets(weight, bias)]
        if device.type == "cuda":
            st = self.staging.get(device)
            if st is None:
                st = self.staging[device] = Staging(device)
            dev = st.upload([a for _, p in fm.parts for a in p.arrays])
        else:
            dev = [torch.from_numpy(np.array(a)) for _, p in fm.parts for a in p.arrays]
        i = 0
        for t, part in fm.targets(weight, bias):
            arrays = dev[i:i + len(part.arrays)]
            if FLIP is not None and part.name == FLIP:  # negative control: one wrong bit in this transform's copy
                arrays[0].narrow(0, arrays[0].numel() // 2, 1).bitwise_xor_(1)
            part.apply(t, arrays)
            i += len(part.arrays)
        if (PROFILE or pre is not None) and device.type == "cuda":
            torch.cuda.synchronize(device)
        if pre is not None:
            self.verifier.check(fm, s, list(fm.targets(weight, bias)), pre)
        self.stats["transforms"] += 1
        self.stats["bytes"] += sum(p.nbytes for _, p in fm.parts)
        self.stats["seconds"] += time.perf_counter() - t0

    def take_stats(self) -> dict:
        out = dict(self.stats, seconds=round(self.stats["seconds"], 3))
        if self.stats["stale_hits"]:
            logging.warning("%s %d layer uses read VRAM copies from before the last engine switch (%s): this output "
                            "mixes engines. Please report.", LOG, self.stats["stale_hits"], ", ".join(self.stale_names))
        if self.stale_names:
            out["stale_examples"] = self.stale_names[:10]
        if self.verifier is not None:
            out["verify"] = dict(self.verifier.stats)
        for k in ("transforms", "bytes", "seconds", "stale_hits"):
            self.stats[k] = 0 if k != "seconds" else 0.0
        self.stale_names = []
        return out


def _raw(t: torch.Tensor) -> np.ndarray:
    return t.detach().contiguous().view(torch.uint8).reshape(-1).cpu().numpy()


def attach(patcher, path: str) -> EngineState:
    """Bind a package to the diffusion model behind `patcher` (once per model object; idempotent)."""
    model = patcher.model
    st = getattr(model, STATE, None)
    if st is not None:
        if os.path.normcase(os.path.abspath(st.path)) != os.path.normcase(os.path.abspath(path)):
            raise RuntimeError(f"{LOG} this H3 model already uses {os.path.basename(st.path)}; one package per model")
        if os.path.getmtime(path) != st.mtime:
            raise RuntimeError(f"{LOG} {os.path.basename(path)} changed on disk while loaded; reload the model")
        return st
    if not patcher.is_dynamic():
        raise RuntimeError(f"{LOG} needs ComfyUI dynamic VRAM (comfy-aimdo); this worker loads models statically. "
                           "Load the stock engine file instead.")
    t0 = time.perf_counter()
    reader = container.Reader(path)
    st = EngineState(path, reader)
    dm = model.diffusion_model
    modules = dict(dm.named_modules())
    buffers = dict(dm.named_buffers())
    faults: dict = {}
    base, converted = None, 0
    for name, entry in reader.tensors.items():
        modname, attr = name.rsplit(".", 1) if "." in name else ("", name)
        m = modules.get(modname)
        if m is None:
            raise RuntimeError(f"{LOG} {os.path.basename(path)} does not fit this model: no module {modname!r}")
        key = "diffusion_model." + name
        is_fault = (hasattr(m, "comfy_cast_weights") and attr in ("weight", "bias", "weight_scale")
                    and comfy.model_management.module_size(m) > SMALL)
        if attr == "weight_scale":
            w = m.weight
            if not isinstance(w, QuantizedTensor) or not is_fault:
                raise RuntimeError(f"{LOG} {name}: the model's {modname} is not a quantized cast module")
            src = w._params.scale
        elif is_fault:
            src = getattr(m, attr)
            if isinstance(src, QuantizedTensor):
                src = src._qdata
        elif name in buffers:
            bk = patcher.backup_buffers.get(key)
            src = bk if bk is not None else buffers[name]
        else:
            bk = patcher.backup.get(key)
            src = bk.weight if bk is not None else getattr(m, attr)
        if src is None or src.device.type != "cpu":
            raise RuntimeError(f"{LOG} {name}: source tensor is not in RAM ({None if src is None else src.device})")
        if list(src.shape) != list(entry["shape"]) and attr != "weight_scale":
            raise RuntimeError(f"{LOG} {name}: shape {list(src.shape)} vs package {entry['shape']}")
        raw = _raw(src)
        part = Part(reader, name)
        if src.dtype == BaseFile.DTYPES[entry["dtype"]]:
            if container.probe(raw) != entry["base_probe"]:
                raise RuntimeError(f"{LOG} {name}: this model is not the {st.home} file the package was made from")
            other = None
        else:  # ComfyUI holds a converted copy: rebuild the target in file dtype, convert it the same way
            if base is None:
                base = BaseFile(path, reader.header["base"])
            home_file = base.read(name)
            if not np.array_equal(_raw(home_file.to(src.dtype)), raw):
                raise RuntimeError(f"{LOG} {name}: the loaded {src.dtype} copy is not the {st.home} file's "
                                   f"{entry['dtype']} data cast to {src.dtype}; cannot derive an exact delta")
            target_file = home_file.clone()
            part.apply_cpu(target_file)
            other = target_file.to(src.dtype).contiguous().view(src.shape)
            part = ConvertedPart(name, np.bitwise_xor(raw, _raw(other)))
            converted += 1
        if is_fault:
            fm = faults.get(m)
            if fm is None:
                fm = faults[m] = FaultModule(st, m, modname)
            fm.parts.append(({"weight_scale": "scale"}.get(attr, attr), part))
        else:
            home = src
            if other is None:
                other = torch.from_numpy(raw.copy()).view(src.dtype).view(src.shape)
                part.apply_cpu(other)
            st.swaps.append((key, name in buffers, home, other))
    if base is not None:
        base.close()
    order = {"weight": 0, "scale": 1, "bias": 2}
    for m, fm in faults.items():
        fm.parts.sort(key=lambda wp: order[wp[0]])
        setattr(m, FAULT, fm)
        st.fault_modules.append(fm)
    if FLIP is not None:
        if FLIP not in {p.name for fm in st.fault_modules for _, p in fm.parts}:
            raise RuntimeError(f"{LOG} CF_H3_ENGINE_DEBUG_FLIP={FLIP!r} is not a transformed tensor of this package")
        logging.warning("%s DEBUG negative control: %s gets one flipped delta bit at every transform "
                        "(CF_H3_ENGINE_DEBUG_FLIP); its %s weights are wrong on purpose", LOG, FLIP, st.other)
    if SKIP_DIRTY:
        logging.warning("%s DEBUG negative control: switch %d will not mark VRAM copies dirty "
                        "(CF_H3_ENGINE_DEBUG_SKIP_DIRTY); expect stale hits", LOG, SKIP_DIRTY)
    setattr(model, STATE, st)
    install_hooks()
    log("attached", package=os.path.basename(path), home=st.home, other=st.other,
        fault_modules=len(st.fault_modules), swap_tensors=len(st.swaps), converted_tensors=converted,
        converted_mb=round(sum(p.nbytes for fm in st.fault_modules for _, p in fm.parts
                               if isinstance(p, ConvertedPart)) / 1e6, 1),
        package_gb=round(os.path.getsize(path) / 1e9, 2), seconds=round(time.perf_counter() - t0, 2))
    return st


# ---------------------------------------------------------------------------------------------- hooks
_HOOKS: dict = {}


def _resolve(s, dtype, device, bias_dtype, compute_dtype, want_requant, return_weights=True):
    fm = s.__dict__.get(FAULT)
    if fm is not None:
        prefetch = getattr(s, "_prefetch", None)
        st = fm.state
        if prefetch is not None and not prefetch["resident"]:
            if st.active == st.other and not prefetch.get("_cf_h3_done"):
                st.transform(s, prefetch, torch.device(device) if not isinstance(device, torch.device) else device)
                prefetch["_cf_h3_done"] = True
            fm.epoch = st.epoch
        elif prefetch is not None and fm.epoch != st.epoch:
            st.stats["stale_hits"] += 1  # resident VRAM copy from before the last switch: the wrong engine's bytes
            if len(st.stale_names) < 10:
                st.stale_names.append(fm.name)
    return _HOOKS["resolve"](s, dtype, device, bias_dtype, compute_dtype, want_requant, return_weights=return_weights)


def _cast_bias_weight(s, input=None, dtype=None, device=None, *args, **kwargs):
    fm = s.__dict__.get(FAULT)
    if fm is not None and fm.state.active == fm.state.other:
        dev = device if device is not None else (input.device if input is not None else None)
        if not hasattr(s, "_v") or (dev is not None and comfy.model_management.is_device_cpu(dev)):
            raise RuntimeError(f"{LOG} {fm.state.other} weights only exist on the GPU path of dynamic VRAM; "
                               "this layer was asked for on the CPU or without its VRAM slot")
    return _HOOKS["cast_bias_weight"](s, input, dtype, device, *args, **kwargs)


def _wanted(patcher, st: EngineState) -> str:
    a = patcher.attachments.get(ATTACH)
    return a["engine"] if a else st.home


def _dynamic_load(self, *args, **kwargs):
    st = getattr(self.model, STATE, None)
    if st is None:
        return _HOOKS["dynamic_load"](self, *args, **kwargs)
    want = _wanted(self, st)
    if want not in (st.home, st.other):
        raise RuntimeError(f"{LOG} engine {want!r} is not in {os.path.basename(st.path)}")
    if want == st.active and not st.pending:
        st.stats["same_engine_loads"] += 1
        result = _HOOKS["dynamic_load"](self, *args, **kwargs)
        if want == st.other:
            log("run", engine=want, switched=False, **st.take_stats())
        return result
    t0 = time.perf_counter()
    previous = st.active
    st.pending = True
    st.active = want
    st.epoch += 1
    st.switch_no += 1
    self.restore_loaded_backups()  # sources back on the model (the load below would do the same first)
    for key, is_buffer, home, other in st.swaps:
        value = other if want == st.other else home
        (comfy.utils.set_attr_buffer if is_buffer else comfy.utils.set_attr_param)(self.model, key, value)
    if st.switch_no == SKIP_DIRTY:  # negative control: resident VRAM copies keep the previous engine's bytes
        logging.warning("%s DEBUG negative control: switch %d (%s -> %s) does not mark VRAM copies dirty",
                        LOG, st.switch_no, previous, want)
    elif len(args) >= 5:
        args = args[:4] + (True,) + args[5:]
    else:
        kwargs["dirty"] = True
    stats = st.take_stats()
    result = _HOOKS["dynamic_load"](self, *args, **kwargs)
    if want == st.other:
        missing = [fm for fm in st.fault_modules if not hasattr(fm.module, "_v")]
        if missing:
            raise RuntimeError(f"{LOG} {len(missing)} layers were loaded without a VRAM slot (resizing LoRA?), "
                               f"so {want} cannot be applied to them; engine left dirty")
    st.pending = False
    st.stats["switches"] += 1
    log("switch", engine_from=previous, engine_to=want, switch_ms=round((time.perf_counter() - t0) * 1000, 1),
        previous_run=stats)
    return result


def _static_load(self, *args, **kwargs):
    a = self.attachments.get(ATTACH)
    if a and a["engine"] != a["home"]:
        raise RuntimeError(f"{LOG} {a['engine']} needs the dynamic VRAM loader; this path loads a static copy of "
                           f"the {a['home']} file (hooked conditioning?). Load the stock {a['engine']} file instead.")
    return _HOOKS["static_load"](self, *args, **kwargs)


def install_hooks() -> None:
    if _HOOKS:
        return
    _HOOKS["resolve"] = comfy.ops.resolve_cast_module_with_vbar
    _HOOKS["cast_bias_weight"] = comfy.ops.cast_bias_weight
    _HOOKS["dynamic_load"] = comfy.model_patcher.ModelPatcherDynamic.load
    _HOOKS["static_load"] = comfy.model_patcher.ModelPatcher.load
    comfy.ops.resolve_cast_module_with_vbar = _resolve
    comfy.ops.cast_bias_weight = _cast_bias_weight
    comfy.model_patcher.ModelPatcherDynamic.load = _dynamic_load
    comfy.model_patcher.ModelPatcher.load = _static_load
    log("hooks_installed")
