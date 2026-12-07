"""Overall quality judge for clips: learned scores beside the model-free checks of server/video-quality.ts.

  <judge venv python> judge.py --videoalign <VideoAlign checkout> --items items.json

items.json: [{"file": "...mp4", "prompt": "..."}]. Prints one JSON line per item:
  vq, mq, ta  VideoReward (VideoAlign, Liu et al., Kling, arXiv 2501.13918; Apache-2.0): visual quality, motion
              quality and text match of AI-generated video, trained on 182k human ratings; normalised, higher is better.
  musiq       MUSIQ (Ke et al., Google, ICCV 2021) through pyiqa (Chen et al.): technical picture quality of
              8 frames, mean; higher is better.
MUSIQ rates sharpness at the clip's own size: compare clips of the same size only. The LAION aesthetic score was tried
and removed (2026-12-06): it preferred a sharp 2K repaint with doubled railings over the clean version the user picked.
The judge runs in its own venv (VideoAlign pins transformers 4.45 / torch 2.3) so no ComfyUI environment changes.
"""
import argparse
import json
import os
import sys

import cv2
import torch

args = argparse.ArgumentParser()
args.add_argument("--videoalign", required=True)
args.add_argument("--items", required=True)
args.add_argument("--frames", type=int, default=8)
cli = args.parse_args()

cli.videoalign = os.path.abspath(cli.videoalign)
sys.path.insert(0, cli.videoalign)
os.chdir(cli.videoalign)
import inference  # noqa: E402  (VideoAlign)

_create = inference.create_model_and_processor


def _no_flash(**kw):
    # flash-attention 2 is not available on Windows: the same model with PyTorch's own attention (sdpa)
    kw["training_args"].disable_flash_attn2 = True
    return _create(**kw)


inference.create_model_and_processor = _no_flash

import vision_process  # noqa: E402  (VideoAlign)

_decord = vision_process.VIDEO_READER_BACKENDS["decord"]


def _plain_path(ele):
    # VideoAlign hands decord "file://<path>", which decord cannot open on Windows: give it the plain path
    video = ele["video"]
    return _decord({**ele, "video": video[len("file://"):] if video.startswith("file://") else video})


vision_process.VIDEO_READER_BACKENDS["decord"] = _plain_path
reward = inference.VideoVLMRewardInference(os.path.join(cli.videoalign, "checkpoints", "VideoReward"), device="cuda:0", dtype=torch.bfloat16)
reward.model.to("cuda:0")

import pyiqa  # noqa: E402

musiq = pyiqa.create_metric("musiq", device="cuda:0")


def frames(file, count):
    cap = cv2.VideoCapture(file)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    picks = [round(i * (total - 1) / max(1, count - 1)) for i in range(count)]
    out = []
    for index in picks:
        cap.set(cv2.CAP_PROP_POS_FRAMES, index)
        ok, bgr = cap.read()
        if ok:
            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            out.append(torch.from_numpy(rgb).permute(2, 0, 1).float().div(255).unsqueeze(0))
    cap.release()
    return out


for item in json.load(open(cli.items, encoding="utf8")):
    with torch.no_grad():
        r = reward.reward([item["file"]], [item.get("prompt", "")], use_norm=True)[0]
        pics = frames(item["file"], cli.frames)
        m = sum(float(musiq(p.cuda())) for p in pics) / max(1, len(pics))
    print(json.dumps({"file": item["file"], "vq": round(r["VQ"], 3), "mq": round(r["MQ"], 3), "ta": round(r["TA"], 3), "musiq": round(m, 2)}), flush=True)
