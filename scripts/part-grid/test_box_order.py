"""python -I scripts/part-grid/test_box_order.py  (the sidecar's python: numpy, cv2, onnxruntime)."""
import importlib.util, pathlib
import numpy as np
spec = importlib.util.spec_from_file_location("onnx_engine", pathlib.Path(__file__).with_name("onnx_engine.py"))
engine = importlib.util.module_from_spec(spec); spec.loader.exec_module(engine)

def rect(x0, y0, x1, y1, n=100):
    m = np.zeros((n, n), dtype=bool); m[y0:y1, x0:x1] = True; return m

# A narrow box around a pole: the best-quality mask is its top piece, the whole pole fills the box and wins.
piece, pole, nothing = rect(45, 10, 55, 40), rect(45, 10, 55, 90), np.zeros((100, 100), dtype=bool)
order = engine.box_mask_order(np.stack([piece, pole, nothing]), np.array([0.95, 0.80, 0.99]), (0.44, 0.09, 0.56, 0.91))
assert order[0] == 1 and order[-1] == 2, order
# A mask that fills the box equally well still loses to a better-quality one.
order = engine.box_mask_order(np.stack([pole, pole]), np.array([0.5, 0.9]), (0.44, 0.09, 0.56, 0.91))
assert order[0] == 1, order
print("box order ok")
