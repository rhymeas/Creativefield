"""Eye outlines of every frame of a clip, for the eye detail of a video finish (server/video-eye-detail.ts).

  python eye-outlines.py <comfyui-root> <face-model.safetensors> <clip.mp4>
  -> stdout JSON {"width", "height", "frames", "eyes": [[outline, ...] per frame]}, outline = 16 [x, y] in full-size pixels

Eyes are found with MediaPipe's face landmarker (Google, Apache-2.0), in the pure-PyTorch port and weights that ship
with ComfyUI (comfy_extras/mediapipe, models/detection/mediapipe_face_fp32.safetensors): BlazeFace full range finds the
faces, FaceMesh v2 places 478 points on each. The detection runs on a 640 px copy of each frame in batches on the
graphics card; each eye outline is the median of the nearest outline over +-2 frames, so the detail cannot flicker.
Only the outlines leave this script: the picture itself is changed in the same 16-bit pass as the toe hold.
"""
import json, subprocess, sys
import numpy as np
import torch

DETECT_WIDTH = 640
BATCH = 16
# FaceMesh outline of each eye (MediaPipe FACEMESH_LEFT_EYE / FACEMESH_RIGHT_EYE vertices).
EYES = [
    [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
    [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398],
]


def probe(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                          "-of", "json", path], capture_output=True, text=True, check=True)
    s = json.loads(out.stdout)["streams"][0]
    return int(s["width"]), int(s["height"])


def load_landmarker(comfy_root, model_path):
    sys.path.insert(0, comfy_root)
    from comfy_extras.mediapipe.face_landmarker import FaceLandmarker
    from safetensors.torch import load_file
    sd = load_file(model_path)
    sub = {k: v for k, v in sd.items() if k.startswith(("mesh.", "blendshapes."))}
    sub.update({"detector." + k[len("detector_full."):]: v for k, v in sd.items() if k.startswith("detector_full.")})
    model = FaceLandmarker(device="cpu", dtype=torch.float32, operations=None, detector_variant="full").eval()
    model.load_state_dict(sub, strict=False)
    return model.to("cuda")   # never on the CPU (CONVE-2334): without a graphics card this fails and the clip stays as made


def detect(model, clip, width, height):
    dh = round(height * DETECT_WIDTH / width / 2) * 2
    scale = width / DETECT_WIDTH
    dec = subprocess.Popen(["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-i", clip, "-map", "0:v:0",
                            "-vf", f"scale={DETECT_WIDTH}:{dh}:flags=area,format=rgb24", "-f", "rawvideo", "-"],
                           stdout=subprocess.PIPE)
    size = DETECT_WIDTH * dh * 3
    eyes, batch = [], []

    def flush():
        with torch.no_grad():
            for faces in model.detect_batch(batch, num_faces=4, score_thresh=0.5):
                eyes.append([f["landmarks_xy"][idx] * scale for f in faces for idx in EYES])
        batch.clear()

    while True:
        buf = dec.stdout.read(size)
        if len(buf) < size:
            break
        batch.append(np.frombuffer(buf, np.uint8).reshape(dh, DETECT_WIDTH, 3).copy())
        if len(batch) == BATCH:
            flush()
    if batch:
        flush()
    if dec.wait() != 0:
        raise SystemExit("ffmpeg could not read the clip")
    return eyes


def smooth(eyes, radius=2):
    """Each outline becomes the median of the nearest outline (by centre) in the frames around it."""
    out = []
    for f, outlines in enumerate(eyes):
        smoothed = []
        for o in outlines:
            c, w = o.mean(0), np.ptp(o[:, 0])
            near = [o]
            for g in range(max(0, f - radius), min(len(eyes), f + radius + 1)):
                if g == f or not eyes[g]:
                    continue
                best = min(eyes[g], key=lambda p: np.linalg.norm(p.mean(0) - c))
                if np.linalg.norm(best.mean(0) - c) < 0.5 * w:
                    near.append(best)
            smoothed.append(np.median(np.stack(near), axis=0))
        out.append(smoothed)
    return out


def main():
    comfy_root, model_path, clip = sys.argv[1:4]
    width, height = probe(clip)
    eyes = smooth(detect(load_landmarker(comfy_root, model_path), clip, width, height))
    print(json.dumps({"width": width, "height": height, "frames": len(eyes),
                      "eyes": [[np.round(o.astype(np.float64), 1).tolist() for o in frame] for frame in eyes]}, separators=(",", ":")))


if __name__ == "__main__":
    main()
