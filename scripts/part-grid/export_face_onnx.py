"""Export MediaPipe's face detector and face mesh to ONNX for the analysis sidecar, from the weights that
already ship with ComfyUI. No download: the source is ComfyUI's pure-PyTorch port (comfy_extras/mediapipe, GPL-3.0) of
MediaPipe's face_landmarker_v2 (Google, Apache-2.0) and its weights models/detection/mediapipe_face_fp32.safetensors.

  python -s export_face_onnx.py <comfyui-root>
  -> <comfyui-root>/models/detection/mediapipe-face-onnx/{face_detector_full.onnx, face_mesh.onnx}

Only the two networks are exported; their pre- and post-processing (square warp, anchors, weighted NMS, face crop) is in
analyzer_face.py in numpy. The export checks each network against PyTorch on random input before it writes.
"""
import os
import sys

import numpy as np
import torch


def main():
    comfy_root = os.path.abspath(sys.argv[1])
    sys.path.insert(0, comfy_root)
    sys.argv = sys.argv[:1]
    from comfy_extras.mediapipe.face_landmarker import BlazeFaceFullRange, FaceMesh
    from safetensors.torch import load_file

    weights = load_file(os.path.join(comfy_root, "models", "detection", "mediapipe_face_fp32.safetensors"))
    out_dir = os.path.join(comfy_root, "models", "detection", "mediapipe-face-onnx")
    os.makedirs(out_dir, exist_ok=True)

    def part(module, prefix):
        module.load_state_dict({k[len(prefix):]: v for k, v in weights.items() if k.startswith(prefix)}, strict=True)
        return module.eval()

    nets = [
        ("face_detector_full.onnx", part(BlazeFaceFullRange(dtype=torch.float32), "detector_full."), 192, ["regressors", "scores"]),
        ("face_mesh.onnx", part(FaceMesh(dtype=torch.float32), "mesh."), 192, ["landmarks", "presence"]),
    ]
    for name, net, size, outputs in nets:
        path = os.path.join(out_dir, name)
        sample = torch.rand(2, 3, size, size) * 2 - 1
        torch.onnx.export(net, (sample,), path, input_names=["image"], output_names=outputs, opset_version=17,
                          dynamic_axes={"image": {0: "batch"}, **{o: {0: "batch"} for o in outputs}}, dynamo=False)
        import onnxruntime
        session = onnxruntime.InferenceSession(path, providers=["CPUExecutionProvider"])
        probe = torch.rand(3, 3, size, size) * 2 - 1
        with torch.no_grad():
            want = [t.numpy() for t in net(probe)]
        got = session.run(None, {"image": probe.numpy()})
        worst = max(float(np.abs(w - g).max()) for w, g in zip(want, got))
        if worst > 1e-3:
            os.remove(path)
            raise SystemExit(f"{name}: ONNX differs from PyTorch by {worst}")
        print(f"{name}: {os.path.getsize(path) / 2**20:.1f} MB, max difference to PyTorch {worst:.2e}")


if __name__ == "__main__":
    main()
