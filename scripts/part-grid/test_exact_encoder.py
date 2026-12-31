"""Fast-path safety checks. Run with the part-grid Python, no GPU required."""

import importlib.util
import pathlib
from contextlib import nullcontext
from concurrent.futures import Future
import sys
import unittest
from unittest.mock import Mock, patch
import threading

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import onnx_engine as engine
from preview_encoder import IdleRecovery, PreviewEncoder
from grid_replay import PromptReplay, preload_runtime


class Qualified:
    qualified = True

    def encode(self, img):
        return {"result": img}


class LaneTests(unittest.TestCase):
    def setUp(self):
        self.lane = PreviewEncoder(Mock())
        self.addCleanup(self.lane.executor.shutdown)
        self.img = np.zeros((12, 12, 3), np.uint8)

    def test_only_verified_rebuild_can_skip_the_cpu_encoder(self):
        model = self.lane.model
        model.ready = False
        self.lane.stage = Mock()
        self.lane.stage_selector()
        model.ensure_loaded.assert_called_once_with(decoder_only=False)
        self.lane.reference = Future()
        self.lane.reference.set_result({"out": b"probe hash"})
        self.lane.loading = Future()
        self.lane.stage_selector()
        model.ensure_loaded.assert_called_with(decoder_only=True)
        self.lane.release()
        # A refused headroom probe does not leave the first request waiting.
        self.lane.stage_selector()
        model.ensure_loaded.assert_called_with(decoder_only=False)
        self.lane.session = Qualified()
        model.ready = True
        model.ensure_loaded.reset_mock()
        self.lane.stage_selector()
        model.ensure_loaded.assert_not_called()

    def test_only_qualified_session_can_supply_edit_features(self):
        preview = Mock()
        self.lane.session = preview
        self.assertIsNone(self.lane.features(self.img))
        preview.encode.assert_not_called()
        self.lane.session = Qualified()
        self.assertIs(self.lane.features(self.img)["result"], self.img)
        self.assertIsNone(self.lane.read(b"unknown", None, 0))

    def test_failure_or_idle_eviction_discards_inflight_output(self):
        device = Qualified()
        self.lane.session = device
        device.encode = lambda img: self.lane.release() or {"result": img}
        self.assertIsNone(self.lane.features(self.img))
        self.lane.session = device
        device.encode = Mock(side_effect=TimeoutError())
        with self.assertLogs(level="WARNING"):
            self.assertIsNone(self.lane.features(self.img))
        self.assertTrue(self.lane.failed)
        self.assertFalse(self.lane.exact)

    def test_staging_during_queued_preview_never_resubmits_on_same_lane(self):
        self.lane.session = Qualified()
        self.lane.features = Mock()
        self.assertIsNone(self.lane._read(b"queued", (0.2, 0.1), float("inf"), self.img))
        self.lane.features.assert_not_called()
        self.assertTrue(self.lane.exact)

    def test_failed_device_retries_original_pixels_and_keeps_only_cpu_result(self):
        model = object.__new__(engine.OnnxPartEngine)
        model.ensure_loaded = Mock()
        model._last_rgb = None
        model._enc_outs = ["x"]
        model.encoder_runs = model.encoder_reuses = 0
        model._run_encoder = Mock(return_value={"x": np.ones((1,), np.float32)})
        model.accelerator = self.lane
        model.image_pool = engine.ThreadPoolExecutor(2)
        self.addCleanup(model.image_pool.shutdown)
        self.lane.session = Qualified()
        self.lane.session.encode = Mock(side_effect=RuntimeError("device lost"))
        with self.assertLogs(level="WARNING"):
            _, features = model.encode_with_f32(self.img)
        self.assertIs(features, model._run_encoder.return_value)
        self.assertEqual(model._run_encoder.call_args.args[0].shape, (1024, 1024, 3))
        model.encode_with_f32(self.img)
        model._run_encoder.assert_called_once()


class HandoffTests(unittest.TestCase):
    def setUp(self):
        self.model = Mock()
        self.lane = PreviewEncoder(self.model)
        self.addCleanup(self.lane.executor.shutdown)
        self.lane.loading = Future()
        self.cpu = Future()
        self.cpu.set_running_or_notify_cancel()
        self.model.image_pool.submit.return_value = self.cpu

    def publish(self, session):
        ticket, self.lane.loading = self.lane.loading, None
        self.lane.session = session
        ticket.set_result(None)

    def test_qualified_encoder_can_cancel_only_the_private_cpu_run(self):
        self.model._enc_run = engine.encoder_options()

        def start(*args):
            self.publish(Qualified())
            return self.cpu

        self.model.image_pool.submit.side_effect = start
        img = object()
        self.assertIs(self.lane.image_features(img)["result"], img)
        _, pixels, _, options = self.model.image_pool.submit.call_args.args
        self.assertIs(pixels, img)
        self.assertTrue(options.terminate)
        self.assertFalse(self.model._enc_run.terminate)

    def test_cpu_finishes_without_waiting_for_staging(self):
        self.cpu.set_result("reference")
        self.assertEqual(self.lane.image_features(None), "reference")
        self.assertFalse(self.lane.loading.done())
        self.lane.release()
        self.assertFalse(self.model.image_pool.submit.call_args.args[-1].terminate)

    def test_cpu_wins_during_gpu_work(self):
        session = Qualified()
        session.encode = lambda img: self.cpu.set_result("reference") or "gpu"
        self.model.image_pool.submit.side_effect = lambda *a: self.publish(session) or self.cpu
        self.assertEqual(self.lane.image_features(None), "reference")
        self.assertFalse(self.model.image_pool.submit.call_args.args[-1].terminate)

    def test_released_or_preview_only_stage_keeps_the_reference(self):
        for release in (True, False):
            ticket = self.lane.loading = Future()
            preview = Mock()

            def start(*args):
                if release:
                    self.lane.release()
                else:
                    self.publish(preview)
                return cpu

            self.model.image_pool.submit.side_effect = start
            cpu = Future()
            with engine.ThreadPoolExecutor(1) as pool:
                work = pool.submit(self.lane.image_features, None)
                try:
                    ticket.result(timeout=1)
                    self.assertFalse(work.done())
                finally:
                    cpu.set_result("reference")
                self.assertEqual(work.result(timeout=1), "reference")
            preview.encode.assert_not_called()

    def test_device_failure_during_handoff_keeps_the_same_cpu_job(self):
        session = Qualified()

        def fail(img):
            self.cpu.set_result("reference")
            raise RuntimeError("device lost")

        session.encode = fail
        self.model.image_pool.submit.side_effect = lambda *a: self.publish(session) or self.cpu
        self.assertEqual(self.lane.image_features(None), "reference")
        self.model.image_pool.submit.assert_called_once()
        self.assertFalse(self.model.image_pool.submit.call_args.args[-1].terminate)


class RecoveryTests(unittest.TestCase):
    def test_runtime_setup_is_shared_across_lanes_and_rebuilds(self):
        runtime = Mock()
        with engine.ThreadPoolExecutor(2) as pool:
            list(pool.map(preload_runtime, [runtime, runtime]))
        preload_runtime(runtime)
        runtime.preload_dlls.assert_called_once()
        retry = Mock()
        retry.preload_dlls.side_effect = [OSError("unavailable"), None]
        with self.assertRaises(OSError):
            preload_runtime(retry)
        preload_runtime(retry)
        self.assertEqual(retry.preload_dlls.call_count, 2)

    @patch.object(engine, "_cuda_headroom", return_value=True)
    def test_verified_preload_without_any_picture_can_recover(self, check):
        state = IdleRecovery(True)
        state.evicted(0, qualified=False)
        self.assertIsNone(state.pending)
        state.evicted(0, qualified=True)
        self.assertFalse(state.ready(0, 500, .4, .2))
        self.assertTrue(state.ready(0, 490, .4, .2))
        self.assertEqual(check.call_count, 2)

    @patch.object(engine, "_cuda_headroom", return_value=True)
    def test_two_clear_samples_after_pressure_and_only_one_attempt(self, check):
        state = IdleRecovery(True)
        state.evicted(10, qualified=True)
        for physical, commit in ((None, .2), (.34, .2), (.4, None), (.4, .14)):
            self.assertFalse(state.ready(10, 240, .4, .2))
            self.assertFalse(state.ready(10, 230, physical, commit))
        check.side_effect = [True, False, True, True]
        for remaining in (220, 210, 200):
            self.assertFalse(state.ready(10, remaining, .4, .2))
        self.assertTrue(state.ready(10, 190, .4, .2))
        check.assert_called_with(8192, max_busy=30)
        state.evicted(10, qualified=True)
        self.assertIsNone(state.pending)
        state.evicted(11, qualified=True)
        self.assertEqual(state.pending, 11)

    @patch.object(engine, "_cuda_headroom")
    def test_expired_superseded_and_manual_policies_do_not_probe(self, check):
        for enabled, used, remaining in ((True, 1, 30), (True, 2, 400), (False, 1, 400)):
            state = IdleRecovery(enabled)
            state.evicted(1, qualified=True)
            self.assertFalse(state.ready(used, remaining, .4, .2))
            self.assertIsNone(state.pending)
        check.assert_not_called()


@unittest.skipUnless(importlib.util.find_spec("torch"), "optional torch runtime")
class CaptureTests(unittest.TestCase):
    def setUp(self):
        import exact_encoder as exact

        self.encoder = object.__new__(exact.ExactEncoder)
        self.encoder.input = self.encoder.plan = self.encoder.names = object()
        self.encoder.stream = object()
        self.cuda = Mock()
        self.cuda.stream.side_effect = lambda *_: nullcontext()
        self.cuda.graph.side_effect = lambda *a, **kw: nullcontext()
        self.forward = Mock()
        self.probe = Mock()
        for module, name, value in ((exact.torch, "cuda", self.cuda),
                                    (exact.torch, "aminmax", self.probe),
                                    (exact, "forward", self.forward)):
            swap = patch.object(module, name, value)
            swap.start()
            self.addCleanup(swap.stop)
        self.invalid = RuntimeError("cudaErrorStreamCaptureInvalidated")

    def test_retry_after_delayed_error_keeps_only_second_graph(self):
        graphs = [object(), object()]
        self.cuda.CUDAGraph.side_effect = graphs
        outputs = object()
        self.forward.side_effect = [self.invalid, outputs]
        self.probe.side_effect = [RuntimeError("previous error during capture"), None]
        with self.assertLogs(level="WARNING"):
            self.encoder._record()
        self.assertIs(self.encoder.capture, graphs[1])
        self.assertIs(self.encoder.outputs, outputs)
        self.assertEqual(self.cuda.Stream.call_count, 2)
        self.encoder.stream.synchronize.assert_called_once()

    def test_two_invalidations_leave_the_direct_plan(self):
        self.forward.side_effect = self.invalid
        with self.assertLogs(level="WARNING"):
            self.encoder._record()
        self.assertIsNone(self.encoder.capture)
        self.assertEqual(self.forward.call_count, 2)
        self.assertFalse(hasattr(self.encoder, "outputs"))

    def test_unrelated_error_or_persistently_failed_stream_aborts(self):
        self.forward.side_effect = RuntimeError("out of memory")
        with self.assertRaisesRegex(RuntimeError, "out of memory"):
            self.encoder._record()
        self.probe.assert_not_called()
        self.forward.side_effect = self.probe.side_effect = self.invalid
        with self.assertRaisesRegex(RuntimeError, "cudaErrorStreamCaptureInvalidated"):
            self.encoder._record()
        self.assertEqual(self.probe.call_count, 2)


class ReplayTests(unittest.TestCase):
    def test_host_pressure_releases_only_cpu_encoder_until_deadline(self):
        class Decoder:
            fixed_prompts = True

        model = object.__new__(engine.OnnxPartEngine)
        model._enc_sess = object()
        model._dec_sess = decoder = object()
        model.grid_decoder = Mock(session=Decoder())
        lane = model.accelerator = PreviewEncoder(model)
        self.addCleanup(lane.executor.shutdown)
        lane.session = Qualified()
        lane.session.park = Mock(return_value=12 * 1024**3)
        self.assertTrue(lane.park(.30, .16, idle_seconds=185))
        self.assertFalse(model.loaded)
        self.assertTrue(model.ready)
        self.assertIs(model._dec_sess, decoder)
        self.assertTrue(lane.park(.30, .16, idle_seconds=295))
        self.assertFalse(lane.park(.30, .16, idle_seconds=300))
        self.assertFalse(lane.park(.24, .16, idle_seconds=180))
        self.assertFalse(lane.park(.30, .09, idle_seconds=180))
        lane.session.park.return_value = 4 * 1024**3
        self.assertFalse(lane.park(.30, .16, idle_seconds=180))
        lane.release()
        self.assertFalse(model.ready)
        model.enc_path = "original"
        model._cpu_session = Mock()
        model._cpu_session.return_value.get_inputs.return_value = [Mock()]
        model._cpu_session.return_value.get_outputs.return_value = [Mock()]
        model.ensure_loaded()
        model._cpu_session.assert_called_once_with("original")
        self.assertTrue(model.loaded)
        self.assertIs(model._dec_sess, decoder)

    def test_park_only_keeps_verified_graphs_with_memory_to_spare(self):
        class Decoder:
            fixed_prompts = True

        model = Mock()
        model.grid_decoder.session = Decoder()
        model.grid_decoder.session.current = {}
        lane = PreviewEncoder(model)
        self.addCleanup(lane.executor.shutdown)
        lane.session = Qualified()
        lane.session.park = Mock(return_value=10 * 1024**3)
        lane.entry = object()
        self.assertTrue(lane.park(.4, .22))
        self.assertIsNone(lane.entry)
        self.assertIsNone(model._last_features)
        self.assertIsNone(model.grid_decoder.session.current)
        self.assertTrue(lane.exact)
        for ram, commit in ((.2, .5), (.5, .12), (None, .4), (.4, None)):
            self.assertFalse(lane.park(ram, commit))
        lane.session.park.assert_called_once()
        self.assertTrue(lane.park(.37, .14))
        with lane.pointer:
            self.assertFalse(lane.park(.37, .14))
        lane.session.park.return_value = 3 * 1024**3
        self.assertFalse(lane.park(.6, .5))
        lane.session.park.side_effect = RuntimeError("device lost")
        self.assertFalse(lane.park(.6, .5))
        lane.session = object()
        self.assertFalse(lane.park(.6, .5))

    def test_prompt_capture_and_requests_share_one_cuda_thread(self):
        class Tracked(PromptReplay):
            def _stage(self, *args):
                self.capture_thread = threading.get_ident()

            def _run(self, *args):
                return threading.get_ident()

        decoder = Tracked(None, None, None)
        with engine.ThreadPoolExecutor(2) as pool:
            calls = [pool.submit(decoder.run, {}, [], {}) for _ in range(4)]
            self.assertEqual({call.result() for call in calls}, {decoder.capture_thread})
        self.assertNotEqual(decoder.capture_thread, threading.get_ident())

    def test_evicted_session_can_restage_without_bypassing_failed_probe_backoff(self):
        device = engine.GridDecoder()
        device._next_probe = 123
        device.release()
        self.assertEqual(device._next_probe, 123)
        device.session = object()
        device.release()
        self.assertEqual(device._next_probe, 0)

    def test_interleaved_point_restores_background_embedding(self):
        decoder = object.__new__(PromptReplay)
        decoder.inputs = {"input_points": Mock(), "image": Mock()}
        decoder.current = None
        decoder.lock = threading.Lock()
        decoder.session = decoder.binding = Mock()
        decoder.outputs = {"out": Mock()}
        left, right = {}, {}
        for n, (image, slot) in enumerate(
            [(3, left), (3, left), (7, right), (3, left)]
        ):
            decoder.run(
                {"input_points": np.array([n]), "image": np.array([image])},
                ["out"],
                slot,
            )
        self.assertEqual(
            [
                int(a.args[0][0])
                for a in decoder.inputs["image"].update_inplace.call_args_list
            ],
            [3, 7, 3],
        )
        self.assertEqual(decoder.inputs["input_points"].update_inplace.call_count, 4)

    def test_colour_work_overlaps_without_changing_prompt_order(self):
        rng = np.random.default_rng(72)
        rgb = rng.integers(0, 256, (135, 171, 3), np.uint8)
        f = rng.normal(size=(1, 12, 64, 64)).astype(np.float32)
        original, mask = engine.discover_semantic_seeds(f, rgb)
        overlapped, other = engine.discover_semantic_seeds(
            f, rgb, colour=engine.colour_seeds(rgb)
        )
        self.assertEqual(original, overlapped)
        np.testing.assert_array_equal(mask, other)


if __name__ == "__main__":
    unittest.main()
