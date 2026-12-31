"""Replay the fixed one-point decoder. Coordinates and embeddings change in place."""

import hashlib
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
import threading
import numpy as np

# ORT captures in global mode. After idle eviction both sessions are already
# imported and can reach capture at the same time, invalidating both graphs.
capture_lock = threading.Lock()
# CUDA graph state belongs to the calling thread. Creating the graph on a
# short-lived staging thread left the first HTTP request to capture again
# while the image encoder was being recorded. Keep every binding on one lane.
_prompts = ThreadPoolExecutor(max_workers=1, thread_name_prefix="part-prompts")
_runtime_lock = threading.Lock()
_runtime = None


def preload_runtime(ort):
    """CUDA libraries live in the process, not in a model session."""
    global _runtime
    with _runtime_lock:
        if _runtime is not ort and hasattr(ort, "preload_dlls"):
            ort.preload_dlls()
            _runtime = ort


def probe():
    return np.random.default_rng(1234).integers(
        0, 256, size=(1024, 1024, 3), dtype=np.uint8
    )


def signatures(values):
    return {
        k: hashlib.sha256(np.ascontiguousarray(v)).digest() for k, v in values.items()
    }


@lru_cache(maxsize=1)
def reference_signatures(model):
    # Keep only the hashes across idle eviction. No user's picture is retained.
    return signatures(model._run_encoder(probe()))


def _fixed_graph(path):
    import onnx

    for suffix, expected in (
        ("", "079c59b261f723ff5c6a125e69b0170a957b21c58738c28d2b0394ecd0587d7f"),
        ("_data", "f9e59a584ab8ced21fa812c211bc01084204db1c9e92a5ef4fb3a49972b4e864"),
    ):
        with open(path + suffix, "rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
                raise ValueError("Unknown point decoder")
    model = onnx.load(path)
    g = model.graph
    for item in list(g.input):
        if item.name in ("input_labels", "input_boxes"):
            value = (
                np.ones((1, 1, 1), np.int64)
                if item.name == "input_labels"
                else np.empty((1, 0, 4), np.float32)
            )
            g.initializer.append(onnx.numpy_helper.from_array(value, item.name))
            g.input.remove(item)
        else:
            for dim in item.type.tensor_type.shape.dim:
                if dim.dim_param:
                    dim.dim_value = 1
    return model.SerializeToString()


class PromptReplay:
    """CUDA graph addresses must stay fixed. Serialize overlapping callers and
    re-upload whenever a different grid/hover takes over between two prompts."""

    fixed_prompts = True

    def __init__(self, path, options, providers):
        _prompts.submit(self._stage, path, options, providers).result(timeout=20)

    def _stage(self, path, options, providers):
        import onnxruntime as ort

        gpu, settings = providers[0]
        self.session = ort.InferenceSession(
            _fixed_graph(path),
            sess_options=options,
            providers=[(gpu, {**settings, "enable_cuda_graph": "1"}), *providers[1:]],
        )
        if self.get_providers()[0] != gpu:
            raise RuntimeError("No CUDA")
        self.session.disable_fallback()
        self.lock = threading.Lock()
        self.current = None
        self.binding = self.session.io_binding()
        self.inputs = {}
        for item in self.session.get_inputs():
            value = ort.OrtValue.ortvalue_from_shape_and_type(
                item.shape, np.float32, "cuda", 0
            )
            self.inputs[item.name] = value
            self.binding.bind_ortvalue_input(item.name, value)
        self.outputs = {}
        shapes = {
            "pred_masks": (1, 1, 3, 256, 256),
            "iou_scores": (1, 1, 3),
            "object_score_logits": (1, 1, 1),
        }
        for item in self.session.get_outputs():
            value = ort.OrtValue.ortvalue_from_shape_and_type(
                shapes[item.name], np.float32, "cuda", 0
            )
            self.outputs[item.name] = value
            self.binding.bind_ortvalue_output(item.name, value)
        # Capture without holding up a user's first prompt.
        sample = {k: np.zeros(v.shape(), np.float32) for k, v in self.inputs.items()}
        resident = {}
        for _ in range(3):
            self._run(sample, list(self.outputs), resident)
        self.current = None

    def get_providers(self):
        return self.session.get_providers()

    def run(self, feed, outputs, resident):
        return _prompts.submit(self._run, feed, outputs, resident).result(timeout=2)

    def _run(self, feed, outputs, resident):
        with self.lock:
            if resident is not self.current:
                self.current = None
                for name, buffer in self.inputs.items():
                    if name != "input_points":
                        buffer.update_inplace(np.ascontiguousarray(feed[name]))
                self.current = resident
            self.inputs["input_points"].update_inplace(feed["input_points"])
            self.session.run_with_iobinding(self.binding)
            return [self.outputs[k].numpy() for k in outputs]
