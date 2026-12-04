"""Face analyzer of the analysis sidecar: every face of a picture or of every frame of a clip, with the
478 FaceMesh points in full-size pixels. ONNX Runtime on the CPU (CONVE-2334 exception for tiny analysis models), no
torch: about 3 MB of networks exported by export_face_onnx.py.

Method and constants follow MediaPipe's face_landmarker_v2 graph (Google, Apache-2.0) as ported to PyTorch in ComfyUI's
comfy_extras/mediapipe/face_landmarker.py: BlazeFace full range (192 x 192, 2304 anchors) on the frame's centred square,
MediaPipe's weighted NMS, a 1.5 x box crop turned upright by the eyes, FaceMesh v2 on that crop, points mapped back.
"""
import math
import os

import cv2
import numpy as np

NAME, VERSION = "face", 1
DETECT, MESH = 192, 192
GRID = 48
BOX_SCALE = 192.0
MIN_SCORE, IOU = 0.5, 0.5
ROI_SCALE = 1.5
MAX_FACES = 4
BATCH = 16

# Named point groups a caller can ask for instead of all 478 (MediaPipe FACEMESH_LEFT_EYE / FACEMESH_RIGHT_EYE outlines).
GROUPS = {
    "eyes": [[33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
             [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398]],
}


def files(comfy_root):
    folder = os.path.join(comfy_root, "models", "detection", "mediapipe-face-onnx")
    return [os.path.join(folder, "face_detector_full.onnx"), os.path.join(folder, "face_mesh.onnx")]


def _anchors():
    yy, xx = np.meshgrid(np.arange(GRID, dtype=np.float32), np.arange(GRID, dtype=np.float32), indexing="ij")
    return np.stack([(xx + 0.5) / GRID, (yy + 0.5) / GRID], axis=-1).reshape(-1, 2)


ANCHORS = _anchors()


def decode(regressors, scores):
    """(2304, 16), (2304, 1) -> (N, 17) = box xyxy, six key points, score; in the detector square's [0, 1]."""
    score = 1.0 / (1.0 + np.exp(-np.clip(scores[:, 0].astype(np.float64), -100.0, 100.0)))
    keep = score >= MIN_SCORE
    if not keep.any():
        return np.empty((0, 17), np.float32)
    r, a = regressors[keep] / BOX_SCALE, ANCHORS[keep]
    xc, yc, w, h = r[:, 0] + a[:, 0], r[:, 1] + a[:, 1], r[:, 2], r[:, 3]
    out = np.empty((r.shape[0], 17), np.float32)
    out[:, 0], out[:, 1], out[:, 2], out[:, 3] = xc - w / 2, yc - h / 2, xc + w / 2, yc + h / 2
    out[:, 4:16:2] = r[:, 4::2] + a[:, :1]
    out[:, 5:16:2] = r[:, 5::2] + a[:, 1:2]
    out[:, 16] = score[keep]
    return out


def weighted_nms(dets):
    """MediaPipe's weighted NMS: each kept box is the score-weighted mean of the boxes overlapping it (IoU > 0.5)."""
    if not len(dets):
        return dets
    dets = dets[np.argsort(-dets[:, 16])]
    area = np.clip(dets[:, 2] - dets[:, 0], 0, None) * np.clip(dets[:, 3] - dets[:, 1], 0, None)
    used, kept = np.zeros(len(dets), bool), []
    for i in range(len(dets)):
        if used[i]:
            continue
        iw = np.clip(np.minimum(dets[i, 2], dets[:, 2]) - np.maximum(dets[i, 0], dets[:, 0]), 0, None)
        ih = np.clip(np.minimum(dets[i, 3], dets[:, 3]) - np.maximum(dets[i, 1], dets[:, 1]), 0, None)
        inter = iw * ih
        union = area[i] + area - inter
        group = (~used) & (union > 0) & (inter > IOU * union)
        group[i] = True
        used |= group
        cluster = dets[group]
        merged = cluster[0].copy()
        weight = cluster[:, 16:17]
        if weight.sum() > 0:
            merged[:16] = (cluster[:, :16] * weight).sum(0) / weight.sum()
        kept.append(merged)
    return np.stack(kept)


def warp(image, cx, cy, sx, sy, angle, size, border):
    """The size x size picture whose pixel (i, j) samples the source at (cx, cy) + R(angle) * ((i, j) - size/2) * (sx, sy),
    in pixel-index coordinates (the same sampling as the port's grid_sample with align_corners=False)."""
    c, s, half = math.cos(angle), math.sin(angle), size * 0.5
    m = np.array([[sx * c, -sy * s, cx - half * sx * c + half * sy * s],
                  [sx * s, sy * c, cy - half * sx * s - half * sy * c]], np.float32)
    return cv2.warpAffine(image, m, (size, size), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=border)


class FaceAnalyzer:
    name, version = NAME, VERSION

    def __init__(self, comfy_root):
        self.paths = files(comfy_root)
        self.sessions = None

    def ready(self):
        return all(os.path.exists(p) for p in self.paths)

    @property
    def loaded(self):
        return self.sessions is not None

    def load(self):
        if self.sessions is None:
            import onnxruntime
            options = onnxruntime.SessionOptions()
            options.intra_op_num_threads = max(1, min(8, (os.cpu_count() or 4) // 2))
            self.sessions = [onnxruntime.InferenceSession(p, options, providers=["CPUExecutionProvider"]) for p in self.paths]

    def unload(self):
        self.sessions = None

    def run(self, frames, params):
        """frames: H x W x 3 uint8 RGB. Returns one list of faces per frame: {"score", "box", "points"}, where points are
        all 478 [x, y] or, with params["points"] = "eyes", the named outline groups; in frame pixels."""
        self.load()
        detector, mesh = self.sessions
        group = GROUPS.get(params.get("points", ""))
        found = []
        for start in range(0, len(frames), BATCH):
            chunk = frames[start:start + BATCH]
            squares = []
            for f in chunk:
                h, w = f.shape[:2]
                side = float(max(w, h))
                squares.append(warp(f, w * 0.5, h * 0.5, side / DETECT, side / DETECT, 0.0, DETECT, cv2.BORDER_CONSTANT))
            batch = np.stack(squares).astype(np.float32).transpose(0, 3, 1, 2) / 127.5 - 1.0
            regs, scores = detector.run(None, {"image": batch})
            crops, owners = [], []
            for k, f in enumerate(chunk):
                h, w = f.shape[:2]
                side = float(max(w, h))
                x0, y0 = w * 0.5 - side * 0.5, h * 0.5 - side * 0.5
                faces = weighted_nms(decode(regs[k], scores[k]))[:MAX_FACES]
                found.append([])
                for det in faces:
                    pts = det.copy()
                    pts[0:16:2] = x0 + side * pts[0:16:2]
                    pts[1:16:2] = y0 + side * pts[1:16:2]
                    lx, ly, rx, ry = pts[4], pts[5], pts[6], pts[7]
                    angle = -math.atan2(ly - ry, rx - lx)
                    cx, cy = (pts[0] + pts[2]) * 0.5, (pts[1] + pts[3]) * 0.5
                    bw, bh = (pts[2] - pts[0]) * ROI_SCALE, (pts[3] - pts[1]) * ROI_SCALE
                    crops.append(warp(f, cx, cy, bw / MESH, bh / MESH, angle, MESH, cv2.BORDER_REPLICATE))
                    owners.append((start + k, float(det[16]), cx, cy, bw, bh, angle))
            if crops:
                marks, _presence = mesh.run(None, {"image": np.stack(crops).astype(np.float32).transpose(0, 3, 1, 2) / 255.0})
                for (frame, score, cx, cy, bw, bh, angle), m in zip(owners, marks):
                    u, v = m[:, 0] - MESH * 0.5, m[:, 1] - MESH * 0.5
                    c, s = math.cos(angle), math.sin(angle)
                    xy = np.stack([cx + u * (bw / MESH) * c - v * (bh / MESH) * s,
                                   cy + u * (bw / MESH) * s + v * (bh / MESH) * c], axis=-1)
                    lo, hi = xy.min(0), xy.max(0)
                    found[frame].append({"score": score, "box": np.array([lo[0], lo[1], hi[0], hi[1]]),
                                         "points": [xy[idx] for idx in group] if group else xy})
        return found


def smooth(found, radius):
    """Video: each face's points become the median of the nearest face (by centre, within half its width) in the frames
    +-radius around it, so marks do not flicker. Faces keep their own count and order."""
    if radius <= 0:
        return found
    out = []
    for f, faces in enumerate(found):
        steady = []
        for face in faces:
            pts = np.asarray(face["points"])
            flat = pts.reshape(-1, 2)
            centre, width = flat.mean(0), np.ptp(flat[:, 0]) or 1.0
            near = [pts]
            for g in range(max(0, f - radius), min(len(found), f + radius + 1)):
                if g == f or not found[g]:
                    continue
                best = min(found[g], key=lambda other: np.linalg.norm(np.asarray(other["points"]).reshape(-1, 2).mean(0) - centre))
                other = np.asarray(best["points"])
                if other.shape == pts.shape and np.linalg.norm(other.reshape(-1, 2).mean(0) - centre) < 0.5 * width:
                    near.append(other)
            steady.append({**face, "points": np.median(np.stack(near), axis=0)})
        out.append(steady)
    return out
