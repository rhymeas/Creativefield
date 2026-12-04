"""python -I scripts/part-grid/test_analyzers.py  (ComfyUI's python: numpy, cv2; no torch, no model files needed)."""
import math, pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import numpy as np
import analyzer_face as face
import analyzers

# The warp samples the source in pixel-index coordinates: a 2x zoom centred on (40, 20) puts that pixel in the middle.
src = np.zeros((64, 96, 3), np.uint8)
src[20, 40] = 255
out = face.warp(src, 40.0, 20.0, 0.5, 0.5, 0.0, 32, 0)
assert out[16, 16, 0] == 255, np.argwhere(out[..., 0] == out[..., 0].max())

# Turned by 90 degrees the crop's x axis runs down the source.
grad = np.tile(np.arange(64, dtype=np.uint8)[:, None, None], (1, 64, 3))  # value = row
turned = face.warp(grad, 32.0, 32.0, 1.0, 1.0, math.pi / 2, 16, 0)
assert turned[8, 12, 0] > turned[8, 4, 0], turned[8, :, 0]

# Weighted NMS keeps one box per face, the score-weighted mean of the overlapping ones.
a = np.zeros(17, np.float32); a[:4] = [0.1, 0.1, 0.3, 0.3]; a[16] = 0.9
b = a.copy(); b[:4] = [0.12, 0.1, 0.32, 0.3]; b[16] = 0.6
c = a.copy(); c[:4] = [0.6, 0.6, 0.8, 0.8]; c[16] = 0.7
kept = face.weighted_nms(np.stack([b, c, a]))
assert len(kept) == 2, kept
assert abs(kept[0, 0] - (0.1 * 0.9 + 0.12 * 0.6) / 1.5) < 1e-6 and kept[0, 16] == np.float32(0.9)

# Decoding: a confident anchor's box is centred on that anchor; low scores are dropped.
regs, scores = np.zeros((48 * 48, 16), np.float32), np.full((48 * 48, 1), -10.0, np.float32)
k = 10 * 48 + 20
regs[k, 2:4] = 19.2  # 0.1 of the square
scores[k] = 8.0
found = face.decode(regs, scores)
assert found.shape == (1, 17) and abs((found[0, 0] + found[0, 2]) / 2 - 20.5 / 48) < 1e-6 and abs(found[0, 2] - found[0, 0] - 0.1) < 1e-6

# Positions come back in full-size pixels; scores stay as they are.
scaled = analyzers._scaled([[{"score": 0.5, "box": np.array([1.0, 2, 3, 4]), "points": [np.array([[1.0, 1.0]])]}]], 3.2)
assert scaled[0][0]["score"] == 0.5 and scaled[0][0]["box"][3] == 12.8 and scaled[0][0]["points"][0][0, 1] == 3.2

# An analyzer whose ONNX files are missing is named, so the caller falls back.
service = analyzers.Analysis("no-comfy-here", lambda: None)
try:
    service.analyze(b"x", ["face"], {})
    raise AssertionError("expected KeyError")
except KeyError as error:
    assert error.args[0] == "face"
assert service.status()["face"] == {"version": 1, "ready": False, "loaded": False}
print("analyzers ok")

# A request cannot ask for an unbounded decode: the width is clamped and junk bytes are refused.
big = np.zeros((40, 4000, 3), np.uint8)
import io
from PIL import Image
buf = io.BytesIO(); Image.fromarray(big).save(buf, format="PNG")
frames, meta = analyzers.decode(buf.getvalue(), 10**9)
assert frames[0].shape[1] == analyzers.MAX_WIDTH and meta["width"] == 4000, (frames[0].shape, meta)
try:
    analyzers.decode(b"not media at all", 640)
    raise AssertionError("expected BadMedia")
except analyzers.BadMedia:
    pass
print("limits ok")
