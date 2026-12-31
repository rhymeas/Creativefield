"""Capture the pinned Small encoder into one CUDA graph with reusable storage.

The ONNX shapes and supported operations below belong to one checked export.
The CPU reference remains available for every other model, device and failure.
"""

import ctypes as ct
from contextlib import contextmanager
import logging
import time
import numpy as np
import onnx
from onnx import numpy_helper as nh
import torch
import torch.nn.functional as F
from selector_kernels import launch, ptr
from grid_replay import probe, signatures


def as_gpu(v):
    return torch.tensor(v, device="cuda", dtype=torch.float32)


def setup(graph):
    allnodes = list(graph.graph.node)
    packed_inputs = {n.input[0] for n in allnodes if n.op_type == "MatMulInteger"}
    prev = {k: n for n in allnodes for k in n.output}
    arrays = {a.name: nh.to_array(a) for a in graph.graph.initializer}
    weights = {n.input[1] for n in allnodes if n.op_type == "MatMulInteger"}
    tensors = {
        k: (v if v.dtype == np.int64 or v.dtype == np.int32 else as_gpu(v))
        for k, v in arrays.items()
        if k not in weights
    }
    steps = []
    skip = 0
    for i, n in enumerate(allnodes):
        if i < skip:
            continue
        attrs = {a.name: onnx.helper.get_attribute_value(a) for a in n.attribute}
        ins = list(n.input)
        outputs = list(n.output)
        op = n.op_type
        if op == "MatMul" and allnodes[i + 1].op_type == "Softmax":
            # MLAS folds both multipliers into the dot product's final scale.
            op = "Attention"
            ins = [prev[k].input[0] for k in n.input] + [allnodes[i + 2].input[1]]
            outputs = list(allnodes[i + 2].output)
            skip = i + 3
        if op == "DynamicQuantizeLinear":
            attrs["packed"] = outputs[0] in packed_inputs
        if op == "Resize":
            attrs["ratio"] = tuple(map(float, arrays[ins[2]][2:]))
        if op == "MatMulInteger":
            weight = arrays[ins[1]]
            if weight.dtype != np.int8 or np.any(arrays[ins[3]]):
                raise ValueError("Expected symmetric INT8 weights")
            tensors[ins[1]] = torch.tensor(weight.T.copy(), device="cuda").T
            attrs["weight_sum"] = as_gpu(weight.sum(axis=0))
            # The pinned exporter places scale multiplication immediately
            # after each integer product. Fold the pointwise consumers too.
            ins.extend(allnodes[i + 2].input)
            end = i + 3
            add = allnodes[end + 1]
            bias = (
                add.input[0] if add.op_type == "Add" and add.input[0] in arrays else ""
            )
            if bias:
                end += 1
            ins.append(bias)
            attrs["gelu"] = (
                allnodes[end + 1].op_type == "Div"
                and allnodes[end + 2].op_type == "Erf"
            )
            if attrs["gelu"]:
                end += 5
            outputs = list(allnodes[end].output)
            skip = end + 1
        if op in ("ConvInteger", "MatMulInteger"):
            mat = arrays[ins[1]].astype(np.int32)
            if op == "ConvInteger":
                # AVX2 only saturates adjacent u8*s8 pairs on the packed path.
                # The patch and the highest-resolution skip branch don't use it.
                direct = ("patch_embed.", "neck.convs.3.", "mask_decoder.conv_s0.")
                mat = None if any(s in ins[1] for s in direct) else mat[:, :, 0, 0].T
            if mat is not None:
                # Most weights can never reach int16 saturation, even at 255.
                j, k = np.where(abs(mat[0::2] + mat[1::2]) > 128)
                if len(j):
                    attrs["pairs"] = (
                        torch.tensor(j * 2, device="cuda"),
                        torch.tensor(k, device="cuda"),
                        as_gpu(mat[2 * j, k]),
                        as_gpu(mat[2 * j + 1, k]),
                    )
        steps.append((op, ins, outputs, attrs, i))
    last = {
        k: i for op, ins, outs, p, i in steps for k in ins if k not in tensors and k
    }
    return tensors, steps, last


def attention(x, b, v):
    a = x.contiguous()
    b = b.contiguous()
    v = v.contiguous()
    M, K = a.shape[-2:]
    N = b.shape[-1]
    H = a.numel() // M // K
    if K != 96 or b.shape[-2] != K or list(v.shape[-2:]) != [N, K]:
        raise ValueError("attention shape")
    o = torch.empty_like(a)

    def gemm(x, w, y, m, k, n, alpha):
        launch(
            "mm",
            H * ((m + 31) // 32) * ((n + 31) // 32),
            [ptr(p.data_ptr()) for p in (x, w, y)]
            + [ct.c_int(m), ct.c_int(k), ct.c_int(n), ct.c_float(alpha)],
        )

    if N != 4096:
        scores = torch.empty([H, M, N], device="cuda")
        gemm(a, b, scores, M, K, N, 0.102062061)
        softmax(scores)
        gemm(scores, v, o, M, N, K, 1.0)
        return o

    # Tile query rows only. Every query still sees all 4096 keys in the
    # same order. Recycle the scores instead of keeping a 512 MiB matrix.
    tile = 1024
    scores = torch.empty([H, tile, N], device="cuda")
    queries = a.reshape(H, M, K)
    keys = b.reshape(H, K, N)
    values = v.reshape(H, N, K)
    for row in range(0, M, tile):
        target = o.reshape(H, M, K)[:, row : row + tile]
        torch.bmm(queries[:, row : row + tile], keys, out=scores)
        scores.mul_(0.102062061)
        softmax(scores)
        # MLAS accumulates 128 terms at a time, in increasing block order.
        for start in range(0, N, 128):
            partial = torch.bmm(
                scores[:, :, start : start + 128], values[:, start : start + 128]
            )
            if start == 0:
                target.copy_(partial)
            else:
                target.add_(partial)
    return o


def softmax(scores):
    cols = scores.shape[-1]
    rows = scores.numel() // cols
    launch(
        "sm",
        (rows + 15) // 16,
        [ptr(scores.data_ptr()), ptr(scores.data_ptr()), ct.c_int(cols), ct.c_int(rows)],
    )


def calc(op, args, p):
    a = args[0]
    if op == "DynamicQuantizeLinear":
        lo, hi = torch.aminmax(a)
        a = a.contiguous()
        q = torch.empty_like(a, dtype=torch.int8 if p["packed"] else torch.float32)
        s = torch.empty_like(lo)
        z = torch.empty_like(lo)
        launch(
            "quant",
            (a.numel() + 127) // 128,
            [ptr(v.data_ptr()) for v in [a, lo, hi, q, s, z]]
            + [ct.c_int(a.numel()), ct.c_int(p["packed"])],
        )
        return q, s, z
    if op in ("MatMulInteger", "ConvInteger"):
        x, w, z, _ = args[:4]
        conv = op == "ConvInteger"
        if conv:
            out = F.conv2d(x, w, stride=p["strides"], padding=p["pads"][:2])
        else:
            # q-z may not fit in signed bytes. Recenter at 128 exactly and
            # restore the missing constant once per output column.
            out = torch._int_mm(x.reshape(-1, x.shape[-1]), w).view(
                *x.shape[:-1], w.shape[1]
            )
        if "pairs" in p:
            j, k, u, v = p["pairs"]
            x = x.movedim(1, -1) if conv else x
            offset = z if conv else 128.0
            pair = (x.index_select(-1, j).float() + offset) * u + (
                x.index_select(-1, j + 1).float() + offset
            ) * v
            target = out.movedim(1, -1) if conv else out
            target.index_add_(-1, k, (pair.clamp(-32768, 32767) - pair).to(out.dtype))
        if conv:
            return out
        result = torch.empty_like(out, dtype=torch.float32)
        buffers = (out, p["weight_sum"], z, *args[4:], result)
        launch(
            "project",
            (out.numel() + 127) // 128,
            [ptr(v.data_ptr()) if v is not None else ptr() for v in buffers]
            + [ct.c_int(out.shape[-1]), ct.c_int(out.numel()), ct.c_int(p["gelu"])],
        )
        return result
    if op == "LayerNormalization":
        a = a.contiguous()
        o = torch.empty_like(a)
        cols = a.shape[-1]
        if a.numel() // cols % 16 or cols % 8:
            raise ValueError("normalization shape")
        launch(
            "ln",
            a.numel() // cols // 16,
            [ptr(v.data_ptr()) for v in (a, args[1], args[2], o)]
            + [ct.c_int(cols), ct.c_float(p["epsilon"])],
        )
        return o
    if op == "Attention":
        return attention(*args)
    if op == "Reshape":
        return a.reshape(tuple(args[1]))
    if op == "Transpose":
        return a.permute(p["perm"])
    if op == "Shape":
        return np.array(a.shape, dtype=np.int64)
    if op == "Gather":
        return np.take(a, args[1], axis=p["axis"])
    if op == "Concat":
        return np.concatenate(args, axis=p["axis"])
    if op == "Unsqueeze":
        return np.expand_dims(a, tuple(args[1]))
    if op == "Squeeze":
        return a.squeeze(int(args[1][0]))
    if op == "Split":
        return torch.split(a, args[1].tolist(), dim=p["axis"])
    if op == "Slice":
        idx = [slice(None)] * a.ndim
        if len(args) == 4:
            args.append(np.ones_like(args[1]))
        for start, stop, axis, step in zip(*args[1:]):
            idx[axis] = slice(start, stop, step)
        return a[tuple(idx)]
    if op == "Pad":
        left, right = np.split(args[1], 2)
        return F.pad(a, tuple(v for pair in zip(left[::-1], right[::-1]) for v in pair))
    if op == "MaxPool":
        return F.max_pool2d(a, p["kernel_shape"], p["strides"])
    if op == "Resize":
        return F.interpolate(a, scale_factor=p["ratio"], mode="nearest")
    if op == "Cast":
        return a
    if op == "Mul":
        return a * args[1]
    if op == "Add":
        return a + args[1]
    if op == "Div":
        return a // args[1]
    raise ValueError(op)


def forward(value, plan, names):
    tensors, steps, last = plan
    env = {**tensors, "": None, "pixel_values": value}
    for op, ins, outs, p, i in steps:
        args = [env[k] for k in ins]
        r = calc(op, args, p)
        env.update(zip(outs, [r] if len(outs) == 1 else r))
        for k in set(ins):
            if last.get(k) == i:
                del env[k]
    return [env[k].contiguous() for k in names]


@contextmanager
def full_precision():
    matmul = torch.backends.cuda.matmul.allow_tf32
    conv = torch.backends.cudnn.allow_tf32
    try:
        torch.backends.cuda.matmul.allow_tf32 = False
        torch.backends.cudnn.allow_tf32 = False
        yield
    finally:
        torch.backends.cuda.matmul.allow_tf32 = matmul
        torch.backends.cudnn.allow_tf32 = conv


def invalidated(error):
    return ("cudaErrorStreamCaptureInvalidated" in str(error)
            or "previous error during capture" in str(error))


class ExactEncoder:
    """All calls are serialized on the preview executor. Replays copy outputs out."""

    qualified = True

    def __init__(self, model, reference):
        import onnx_engine as engine

        if not torch.cuda.is_available() or torch.cuda.get_device_capability() < (8, 0):
            raise RuntimeError("CUDA graph unavailable")
        self.names = tuple(model._enc_outs)
        self.stream = torch.cuda.Stream()
        self.runs = 0
        self.last = None
        # Compute these exact float32s once rather than four passes per image.
        table = np.arange(256, dtype=np.float32)[:, None] * np.float32(1.0 / 255)
        self.lookup = tuple(
            np.ascontiguousarray(c)
            for c in ((table - engine._MEAN) * engine._INV_STD).T
        )
        graph = onnx.load(model.enc_path)
        with full_precision():
            with torch.cuda.stream(self.stream):
                # Captured kernels reference these weights and pair indices by address.
                self.plan = setup(graph)
                self.input = torch.zeros(1, 3, 1024, 1024, device="cuda")
                forward(self.input, self.plan, self.names)
                self.stream.synchronize()
            self._record()
        torch.cuda.empty_cache()
        if signatures(self.encode(probe())) != reference.result(timeout=12):
            raise RuntimeError("Full precision selector self-test mismatch")
        self.last = None
        self.runs = 0
        self.reserved_mb = round(torch.cuda.memory_reserved() / 2**20)
        self.last_activity = time.monotonic()

    def _record(self):
        # The very same plan already ran on this stream during priming.
        # An invalidated recording has no usable outputs. Run the plan
        # directly and require the normal full feature check before use.
        self.capture = None
        for attempt in range(2):
            graph = torch.cuda.CUDAGraph()
            try:
                with torch.cuda.stream(self.stream), torch.cuda.graph(
                    graph, stream=self.stream, capture_error_mode="thread_local"
                ):
                    outputs = forward(self.input, self.plan, self.names)
            except RuntimeError as exc:
                if not invalidated(exc):
                    raise
            else:
                self.capture = graph
                self.outputs = outputs
                return
            del graph
            self._recover_stream()
            if not attempt:
                logging.warning("Selector recording invalidated. Retrying once on a fresh stream.")
        logging.warning("Recording still unavailable. Checking direct CUDA execution.")

    def _recover_stream(self):
        # CUDA can report the invalidation again at the next kernel launch.
        # Only tolerate this specific delayed error, once. Require a completed
        # operation on a clean stream before touching graph or image data.
        for attempt in range(2):
            self.stream = torch.cuda.Stream()
            try:
                with torch.cuda.stream(self.stream):
                    torch.aminmax(self.input)
                    self.stream.synchronize()
                return
            except RuntimeError as exc:
                if attempt or not invalidated(exc):
                    raise

    def park(self):
        self.last = None
        return torch.cuda.mem_get_info()[0]

    def wake(self):
        # WDDM can submit the entire replay at idle clocks. Touch the input
        # and run its first reduction while the caller decodes the file.
        # Only on demand after a pause, never a timer or a keep-alive loop.
        now = time.monotonic()
        if now - self.last_activity < 1:
            return
        self.last_activity = now
        with torch.cuda.stream(self.stream):
            self.input.zero_()
            torch.aminmax(self.input)
            self.stream.synchronize()

    def get_providers(self):
        return ["CUDAExecutionProvider"]

    def encode(self, img):
        import cv2

        if self.last is not None and np.array_equal(self.last[0], img):
            return self.last[1]
        if img.shape != (1024, 1024, 3) or img.dtype != np.uint8:
            raise ValueError("Expected 1024 RGB pixels")
        pixels = np.empty((1, 3, 1024, 1024), np.float32)
        for i, channel in enumerate(cv2.split(img)):
            cv2.LUT(channel, self.lookup[i], dst=pixels[0, i])
        with torch.cuda.stream(self.stream):
            self.input.copy_(torch.from_numpy(pixels))
            if self.capture is None:
                with full_precision():
                    outputs = forward(self.input, self.plan, self.names)
            else:
                self.capture.replay()
                outputs = self.outputs
            features = {k: v.cpu().numpy() for k, v in zip(self.names, outputs)}
        self.last = (img, features)
        self.last_activity = time.monotonic()
        self.runs += 1
        return features
