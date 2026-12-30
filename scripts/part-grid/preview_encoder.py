"""Ephemeral SAM previews. Neither the normal embeddings nor stored masks enter here."""

from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import logging
import threading
import time

import cv2
import numpy as np
from PIL import Image

import onnx_engine as engine


def converted_graph(path):
    # This transformation is specific to the published Small INT8 export.
    # Integer activations are recentred before FP32 products. GPU reduction
    # order can move decision boundaries, so this is never an edit source.
    import onnx
    from onnx import helper as h, numpy_helper as nh

    for suffix, expected in (
        ("", "7100280540d274d3b05551b452f8ee09254fcd98e0ec10f0696bf704a147291b"),
        ("_data", "95f8bf65fb498976bd76e7dc2fd3c7fc0dd1bd2dd38b939fbad2621666cb0967"),
    ):
        with open(path + suffix, "rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
                raise ValueError("Unsupported encoder revision")
    model = onnx.load(path)
    g = model.graph
    orig = list(g.node)
    del g.node[:]
    del g.value_info[:]
    const = {v.name: v for v in g.initializer}
    for k, v in [("qmin", 0.0), ("qmax", 255.0), ("qone", 1.0)]:
        g.initializer.append(nh.from_array(np.array(v, np.float32), k))
    for n in orig:
        if n.op_type == "DynamicQuantizeLinear":
            (x,) = n.input
            q, s, z = n.output

            def op(kind, inputs, out, **kw):
                g.node.append(h.make_node(kind, inputs, [out], name=out + "_op", **kw))
                return out

            low = op(
                "Min", [op("ReduceMin", [x], q + "_lo", keepdims=0), "qmin"], q + "_min"
            )
            high = op(
                "Max", [op("ReduceMax", [x], q + "_hi", keepdims=0), "qmin"], q + "_max"
            )
            span = op("Sub", [high, low], q + "_span")
            raw = op("Div", [span, "qmax"], q + "_raw")
            op("Where", [op("Equal", [raw, "qmin"], q + "_iszero"), "qone", raw], s)
            op("Round", [op("Div", [op("Neg", [low], q + "_neg"), s], q + "_z")], z)
            divided = op("Mul", [x, op("Div", ["qone", s], q + "_rec")], q + "_scaled")
            rounded = op("Round", [divided], q + "_rounded")
            shifted = op("Add", [rounded, z], q + "_shifted")
            sat = op("Clip", [shifted, "qmin", "qmax"], q + "_sat")
            op("Sub", [sat, z], q)
        elif n.op_type in ["MatMulInteger", "ConvInteger"]:
            x, w, z, wz = n.input
            if np.any(nh.to_array(const[wz])):
                raise ValueError("Expected symmetric integer weights")
            wt = const[w]
            wt.CopyFrom(nh.from_array(nh.to_array(wt).astype(np.float32), w))
            n.op_type = n.op_type.replace("Integer", "")
            del n.input[2:]
            g.node.append(n)
        else:
            g.node.append(n)
    used = {key for node in g.node for key in node.input}
    for tensor in list(g.initializer):
        if tensor.name not in used:
            g.initializer.remove(tensor)
    onnx.checker.check_model(model)
    return model.SerializeToString()


class PreviewEncoder(engine.GridDecoder):
    """Use the same bounded staging, CUDA admission and idle eviction as the decoder."""

    model_name = "vision_encoder_int8.onnx"

    def __init__(self, model):
        super().__init__()
        self.model = model
        self.entry = None
        # CUDA creates thread-local resources. Keep startup, primers and
        # live prompts on one warm thread instead of paying setup per image.
        self.executor = ThreadPoolExecutor(
            max_workers=1, thread_name_prefix="part-preview"
        )
        self.lane = threading.Lock()
        self.pointer = threading.Lock()
        self.focus = None
        self.grid = threading.Lock()
        self.runs = 0

    def can_stage(self):
        return engine._cuda_headroom(5120)

    def create_session(self, path, options, providers):
        return self.executor.submit(
            self._create_session, path, options, providers
        ).result(timeout=26)

    def _create_session(self, path, options, providers):
        providers[0][1]["gpu_mem_limit"] = 3 * 1024**3
        session = engine.ort.InferenceSession(
            converted_graph(path), sess_options=options, providers=providers
        )
        if session.get_providers()[0] != "CUDAExecutionProvider":
            raise RuntimeError("Preview encoder requires CUDA")
        session.disable_fallback()
        if [out.name for out in session.get_outputs()] != self.model._enc_outs:
            raise ValueError("Unexpected encoder features")
        # Pay CUDA kernel setup at service startup, without retaining a picture.
        dummy = np.zeros((engine.SIZE, engine.SIZE, 3), np.uint8)
        features = self.model.encode_session(dummy, session)
        engine.holes.lab_of(dummy)
        if self.model.grid_decoder.session is not None:
            self.model._decode_one(features, 0.5, 0.5, {})
        return session

    def release(self, failed=False):
        super().release(failed)
        self.entry = None

    @property
    def ready(self):
        return self.session is not None and self.model.grid_decoder.session is not None

    def yield_to_pointer(self, data):
        # Saturating every CPU core during GPU submission can more than
        # double first feedback. Only a live probe of these exact bytes gets
        # priority. No fixed sleep, no wait on surrounding/background grids.
        focus = self.focus
        if focus is not None and focus[0] == data:
            focus[1].wait(timeout=0.30)
            return True
        return False

    def prepare(self, data, rgb):
        """Share the original read's decoded pixels on an idle preview lane."""
        if self.yield_to_pointer(data):
            return
        if not self.ready or self.pointer.locked() or self.lane.locked():
            return

        def prime():
            # A stalled native call cannot hold up the authoritative reader.
            timer = threading.Timer(2, self.release, kwargs={"failed": True})
            timer.daemon = True
            timer.start()
            try:
                self._read(data, None, time.monotonic() + 1, rgb)
            finally:
                timer.cancel()

        self.executor.submit(prime)

    def read(self, data, point, deadline):
        # One active pointer and at most one grid. A pointer interrupts
        # a surrounding grid between prompts. Both may join a primed encoder.
        gate = self.pointer if point is not None else self.grid
        if not gate.acquire(blocking=False):
            return None
        if point is not None:
            self.focus = (data, threading.Event())
        try:
            return self.executor.submit(self._read, data, point, deadline, None).result(
                timeout=1.05
            )
        except TimeoutError:
            self.release(failed=True)
            return None
        finally:
            if point is not None:
                self.focus[1].set()
                self.focus = None
            gate.release()

    def _read(self, data, point, deadline, prepared_rgb):
        if not self.ready or not self.lane.acquire(blocking=False):
            return None
        try:
            session = self.session

            def check():
                if (
                    time.monotonic() >= deadline
                    or session is not self.session
                    or not self.ready
                ):
                    raise TimeoutError()

            check()
            key = hashlib.sha256(data).digest()
            entry = self.entry
            rgb = prepared_rgb
            missing = entry is None or entry[0] != key
            if rgb is None and (missing or point is None):
                with Image.open(io.BytesIO(data)) as picture:
                    rgb = np.asarray(picture.convert("RGB"))
            if missing:
                check()
                img = cv2.resize(
                    rgb, (engine.SIZE, engine.SIZE), interpolation=cv2.INTER_LINEAR
                )
                features = self.model.encode_session(img, session)
                self.runs += 1
                enc = {
                    "out_names": self.model._enc_outs,
                    "lab": engine.holes.lab_of(rgb),
                }
                entry = (key, features, enc)
                with self._lock:
                    check()
                    self.entry = entry
            if prepared_rgb is not None:
                return None
            _, features, enc = entry
            check()
            if point is not None:
                packed = self.model.point_parts_rgb(
                    enc, *point, size=engine.OUT, feats_f32=features, resident={}
                )
            else:

                def yield_grid():
                    check()
                    if self.pointer.locked():
                        raise TimeoutError()

                packed, _, _ = self.model.part_grid_rgb(
                    rgb,
                    enc=enc,
                    feats_f32=features,
                    should_yield=yield_grid,
                    anchor_preview=True,
                )
            check()
            return packed
        except (TimeoutError, OSError, ValueError):
            return None
        except Exception as exc:
            logging.warning(
                "Disabling CUDA previews. Normal selection remains available: %s", exc
            )
            self.release(failed=True)
            return None
        finally:
            self.lane.release()
