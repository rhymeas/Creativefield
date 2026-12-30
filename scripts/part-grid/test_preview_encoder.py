"""CPU-only contracts for the display-only CUDA lane."""

import io
import pathlib
import sys
import time
import unittest
from unittest.mock import Mock

import numpy as np
from PIL import Image

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from preview_encoder import PreviewEncoder, engine


class PreviewTest(unittest.TestCase):
    def setUp(self):
        self.model = Mock()
        self.preview = PreviewEncoder(self.model)
        self.preview.session = object()
        self.model.encode_session.return_value = {"features": np.ones(1)}
        self.model.point_parts_rgb.return_value = "point"
        self.model.part_grid_rgb.return_value = ("grid", None, 8)
        buf = io.BytesIO()
        Image.new("RGB", (32, 16), "green").save(buf, format="PNG")
        self.image = buf.getvalue()

    def read(self, point=None):
        return self.preview.read(self.image, point, time.monotonic() + 5)

    def test_same_features_point_then_grid_without_touching_original_embeddings(self):
        self.assertEqual(self.read((0.08, 0.78)), "point")
        self.assertEqual(self.read(), "grid")
        self.assertEqual(self.model.point_parts_rgb.call_args.args[1:], (0.08, 0.78))
        self.model.encode_session.assert_called_once()
        self.model.encode_with_f32.assert_not_called()
        self.assertTrue(self.model.part_grid_rgb.call_args.kwargs["anchor_preview"])
        self.image += b"another file"
        self.read()
        self.assertEqual(self.preview.runs, 2)
        self.preview.release()
        self.assertIsNone(self.preview.entry)
        self.assertIsNone(self.read())

    def test_expiry_busy_and_release_during_inference_discard_results(self):
        self.assertIsNone(self.preview.read(self.image, None, 0))
        with self.preview.lane:
            self.assertIsNone(self.read())
        self.model.encode_session.assert_not_called()
        self.model.encode_session.side_effect = lambda *args: self.preview.release()
        self.assertIsNone(self.read())
        self.assertIsNone(self.preview.entry)
        self.model.part_grid_rgb.assert_not_called()

    def test_only_same_image_live_prompt_can_preempt_authoritative_start(self):
        finished = Mock()
        self.preview.focus = (self.image, finished)
        self.assertFalse(self.preview.yield_to_pointer(self.image + b"different"))
        finished.wait.assert_not_called()
        self.assertTrue(self.preview.yield_to_pointer(self.image))
        finished.wait.assert_called_once_with(timeout=0.30)
        self.preview.focus = None
        self.assertFalse(self.preview.yield_to_pointer(self.image))

    def test_background_prime_then_pointer_needs_one_encode(self):
        rgb = np.zeros((16, 32, 3), np.uint8)
        self.preview._read(self.image, None, time.monotonic() + 5, rgb)
        self.model.part_grid_rgb.assert_not_called()
        self.assertEqual(self.read((.5, .5)), "point")
        self.model.encode_session.assert_called_once()

    def test_openings_keep_the_strict_colour_threshold(self):
        mask = np.ones((8, 8), np.uint8)
        hole = np.zeros_like(mask)
        hole[3:5, 3:5] = 1
        mask -= hole
        lab = np.full((8, 8, 3), 50, np.float32)
        lab[hole == 1] = 0
        band = np.zeros((32, 3), np.float32)
        for distance in (11.99999, 12, 12.00001, 3, 55):
            band[:, 0] = distance
            self.assertEqual(engine.holes.see_through(mask, hole, lab, band), distance < 12)

    def test_stable_spaced_anchors_do_not_depend_on_embedding_or_tie_order(self):
        seeds = [(0.1, 0.1, 1.5, False), (0.11, 0.1, 1.2, True), (0.5, 0.5, 1.5, True)]
        kept = engine.interior_anchors(seeds)
        self.assertEqual(kept, engine.interior_anchors(reversed(seeds)))
        self.assertEqual([p[:2] for p in kept], [(0.1, 0.1), (0.5, 0.5)])
        self.assertTrue(kept[1][3])
        self.assertEqual(engine.interior_anchors([]), [])


if __name__ == "__main__":
    unittest.main()
