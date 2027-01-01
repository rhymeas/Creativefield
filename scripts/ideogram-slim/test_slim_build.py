"""The Slim build without a graphics card or model weights:  python scripts/ideogram-slim/test_slim_build.py
(a Python with torch, safetensors and comfy_kitchen). A real access violation ends the child process here on Windows."""
import json
import os
import shutil
import sys
import tempfile
import unittest

os.environ["CUDA_VISIBLE_DEVICES"] = "-1"  # an empty value is dropped on Windows
here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, here)

import torch  # noqa: E402
from safetensors import safe_open  # noqa: E402
from safetensors.torch import load_file, save_file  # noqa: E402

import slim_build  # noqa: E402
from slim_io import Reader, Writer  # noqa: E402

CRASH_ONCE = '''import os, sys
flag = sys.argv[2] + ".crashed"
if not os.path.exists(flag):
    open(flag, "w").close()
    open(sys.argv[4], "wb").write(b"half")
    import faulthandler
    faulthandler._read_null()  # access violation, as seen in torch_cpu
open(sys.argv[2], "wb").write(b"whole")
'''
CRASH_ALWAYS = "import faulthandler\nfaulthandler._read_null()\n"
STUCK = "import time\ntime.sleep(60)\n"


def int8_file(path: str) -> None:
    import comfy_kitchen  # noqa: F401
    torch.manual_seed(0)
    state = {"norm.weight": torch.ones(7, dtype=torch.bfloat16), "llm_cond_proj.weight": torch.randn(256, 512, dtype=torch.bfloat16)}
    conf = torch.tensor(list(json.dumps({"format": "int8_tensorwise", "convrot": True, "convrot_groupsize": 256}).encode()), dtype=torch.uint8)
    for i in range(3):
        q, scale = torch.ops.comfy_kitchen.quantize_int8_convrot_weight(torch.randn(1024, 2560, dtype=torch.bfloat16) * 0.02, 256)
        state |= {f"layers.{i}.ff.weight": q.contiguous(), f"layers.{i}.ff.weight_scale": scale.contiguous(), f"layers.{i}.ff.comfy_quant": conf.clone()}
    save_file(state, path, metadata={"config": '{"pdd_steps": 6}'})


class SlimBuild(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.src = os.path.join(self.tmp.name, "m_int8_convrot.safetensors")
        self.child = slim_build.CHILD
        slim_build._GAVE_UP.clear()

    def tearDown(self):
        slim_build.CHILD = self.child
        self.tmp.cleanup()

    def use_child(self, code: str) -> None:
        slim_build.CHILD = os.path.join(self.tmp.name, "child.py")
        with open(slim_build.CHILD, "w") as fh:
            fh.write(code)
        with open(self.src, "wb") as fh:
            fh.write(b"int8")

    def test_writer_and_reader_agree_with_safetensors(self):
        path = os.path.join(self.tmp.name, "t.safetensors")
        want = {"big": torch.randn(1024, 1024), "half": torch.randn(3, 5, dtype=torch.bfloat16), "bytes": torch.arange(7, dtype=torch.uint8),
                "one": torch.tensor(2.5), "tiny": torch.randn(3, 3).to(torch.float8_e4m3fn), "none": torch.empty(0, 4), "big8": torch.randint(-128, 127, (2048, 1024), dtype=torch.int8)}
        out = Writer(path, 5000)
        for name, tensor in want.items():
            out[name] = tensor
        out.close({"a": "b"})
        got = load_file(path)
        with Reader(path) as mine, safe_open(path, "pt") as theirs:
            self.assertEqual(mine.metadata(), {"a": "b"})
            self.assertEqual(theirs.metadata(), {"a": "b"})
            self.assertEqual(set(mine.keys()), set(want))
            for name, tensor in want.items():
                self.assertTrue(torch.equal(got[name].float(), tensor.float()) and got[name].dtype == tensor.dtype, name)
                self.assertTrue(torch.equal(mine.get_tensor(name).float(), tensor.float()), name)

    def test_a_cut_off_source_is_an_error_not_a_crash(self):
        save_file({"a": torch.randn(100, 100)}, self.src)
        with open(self.src, "r+b") as fh:
            fh.truncate(20_000)
        with self.assertRaisesRegex(ValueError, "not a complete model file"):
            Reader(self.src)

    def test_builds_in_a_child_process_and_keeps_every_other_tensor(self):
        int8_file(self.src)
        dest = slim_build.slim_copy(self.src, "_cf_w4a8.safetensors", "h3_w4a8")
        self.assertTrue(dest.endswith("m_int8_convrot_cf_w4a8.safetensors"))
        got, source = load_file(dest), load_file(self.src)
        for i in range(3):
            self.assertEqual(json.loads(bytes(got[f"layers.{i}.ff.comfy_quant"].tolist()))["format"], "asym_w4a8_int8")
            self.assertEqual(tuple(got[f"layers.{i}.ff.weight"].shape), (1024, 1280))
        for name in ("norm.weight", "llm_cond_proj.weight"):
            self.assertTrue(torch.equal(got[name], source[name]))
        with safe_open(dest, "pt") as fh:
            self.assertEqual(fh.metadata()["config"], '{"pdd_steps": 6}')
        self.assertEqual([n for n in os.listdir(self.tmp.name) if n.endswith(".part")], [])

    def test_a_source_downloaded_for_the_copy_is_deleted(self):
        int8_file(self.src)
        marker = self.src + slim_build.MARKER
        open(marker, "w").close()
        dest = slim_build.slim_copy(self.src, "_cf_w4a8.safetensors", "h3_w4a8")
        self.assertTrue(slim_build.complete(dest))
        self.assertFalse(os.path.exists(self.src) or os.path.exists(marker))
        self.assertEqual(slim_build.slim_copy(self.src, "_cf_w4a8.safetensors", "h3_w4a8"), dest)  # works without the source

    def test_the_persons_own_source_and_a_cut_off_copy_delete_nothing(self):
        int8_file(self.src)
        dest = slim_build.slim_copy(self.src, "_cf_w4a8.safetensors", "h3_w4a8")
        self.assertTrue(os.path.exists(self.src))
        open(self.src + slim_build.MARKER, "w").close()
        with open(dest, "r+b") as fh:
            fh.truncate(os.path.getsize(dest) - 10)
        slim_build.drop_source(self.src, dest)
        self.assertTrue(os.path.exists(self.src))

    def test_nothing_is_written_or_deleted_in_a_lent_models_folder(self):
        int8_file(self.src)
        lent = os.path.dirname(self.src)
        paths = os.path.join(self.tmp.name, "..", os.path.basename(self.tmp.name) + ".yaml")
        with open(paths, "w") as fh:
            fh.write("found:\n  diffusion_models: %s\n" % json.dumps(lent))
        argv, sys.argv = sys.argv, [*sys.argv, "--extra-model-paths-config", paths]
        try:
            self.assertTrue(slim_build.lent(self.src))
            self.assertEqual(slim_build.slim_copy(self.src, "_cf_w4a8.safetensors", "h3_w4a8"), self.src)
            self.assertFalse(os.path.exists(self.src.replace(".safetensors", "_cf_w4a8.safetensors")))
            open(self.src + slim_build.MARKER, "w").close()
            shutil.copy(self.src, self.src + ".copy.safetensors")
            slim_build.drop_source(self.src, self.src + ".copy.safetensors")
            self.assertTrue(os.path.exists(self.src))
        finally:
            sys.argv = argv
            os.remove(paths)

    def test_newer_truncated_copy_is_rebuilt_without_removing_user_weights(self):
        int8_file(self.src)
        dest = self.src.replace(".safetensors", "_cf_w4a8.safetensors")
        with open(dest, "wb") as fh:
            fh.write(b"interrupted")
        self.assertEqual(slim_build.slim_copy(self.src, "_cf_w4a8.safetensors", "h3_w4a8"), dest)
        self.assertTrue(slim_build.complete(dest))
        self.assertTrue(os.path.isfile(self.src))

    def test_incomplete_copy_without_source_requests_install(self):
        dest = self.src.replace(".safetensors", "_cf_w4a8.safetensors")
        for header in (b"[]", b'{"a":{"data_offsets":[]}}', b'{"a":{"data_offsets":[0,128]}}'):
            with open(dest, "wb") as fh:
                fh.write(len(header).to_bytes(8, "little") + header)
            with self.assertRaisesRegex(FileNotFoundError, "Install"):
                slim_build.slim_copy(self.src, "_cf_w4a8.safetensors", "h3_w4a8")

    def test_a_crash_is_tried_once_more(self):
        self.use_child(CRASH_ONCE)
        freed = []
        dest = slim_build.slim_copy(self.src, "_s.safetensors", "x", lambda: freed.append(1))
        with open(dest, "rb") as fh:
            self.assertEqual(fh.read(), b"whole")
        self.assertEqual(freed, [1])
        self.assertEqual([n for n in os.listdir(self.tmp.name) if n.endswith(".part")], [])

    def test_two_crashes_use_the_original_weights_until_a_restart(self):
        self.use_child(CRASH_ALWAYS)
        self.assertEqual(slim_build.slim_copy(self.src, "_s.safetensors", "x"), self.src)
        slim_build.CHILD = "never started"
        self.assertEqual(slim_build.slim_copy(self.src, "_s.safetensors", "x"), self.src)

    def test_a_build_that_stands_still_is_stopped(self):
        self.use_child(STUCK)
        slim_build.SILENT_SECONDS, before = 1, slim_build.SILENT_SECONDS
        try:
            self.assertEqual(slim_build.slim_copy(self.src, "_s.safetensors", "x"), self.src)
        finally:
            slim_build.SILENT_SECONDS = before

    def test_no_room_uses_the_original_weights(self):
        self.use_child(CRASH_ALWAYS)
        slim_build.SPARE_BYTES, before = 10**18, slim_build.SPARE_BYTES
        try:
            self.assertEqual(slim_build.slim_copy(self.src, "_s.safetensors", "x"), self.src)
            self.assertEqual(slim_build._GAVE_UP, set())  # room can be made: the next run looks again
        finally:
            slim_build.SPARE_BYTES = before


if __name__ == "__main__":
    unittest.main()
