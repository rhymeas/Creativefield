"""Reference Layout: the cast figure lands where the person stands. Run with the worker's Python (torch):
python scripts/detail-pass/test_layout.py"""
import os
import sys

import torch

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from layout import lay_out, figure_of  # noqa: E402


def picture():
    # A grey figure on black, 200 wide and 400 tall, inside a 300x500 picture.
    p = torch.zeros((1, 500, 300, 3))
    p[0, 50:450, 50:250] = 0.6
    p[0, 100:140, 120:180] = torch.tensor([1.0, 0.8, 0.0])   # a yellow "logo" on the chest
    return p


def test_figure_is_found_on_a_plain_background():
    assert figure_of(picture()) == (50, 50, 250, 450)


def test_figure_lands_on_the_person_box_off_centre():
    frames = torch.full((4, 360, 640, 3), 0.2)
    mask = torch.zeros((2, 180, 320))
    mask[0, 20:120, 220:260] = 1            # person at the right, in half-size mask coordinates
    out, said = lay_out(frames, mask, picture())
    assert out.shape == (1, 360, 640, 3) and "placed" in said
    # person box in frame pixels: x 440..520, y 40..240; the figure is 200 tall there, 100 wide, centred on x 480
    assert torch.allclose(out[0, 140, 480], torch.tensor([0.6, 0.6, 0.6]), atol=0.05)
    logo = out[0, 40 + 25:40 + 45, 465:495].mean(dim=(0, 1))
    assert logo[2] < 0.3 and logo[0] > 0.8          # the yellow logo came along, at the chest
    assert torch.allclose(out[0, 140, 100], torch.tensor([0.2, 0.2, 0.2]))   # the rest of the frame is unchanged


def test_no_person_passes_the_frame_through():
    frames = torch.full((2, 64, 64, 3), 0.3)
    out, said = lay_out(frames, torch.zeros((1, 32, 32)), picture())
    assert torch.equal(out, frames[:1]) and "passed through" in said


if __name__ == "__main__":
    for name, test in sorted(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
