"""One serial CUDA lane. Only a qualified full encoder can supply edit features."""

from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
import hashlib
import io
import logging
import os
import threading
import time

import cv2
import numpy as np
from PIL import Image

import onnx_engine as engine


def verify_export(path):
    for suffix, expected in (
        ("", "7100280540d274d3b05551b452f8ee09254fcd98e0ec10f0696bf704a147291b"),
        ("_data", "95f8bf65fb498976bd76e7dc2fd3c7fc0dd1bd2dd38b939fbad2621666cb0967"),
    ):
        with open(path + suffix, "rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
                raise ValueError("Unsupported encoder revision")


def converted_graph(path):
    # The approximate ONNX fallback is for provisional highlights only.
    import onnx
    from onnx import helper as h, numpy_helper as nh

    verify_export(path)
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


class IdleRecovery:
    """One opportunity per qualified preload or subsequent demand.

    Owned by the existing idle sweep. Staging never resets the idle clock.
    No background probes after the normal expiry or an explicit idle policy.
    """

    def __init__(self, enabled):
        self.enabled = enabled
        self.pending = self.attempted = None
        self.clear_samples = 0

    def evicted(self, used, qualified):
        # A verified startup preload can be evicted before its first photo.
        if self.enabled and qualified and used != self.attempted:
            self.pending = used
            self.clear_samples = 0

    def ready(self, used, remaining, physical, commit):
        if self.pending is None:
            return False
        # A newer request owns its own staging. Allow a full startup deadline.
        if used != self.pending or remaining <= 30:
            self.pending = None
            return False
        if (physical is None or physical < 0.35 or commit is None or commit < 0.15
                or not engine._cuda_headroom(8192, max_busy=30)):
            self.clear_samples = 0
            return False
        self.clear_samples += 1
        if self.clear_samples < 2:
            return False
        self.pending = None
        self.attempted = used
        return True


class PreviewEncoder(engine.GridDecoder):
    """Use the same bounded staging, CUDA admission and idle eviction as the decoder."""

    model_name = "vision_encoder_int8.onnx"

    def __init__(self, model):
        super().__init__()
        self.model = model
        self.reference = None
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

    def stage_selector(self):
        """Restore an already verified pair without building a CPU encoder first."""
        model = self.model
        model.grid_decoder.stage(model.dec_path)
        restore = self.reference is not None and not self.failed
        if restore:
            self.stage(model.enc_path)
        if not model.ready:
            model.ensure_loaded(decoder_only=restore and (self.loading is not None or self.exact))
        if not restore:
            self.stage(model.enc_path)

    def create_session(self, path, options, providers):
        return self.executor.submit(
            self._create_session, path, options, providers
        ).result(timeout=26)

    def _create_session(self, path, options, providers):
        if os.name == "nt" and engine.ort.__version__ == "1.31.1":
            verify_export(path)
            try:
                # Start reference inference before importing the GPU library.
                from grid_replay import capture_lock, reference_signatures

                reference = self.reference or self.model.image_pool.submit(
                    reference_signatures, self.model
                )
                # OpenCV builds its Lab tables lazily. Overlap them with graph
                # capture rather than making the first picture wait for them.
                tables = self.model.image_pool.submit(
                    engine.holes.lab_of, np.zeros((512, 512, 3), np.uint8)
                )
                from exact_encoder import ExactEncoder

                with capture_lock:
                    session = ExactEncoder(self.model, reference)
                tables.result(timeout=2)
                # Only the completed hashes of the synthetic probe survive.
                # Every rebuild still verifies the export and runs the probe.
                self.reference = reference
                logging.info(
                    "Qualified full-map CUDA %s (torch allocator reserved %d MiB)",
                    "graph" if session.capture is not None else "direct", session.reserved_mb
                )
                return session
            except Exception as exc:
                logging.warning("Full-map CUDA unavailable. Keeping CPU edits: %s", exc)
            self._trim_cuda()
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
        trim = self.exact
        super().release(failed)
        self.entry = None
        if trim:
            self.executor.submit(self._trim_cuda)

    def park(self, ram_free, commit_free, *, idle_seconds=None):
        """Drop picture references while keeping qualified, address-bound
        graphs on roomy machines. No replay or clock boost during rest."""
        decoder = self.model.grid_decoder.session
        # Startup needs headroom for graph capture (15%). An existing
        # graph needs no capture allocation. Leave a buffer above the
        # 10% emergency release even when another process starts up.
        # A short dip in host memory does not require rebuilding two
        # address-bound GPU graphs. Discard the duplicate CPU encoder
        # instead. Never extend the five-minute low-memory deadline.
        trim = (idle_seconds is not None and idle_seconds < 300
                and ram_free is not None and 0.25 <= ram_free < 0.35)
        if (not self.exact or not getattr(type(decoder), "fixed_prompts", False)
                or ram_free is None or (ram_free < 0.35 and not trim)
                or commit_free is None or commit_free < 0.125
                or self.lane.locked() or self.pointer.locked() or self.grid.locked()):
            return False
        session = self.session
        try:
            # Use the existing CUDA thread and idle sweep, never start a
            # new context or a background inference loop to maintain clocks.
            free = self.executor.submit(session.park).result(timeout=0.5)
        except Exception:
            return False
        if free < 8 * 1024**3 or session is not self.session:
            return False
        self.entry = None
        decoder.current = None
        self.model._last_rgb = self.model._last_features = None
        if trim and self.model.loaded:
            self.model._enc_sess = None
            logging.info("Idle selector released CPU encoder, retaining verified CUDA graphs.")
        return True

    @staticmethod
    def _trim_cuda():
        import sys
        import gc

        torch = sys.modules.get("torch")
        if torch is not None and torch.cuda.is_initialized():
            from grid_replay import capture_lock

            with capture_lock:
                gc.collect()
                torch.cuda.empty_cache()

    @property
    def exact(self):
        return getattr(type(self.session), "qualified", False)

    def image_features(self, img):
        """Let an encoder finishing qualification help an already open picture."""
        ticket = self.loading
        if ticket is None:
            return self.features(img)

        # Start the normal CPU work immediately. Never terminate a shared
        # RunOptions instance (the qualification probe uses the same model).
        options = engine.encoder_options()
        cpu = self.model.image_pool.submit(
            self.model.encode_session, img, self.model._enc_sess, options
        )
        wait((ticket, cpu), return_when=FIRST_COMPLETED)
        if not cpu.done() and self.exact:
            result = self.features(img, cpu)
            if result is not None:
                if not cpu.done() and not cpu.cancel():
                    options.terminate = True
                return result
        return cpu.result()

    def features(self, img, cpu=None):
        session = self.session
        if not getattr(type(session), "qualified", False):
            return None
        try:
            job = self.executor.submit(session.encode, img)
            if cpu is not None:
                done, _ = wait((job, cpu), timeout=1.2, return_when=FIRST_COMPLETED)
                if cpu in done and cpu.exception() is None:
                    job.cancel()
                    return None
                if not done:
                    raise TimeoutError()
            result = job.result(timeout=1.2)
            return result if session is self.session else None
        except Exception as exc:
            logging.warning("Retrying full image on CPU: %s", exc)
            if session is self.session:
                self.release(failed=True)
            return None

    def wake(self):
        session = self.session
        if getattr(type(session), "qualified", False):
            self.executor.submit(session.wake)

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
        if self.exact:
            return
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
        # The final grid is already in progress. Never race it with a second
        # adaptive sweep. A single prompt can still share the same exact image.
        if point is None and self.exact:
            return None
        # One active pointer and at most one grid. A pointer interrupts
        # a surrounding grid between prompts. Both may join a primed encoder.
        gate = self.pointer if point is not None else self.grid
        if not gate.acquire(blocking=False):
            return None
        if point is not None:
            self.focus = (data, threading.Event())
        try:
            if self.exact:
                self.wake()
                # Only encode on the serial executor. The pointer's cleanup
                # and PNG must never queue ahead of the full grid.
                return self._read(data, point, deadline, None, exact=True)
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

    def _read(self, data, point, deadline, prepared_rgb, *, exact=False):
        if not self.ready or not self.lane.acquire(blocking=False):
            return None
        try:
            session = self.session
            # A staged session may have changed while the preview was queued.
            # Never submit another encode from inside the serial GPU executor.
            if exact != getattr(type(session), "qualified", False):
                return None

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
                if exact:
                    features = self.features(img)
                    if features is None:
                        return None
                else:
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
