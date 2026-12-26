"""Numerical contract tests without ComfyUI or model inference. Run with python test_sampler.py."""

from pathlib import Path
import sys
import types
import unittest

import torch

package = types.ModuleType("cf_loophr_test")
package.__path__ = [str(Path(__file__).parent)]
sys.modules[package.__name__] = package
from cf_loophr_test import guidance, runtime, sampler
from cf_loophr_test.model import LoopState


class ArithmeticProbe(torch.nn.Module):
    """Count the windows and exercise both branches without loading weights."""
    share_loop_weights = True
    image_size = 16
    num_loops = 4

    def __init__(self):
        super().__init__()
        self.scale = torch.nn.Parameter(torch.ones(1))
        self.seen = 0

    def encode_pre(self, tiles, text, mask):
        self.seen += len(tiles) // 2
        return LoopState(tiles.flatten(2).transpose(1, 2), text)

    def run_loop(self, state, i):
        return LoopState(state.img + 0.001 * i, state.txt)

    def decode(self, state):
        return state.img.transpose(1, 2).reshape(-1, 3, 16, 16).contiguous()


class WindowTests(unittest.TestCase):
    def test_shape(self):
        for h, w, mp, expected in (
            (1024, 1024, 16, [(2048, 2048), (4096, 4096)]),
            (1536, 1024, 6, [(2508, 1672), (3072, 2048)]),
            (2048, 2048, 8, [(2896, 2896)]),
            (576, 1024, 4, [(1536, 2731)]),
        ):
            self.assertEqual([s.shape for s in runtime.stages_for(h, w, mp)], expected)
        for size in [(1024, 1024, 3), (2048, 2048, 4), (64, 2048, 2)]:
            with self.assertRaises(ValueError):
                runtime.stages_for(*size)

    def test_every_nonzero_contributor_survives(self):
        coords = guidance.make_tile_coordinates(32, 35, 16, 8)
        keep = torch.zeros(1, 1, 32, 35)
        keep[..., 15, 13] = 1e-8
        keep[..., -1, -1] = 1
        self.assertEqual(sampler.active_windows(coords, keep, 16),
                         [(0, 0), (0, 8), (8, 0), (8, 8), (16, 19)])

    def run_stage(self, keep, skip, fraction=1, check=lambda: None):
        probe = ArithmeticProbe()
        steps = []
        cfg = guidance.StageConfig(size=(32, 48), steps=3, stride=8, q_min=fraction,
                                   q_max=fraction, fit_mode="stretch", final_blend=True)
        image, _, info = sampler.highres_refine_stage(
            probe, torch.ones(1, 2, 3), torch.ones(1, 2), {0: torch.zeros(1, 3, 32, 48)}, None, cfg,
            keep=keep, generator=torch.Generator().manual_seed(31), skip_flat=skip,
            advance=lambda: steps.append(1), check=check,
        )
        self.assertEqual(len(steps), 3)
        return image, probe.seen, info

    def test_omitting_masked_votes_preserves_full_depth_pixels(self):
        keep = torch.zeros(1, 1, 32, 48)
        keep[:, :, :, :17] = .7
        base, total, _ = self.run_stage(keep, False)
        out, used, info = self.run_stage(keep, True)
        torch.testing.assert_close(base, out)
        self.assertEqual((total, used, info["skipped"]), (45, 27, 6))

    def test_flat_and_adaptive(self):
        _, used, _ = self.run_stage(torch.zeros(1, 1, 32, 48), True)
        self.assertEqual(used, 0)
        _, _, info = self.run_stage(torch.ones(1, 1, 32, 48), True, .25)
        self.assertEqual(info["hard_tiles"], [4] * 3)
        with self.assertRaisesRegex(RuntimeError, "cancel"):
            self.run_stage(None, True, check=lambda: self.fail_cancel())

    @staticmethod
    def fail_cancel():
        raise RuntimeError("cancel")


if __name__ == "__main__":
    unittest.main()
