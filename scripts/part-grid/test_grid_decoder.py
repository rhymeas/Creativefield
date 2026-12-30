"""Run with the sidecar Python. No model or GPU required."""
import importlib.util
import pathlib
import unittest
from unittest.mock import Mock, patch

import numpy as np

spec = importlib.util.spec_from_file_location("onnx_engine", pathlib.Path(__file__).with_name("onnx_engine.py"))
engine = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)


class EncoderReuseTest(unittest.TestCase):
    def setUp(self):
        self.model = object.__new__(engine.OnnxPartEngine)
        self.model.grid_decoder = engine.GridDecoder()
        self.model.release_transient()
        self.model.ensure_loaded = Mock()
        self.model.encoder_runs = self.model.encoder_reuses = 0
        self.model._enc_outs = ["out"]
        self.model._run_encoder = Mock(return_value={"out": np.array([1.00012], dtype=np.float32)})

    def test_same_pixels_different_sources_keep_full_precision_and_recompute_lab(self):
        first = np.full((16, 16, 3), 40, dtype=np.uint8)
        second = np.full((32, 32, 3), 40, dtype=np.uint8)
        with patch.object(engine.holes, "lab_of", side_effect=["first", "second"]) as lab:
            a, features = self.model.encode_with_f32(first)
            b, reused = self.model.encode_with_f32(second)
            self.assertEqual(lab.call_count, 2)
            self.assertEqual((a["lab"], b["lab"]), ("first", "second"))
        self.model._run_encoder.assert_called_once()
        np.testing.assert_array_equal(features["out"], reused["out"])
        self.assertNotEqual(reused["out"][0], b["feats_fp16"]["out"][0])
        self.assertEqual(self.model.encoder_reuses, 1)

    def test_changed_pixel_eviction_and_idle_all_force_fresh_inference(self):
        image = np.zeros((engine.SIZE, engine.SIZE, 3), dtype=np.uint8)
        self.model.encode_with_f32(image)
        image[7, 501, 0] = 1
        self.model.encode_with_f32(image)
        image[7, 501, 0] = 0
        self.model.encode_with_f32(image)
        self.model.release_transient()
        self.assertIsNone(self.model._last_features)
        self.model.encode_with_f32(image)
        self.assertEqual(self.model._run_encoder.call_count, 4)
        self.assertEqual(self.model.encoder_reuses, 0)


class GridDecoderTest(unittest.TestCase):
    def setUp(self):
        self.model = object.__new__(engine.OnnxPartEngine)
        self.decoder = self.model.grid_decoder = engine.GridDecoder()
        self.model._dec_in_names = {"features", "input_points", "input_labels"}
        self.model._dec_out_names = ["pred_masks", "iou_scores"]
        self.features = {"features": np.ones((2, 512), dtype=np.float32)}
        self.result = [np.zeros((1, 1, 3, 256, 256)), np.full((1, 1, 3), .9)]
        self.cpu = self.model._dec_sess = Mock()
        self.cpu.run.return_value = self.result
        self.gpu = Mock()
        self.binding = self.gpu.io_binding.return_value
        self.binding.copy_outputs_to_cpu.return_value = self.result

    def test_no_provider_or_unsupported_model_never_starts_cuda(self):
        with patch.object(engine.ort, "get_available_providers", return_value=[]) as providers, \
                patch.object(engine.threading, "Thread") as thread:
            self.decoder.stage("prompt_encoder_mask_decoder.onnx")
            providers.return_value = ["CUDAExecutionProvider"]
            self.decoder.stage("prompt_encoder_mask_decoder_int8.onnx")
            thread.assert_not_called()
        self.model._decode_one(self.features, .1, .8, {})
        self.cpu.run.assert_called_once()

    def test_idle_release_discards_a_late_cuda_session(self):
        self.gpu.get_providers.return_value = ["CUDAExecutionProvider"]
        with patch.object(engine.ort, "get_available_providers", return_value=["CUDAExecutionProvider"]), \
                patch.object(engine.threading, "Timer"), patch.object(engine.threading, "Thread") as thread, \
                patch.object(engine, "_cuda_headroom", return_value=True), \
                patch.object(engine.ort, "preload_dlls", create=True), \
                patch.object(engine.ort, "InferenceSession", return_value=self.gpu):
            self.decoder.stage("prompt_encoder_mask_decoder.onnx")
            self.decoder.stage("prompt_encoder_mask_decoder.onnx")
            thread.assert_called_once()
            self.decoder.release()
            thread.call_args.kwargs["target"]()
            self.assertIsNone(self.decoder.session)
            self.assertIsNone(self.decoder.loading)

    def test_one_upload_per_grid_and_fresh_points(self):
        self.decoder.session = self.gpu
        resident = {}
        with patch.object(engine.ort.OrtValue, "ortvalue_from_numpy") as upload:
            self.model._decode_one(self.features, .25, .5, resident)
            self.model._decode_one(self.features, .75, .5, resident)
            self.assertEqual(upload.call_count, 1)
            self.model._decode_one(self.features, .5, .6, {})
            self.assertEqual(upload.call_count, 2)
        points = [call.args[1].flat[0] for call in self.binding.bind_cpu_input.call_args_list
                  if call.args[0] == "input_points"]
        self.assertEqual(points, [256, 768, 512])
        self.cpu.run.assert_not_called()
        self.model._decode_one(self.features, .1, .2)
        self.cpu.run.assert_called_once()
        self.assertEqual(self.gpu.run_with_iobinding.call_count, 3)

    def test_failure_replays_same_prompt_on_cpu_then_stays_there(self):
        self.decoder.session = self.gpu
        self.gpu.run_with_iobinding.side_effect = RuntimeError("device unavailable")
        resident = {"features": object()}
        with self.assertLogs(level="WARNING"):
            self.model._decode_one(self.features, .25, .75, resident)
        self.cpu.run.assert_called_once()
        feed = self.cpu.run.call_args.args[1]
        np.testing.assert_array_equal(feed["input_points"].ravel(), [256, 768])
        self.assertIs(feed["features"], self.features["features"])
        self.assertEqual(resident, {})
        self.assertIsNone(self.decoder.session)
        self.assertTrue(self.decoder.failed)
        self.model._decode_one(self.features, .25, .5, resident)
        self.gpu.run_with_iobinding.assert_called_once()
        self.assertEqual(self.cpu.run.call_count, 2)


if __name__ == "__main__":
    unittest.main()
