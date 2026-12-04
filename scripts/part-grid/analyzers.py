"""Analysis service of the sidecar: one warm process answers every picture and clip analysis.

A request names its analyzers; the media is decoded once (a picture, or every frame of a clip scaled to `width`) and each
analyzer reads the same frames. Analyzers are tiny ONNX networks on the CPU (CONVE-2334 exception, user 2026-12-04), so
they run while the GPU renders and cost no torch import.

States per analyzer: absent (its ONNX files are missing; the caller uses its own path) -> ready (files there) -> loaded
(sessions in RAM) -> ready again after IDLE_S unused, or at once when under 10 % of the Windows commit limit is free.
Answers are kept by SHA-1 of the bytes + analyzer + version + params (CACHE entries), so the same clip asked twice
(a retry, a second finish) costs nothing.

Adding an analyzer: a class with name, version, ready(), loaded, load(), unload(), run(frames, params) -> one result per
frame; register it in `Analysis.__init__`. Results are JSON-ready (numpy arrays become lists, rounded to 0.1 px).
"""
import hashlib
import json
import os
import subprocess
import tempfile
import threading
import time
from collections import OrderedDict

import numpy as np

import analyzer_face

IDLE_S = 180.0
CACHE = 16
MAX_FRAMES = 2400  # 100 s at 24 fps
MAX_WIDTH = 1920  # decode width ceiling, whatever a caller asks
FRAME_BUDGET = 1 << 30  # decoded RGB bytes held at once (640 px: ~1500 frames)
# Only local files in the containers clips come in (ffmpeg follows no URLs, playlists or nested files).
SAFE_INPUT = ["-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm"]


class BadMedia(Exception):
    """The bytes are neither a picture nor a clip ffmpeg can read."""


def _json(value):
    if isinstance(value, np.ndarray):
        return np.round(value.astype(np.float64), 1).tolist()
    if isinstance(value, (np.floating, float)):
        return round(float(value), 4)
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, dict):
        return {k: _json(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json(v) for v in value]
    return value


def _picture(data):
    from PIL import Image, UnidentifiedImageError
    import io
    try:
        image = Image.open(io.BytesIO(data))
        if getattr(image, "is_animated", False):
            return None
        return np.asarray(image.convert("RGB"), np.uint8)
    except (UnidentifiedImageError, OSError, ValueError):
        return None


def decode(data, width):
    """Bytes -> (frames, meta). meta: full-size width/height, fps (0 for a picture) and `scale` (full size / decoded).
    The decode width is clamped to MAX_WIDTH and the frame count to FRAME_BUDGET, so no request can fill the memory."""
    width = max(16, min(MAX_WIDTH, int(width))) if width else MAX_WIDTH
    rgb = _picture(data)
    if rgb is not None:
        h, w = rgb.shape[:2]
        scale = 1.0
        if w > width:
            import cv2
            scale = w / width
            rgb = cv2.resize(rgb, (width, round(h / scale)), interpolation=cv2.INTER_AREA)
        return [rgb], {"width": w, "height": h, "fps": 0, "scale": scale}
    handle, path = tempfile.mkstemp(suffix=".media")
    try:
        with os.fdopen(handle, "wb") as out:
            out.write(data)
        probe = subprocess.run(["ffprobe", "-v", "error", *SAFE_INPUT, "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate",
                                "-of", "json", path], capture_output=True, text=True, timeout=30)
        streams = json.loads(probe.stdout or "{}").get("streams") or []
        if probe.returncode or not streams:
            raise BadMedia("not a picture or clip")
        w, h = int(streams[0]["width"]), int(streams[0]["height"])
        num, _, den = streams[0].get("r_frame_rate", "0/1").partition("/")
        fps = float(num) / float(den or 1) if float(den or 1) else 0.0
        if w < 2 or h < 2 or w > 16384 or h > 16384:
            raise BadMedia("unsupported clip size")
        dw = max(2, min(w, width) // 2 * 2)
        dh = max(2, round(h * dw / w / 2) * 2)
        limit = max(1, min(MAX_FRAMES, FRAME_BUDGET // (dw * dh * 3)))
        raw = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", *SAFE_INPUT, "-i", path, "-map", "0:v:0", "-frames:v", str(limit),
                              "-vf", f"scale={dw}:{dh}:flags=area,format=rgb24", "-f", "rawvideo", "-"], capture_output=True, timeout=300)
        if raw.returncode:
            raise BadMedia("ffmpeg could not read the clip")
        size = dw * dh * 3
        frames = [np.frombuffer(raw.stdout, np.uint8, size, i * size).reshape(dh, dw, 3) for i in range(len(raw.stdout) // size)]
        return frames, {"width": w, "height": h, "fps": round(fps, 3), "scale": w / dw}
    finally:
        os.remove(path)


def _scaled(value, scale):
    """Analyzer pixels (decoded size) -> full-size pixels, for the keys that hold positions."""
    if isinstance(value, dict):
        return {k: (_scaled(v, scale) if k in ("box", "points") else v) for k, v in value.items()}
    if isinstance(value, list):
        return [_scaled(v, scale) for v in value]
    if isinstance(value, np.ndarray):
        return value * scale
    return value


class Analysis:
    def __init__(self, comfy_root, commit_free_share):
        self.analyzers = {a.name: a for a in [analyzer_face.FaceAnalyzer(comfy_root)]}
        self.commit_free_share = commit_free_share
        self.used = {}
        self.cache = OrderedDict()
        self.lock = threading.Lock()

    def status(self):
        return {name: {"version": a.version, "ready": a.ready(), "loaded": a.loaded} for name, a in self.analyzers.items()}

    def analyze(self, data, names, params):
        """-> {"width", "height", "fps", "frames", "results": {name: [one result per frame]}}. Unknown or absent analyzers
        raise KeyError naming them, so the caller can fall back."""
        missing = [n for n in names if n not in self.analyzers or not self.analyzers[n].ready()]
        if missing:
            raise KeyError(",".join(missing))
        width = int(params.get("width") or 0)
        key = hashlib.sha1(data).hexdigest() + json.dumps([sorted(names), [self.analyzers[n].version for n in sorted(names)], params], sort_keys=True)
        with self.lock:
            if key in self.cache:
                self.cache.move_to_end(key)
                return self.cache[key]
            frames, meta = decode(data, width)
            results = {}
            for name in names:
                self.used[name] = time.time()
                found = self.analyzers[name].run(frames, params)
                if name == "face" and meta["fps"] and int(params.get("smooth", 0)):
                    found = analyzer_face.smooth(found, int(params["smooth"]))
                self.used[name] = time.time()
                results[name] = _json(_scaled(found, meta["scale"]))
            answer = {"width": meta["width"], "height": meta["height"], "fps": meta["fps"], "frames": len(frames), "results": results}
            self.cache[key] = answer
            while len(self.cache) > CACHE:
                self.cache.popitem(last=False)
            return answer

    def rest_forever(self):
        """Loaded analyzers leave RAM after IDLE_S unused, or at once when the commit limit is nearly reached."""
        while True:
            time.sleep(10)
            try:
                commit = self.commit_free_share()
                tight = commit is not None and commit < 0.10
                with self.lock:
                    for name, a in self.analyzers.items():
                        if a.loaded and (tight or time.time() - self.used.get(name, 0) >= IDLE_S):
                            a.unload()
                    if tight:
                        self.cache.clear()
            except Exception:  # the next round tries again
                pass
