"""Exactness of the H3 engine delta (codec, container, packer) on small synthetic checkpoints.

  <H3 worker venv python> -I scripts/h3-engine/test_codec.py

1. fast2-nib4 rebuilds the target codes bit for bit on CPU (numba table path and numpy fallback) and GPU, and goes back, three
   round trips without drift; extremes (-128 <-> 127), |d| = 2..7, level-3 escapes and a ragged last chunk included.
   fast2-esc2 (v2 trunk) the same on the torch path (CPU and GPU), gives fast2-nib4's delta chunk for chunk in fewer
   bytes; a damaged index, a flipped symbol or a truncated section is refused before any code changes, and a flipped
   value that keeps every count changes exactly one weight (so the round-trip compare is what catches it).
2. i16d8 and xor rebuild BF16 / F16 / F32 tensors bit for bit, sign flips and escapes included.
3. pack.py streams two safetensors files into a .h3delta and its own verify pass accepts it; identical tensors are
   listed, not stored; a damaged package is rejected by the reader.
"""
import json
import os
import struct
import subprocess
import sys
import tempfile
import unittest

import numpy as np
import torch

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import codec  # noqa: E402
import container  # noqa: E402


def code_pair(n=1_000_003, seed=0):
    g = torch.Generator().manual_seed(seed)
    a = torch.randint(-128, 128, (n,), generator=g, dtype=torch.int16)
    near = torch.randint(-1, 2, (n,), generator=g, dtype=torch.int16)
    esc = (torch.rand(n, generator=g) < 0.14) * torch.randint(-7, 8, (n,), generator=g, dtype=torch.int16)
    far = (torch.rand(n, generator=g) < 0.002) * torch.randint(-127, 128, (n,), generator=g, dtype=torch.int16)
    b = (a + near + esc + far).clamp(-128, 127)
    a[:4] = torch.tensor([-128, 127, -128, 127], dtype=torch.int16)
    b[:4] = torch.tensor([127, -128, -128, 127], dtype=torch.int16)
    return a.to(torch.int8), b.to(torch.int8)


class Fast2(unittest.TestCase):
    chunk = 4096 * 8  # many chunks, ragged last chunk, odd escape starts

    def sections(self, a, b):
        sec = codec.encode_int8(a, b, chunk=self.chunk)
        self.assertGreater(sec["n_l3"], 0)
        self.assertGreater(sec["n_esc"], sec["n_l3"])
        return sec

    def test_cpu_table_threads(self):
        a, b = code_pair()
        sec = self.sections(a, b)
        cu = a.numpy().copy().view(np.uint8)
        for _ in range(3):
            codec.apply_fast2_cpu(cu, sec, +1, threads=4)
            self.assertTrue(np.array_equal(cu, b.numpy().view(np.uint8)))
            codec.apply_fast2_cpu(cu, sec, -1, threads=4)
            self.assertTrue(np.array_equal(cu, a.numpy().view(np.uint8)))

    def test_cpu_numba_and_numpy_paths(self):
        self.assertIsNotNone(codec._numba_kernel(), "numba kernel did not load in this venv")
        a, b = code_pair(seed=3)
        sec = self.sections(a, b)
        for apply in (codec.apply_fast2_cpu, codec.apply_fast2_cpu_numpy):
            cu = a.numpy().copy().view(np.uint8)
            apply(cu, sec, +1, threads=4)
            self.assertTrue(np.array_equal(cu, b.numpy().view(np.uint8)), apply.__name__)
            apply(cu, sec, -1, threads=4)
            self.assertTrue(np.array_equal(cu, a.numpy().view(np.uint8)), apply.__name__)

    def test_cpu_blocks_inside_chunks_and_damaged_index(self):
        import cpu_kernel
        a, b = code_pair(n=3 * cpu_kernel.BLOCK * 2 + 5, seed=4)  # 2 blocks per chunk, ragged last block
        sec = codec.encode_int8(a, b, chunk=2 * cpu_kernel.BLOCK)
        cu = a.numpy().copy().view(np.uint8)
        codec.apply_fast2_cpu(cu, sec, +1)
        self.assertTrue(np.array_equal(cu, b.numpy().view(np.uint8)))
        codec.apply_fast2_cpu(cu, sec, -1)
        self.assertTrue(np.array_equal(cu, a.numpy().view(np.uint8)))
        bad = dict(sec, esc_index=sec["esc_index"].copy())
        bad["esc_index"][1] += 1
        with self.assertRaises(ValueError):
            codec.apply_fast2_cpu(cu, bad, +1)
        self.assertTrue(np.array_equal(cu, a.numpy().view(np.uint8)), "a refused package must not touch the codes")

    @unittest.skipUnless(torch.cuda.is_available(), "no CUDA")
    def test_gpu(self):
        a, b = code_pair(seed=1)
        sec = self.sections(a, b)
        dev = torch.device("cuda")
        g = dict(sec, packed=torch.from_numpy(sec["packed"]).to(dev), nibbles=torch.from_numpy(sec["nibbles"]).to(dev),
                 l3=torch.from_numpy(sec["l3"]).to(dev))
        codes = a.clone().to(dev)
        for _ in range(3):
            codec.apply_fast2(codes, g, +1)
            self.assertTrue(torch.equal(codes.cpu(), b))
            codec.apply_fast2(codes, g, -1)
            self.assertTrue(torch.equal(codes.cpu(), a))

    def test_cpu_torch_same_delta(self):
        a, b = code_pair(seed=2)
        sec = self.sections(a, b)
        t = dict(sec, packed=torch.from_numpy(sec["packed"]), nibbles=torch.from_numpy(sec["nibbles"]),
                 l3=torch.from_numpy(sec["l3"]))
        codes = a.clone()
        codec.apply_fast2(codes, t, +1)
        self.assertTrue(torch.equal(codes, b))


def esc2_pair(n=1_000_003, seed=0):
    """Codes whose escapes look like the Ref2VA trunk (mostly +-2, then +-3, +-4..7, a few raw), extremes included."""
    g = torch.Generator().manual_seed(seed)
    a = torch.randint(-128, 128, (n,), generator=g, dtype=torch.int16)
    near = torch.randint(-1, 2, (n,), generator=g, dtype=torch.int16)
    u = torch.rand(n, generator=g)
    sign = torch.randint(0, 2, (n,), generator=g, dtype=torch.int16) * 2 - 1
    mag = torch.where(u < 0.83, 2, torch.where(u < 0.97, 3, torch.randint(4, 8, (n,), generator=g, dtype=torch.int16)))
    esc = (torch.rand(n, generator=g) < 0.14) * sign * mag
    far = (torch.rand(n, generator=g) < 0.002) * torch.randint(-127, 128, (n,), generator=g, dtype=torch.int16)
    d = torch.where(far != 0, far, torch.where(esc != 0, esc, near))
    b = (a + d).clamp(-128, 127)
    a[:4] = torch.tensor([-128, 127, -128, 127], dtype=torch.int16)
    b[:4] = torch.tensor([127, -128, -128, 127], dtype=torch.int16)
    return a.to(torch.int8), b.to(torch.int8)


class Fast2Esc2(unittest.TestCase):
    chunk = 4096 * 8  # many chunks, ragged last chunk, escape ranges starting at any offset mod 4

    def sections(self, a, b, dev="cpu"):
        sec = codec.encode_int8_esc2(a, b, chunk=self.chunk)
        self.assertGreater(sec["n_raw"], 0)
        self.assertGreater(sec["n_nib"], sec["n_raw"])
        self.assertGreater(sec["n_esc"], 4 * sec["n_nib"])  # most escapes stay in the 2-bit level
        t = {k: torch.from_numpy(sec[k]).to(dev) for k in codec.ESC2_SECTIONS}
        return sec, dict(sec, **t)

    def round_trip(self, dev):
        for seed, pair in ((1, esc2_pair), (2, code_pair)):  # realistic escapes, then uniform |d| <= 7
            a, b = pair(seed=seed)
            s = codec.encode_int8_esc2(a, b, chunk=self.chunk)
            self.assertGreater(s["n_raw"], 0)
            t = dict(s, **{k: torch.from_numpy(s[k]).to(dev) for k in codec.ESC2_SECTIONS})
            codes = a.clone().to(dev)
            for _ in range(3):
                codec.apply_fast2_esc2(codes, t, +1, check=True)
                self.assertTrue(torch.equal(codes.cpu(), b))
                codec.apply_fast2_esc2(codes, t, -1)
                self.assertTrue(torch.equal(codes.cpu(), a))

    def test_round_trip_cpu(self):
        self.round_trip("cpu")

    @unittest.skipUnless(torch.cuda.is_available(), "no CUDA")
    def test_round_trip_gpu(self):
        self.round_trip("cuda")

    def test_same_delta_as_fast2_nib4_and_smaller(self):
        a, b = esc2_pair(seed=3)
        sec, t = self.sections(a, b)
        v1 = codec.encode_int8(a, b, chunk=self.chunk)
        old = dict(v1, packed=torch.from_numpy(v1["packed"]), nibbles=torch.from_numpy(v1["nibbles"]),
                   l3=torch.from_numpy(v1["l3"]))
        for c in range((sec["n"] + self.chunk - 1) // self.chunk):
            self.assertTrue(torch.equal(codec.esc2_chunk_delta(t, c),
                                        codec.fast2_chunk_delta(old["packed"], old["nibbles"], old["l3"],
                                                                v1["esc_index"], v1["l3_index"], c, v1["n"],
                                                                self.chunk)))
        esc_bytes = sum(sec[k].size for k in ("esc2", "nibbles", "raw"))
        self.assertLess(esc_bytes, 0.7 * (v1["nibbles"].size + v1["l3"].size))

    def test_damaged_input_is_refused_before_any_write(self):
        a, b = esc2_pair(seed=4)
        sec, t = self.sections(a, b)
        damaged = {
            "index": dict(t, nib_index=sec["nib_index"].copy()),
            "esc2 symbol": dict(t, esc2=t["esc2"].clone()),
            "truncated raw": dict(t, raw=t["raw"][:-1]),
            "packed symbol": dict(t, packed=t["packed"].clone()),
        }
        damaged["index"]["nib_index"][1] += 1
        e2 = damaged["esc2 symbol"]["esc2"]
        e2[0] = e2[0] ^ 3 if int(e2[0]) & 3 == 3 else e2[0] | 3  # first level-2 symbol <-> ESC2: count +-1
        pk = damaged["packed symbol"]["packed"]
        j = int(torch.nonzero((pk & 3) == 1)[0])  # a delta-0 symbol becomes ESC: every later escape shifts
        pk[j] = pk[j] | 3
        for what, bad in damaged.items():
            codes = a.clone()
            with self.assertRaises(ValueError, msg=what):
                codec.apply_fast2_esc2(codes, bad, +1, check=True)
            self.assertTrue(torch.equal(codes, a), f"{what}: a refused package must not touch the codes")
        with self.assertRaises(ValueError):  # the cheap layout check alone sees a truncated section
            codec.esc2_layout(damaged["truncated raw"])

    def test_flipped_value_is_caught_by_the_compare_not_by_the_counts(self):
        a, b = esc2_pair(seed=5)
        sec, t = self.sections(a, b)
        bad = dict(t, nibbles=t["nibbles"].clone())
        nb = bad["nibbles"]
        j = int(torch.nonzero(((nb & 15) != 0) & ((nb & 15) != 1))[0])  # a nibble value, not a level-4 marker
        nb[j] = nb[j] ^ 1  # e.g. +3 -> +2: same counts, one wrong weight
        codes = a.clone()
        codec.apply_fast2_esc2(codes, bad, +1, check=True)  # the counts still agree: not refused
        self.assertEqual(int((codes != b).sum()), 1, "exactly one weight must differ from the target")


class Floats(unittest.TestCase):
    def test_i16d8_bf16_and_f16(self):
        g = torch.Generator().manual_seed(3)
        for dt in (torch.bfloat16, torch.float16):
            x = (torch.randn(50_001, generator=g) * 0.05).to(dt)
            y = (x.float() * (1 + 0.04 * torch.randn(50_001, generator=g))).to(dt)
            y[:100] = -x[:100]  # sign flips: escapes
            sec = codec.encode_i16d8(x, y)
            self.assertGreater(sec["n_esc"], 0)
            v = x.clone()
            codec.apply_i16d8(v, torch.from_numpy(sec["d8"]), torch.from_numpy(sec["esc16"]), +1)
            self.assertTrue(torch.equal(v.view(torch.int16), y.view(torch.int16)))
            codec.apply_i16d8(v, torch.from_numpy(sec["d8"]), torch.from_numpy(sec["esc16"]), -1)
            self.assertTrue(torch.equal(v.view(torch.int16), x.view(torch.int16)))
            idx = codec.i16d8_index(sec["d8"], chunk=4096)  # chunked path, ragged last chunk
            codec.apply_i16d8(v, torch.from_numpy(sec["d8"]), torch.from_numpy(sec["esc16"]), +1, idx, 4096)
            self.assertTrue(torch.equal(v.view(torch.int16), y.view(torch.int16)))

    def test_xor(self):
        x, y = torch.randn(999), torch.randn(999)
        sec = codec.encode_xor(x, y)
        v = x.clone()
        codec.apply_xor(v, torch.from_numpy(sec["xor"]))
        self.assertTrue(torch.equal(v.view(torch.int32), y.view(torch.int32)))
        codec.apply_xor(v, torch.from_numpy(sec["xor"]))
        self.assertTrue(torch.equal(v.view(torch.int32), x.view(torch.int32)))


def write_safetensors(path, tensors):
    types = {torch.int8: "I8", torch.uint8: "U8", torch.bfloat16: "BF16", torch.float16: "F16", torch.float32: "F32"}
    header, off, blobs = {}, 0, []
    for k, t in tensors.items():
        raw = t.contiguous().view(torch.uint8).numpy().tobytes()
        header[k] = {"dtype": types[t.dtype], "shape": list(t.shape), "data_offsets": [off, off + len(raw)]}
        off += len(raw)
        blobs.append(raw)
    h = json.dumps(header).encode()
    h += b" " * (-len(h) % 8)
    with open(path, "wb") as f:
        f.write(struct.pack("<Q", len(h)) + h + b"".join(blobs))


class Packer(unittest.TestCase):
    def test_pack_and_verify(self):
        a, b = code_pair(n=300 * 257, seed=4)
        g = torch.Generator().manual_seed(5)
        rt = (torch.randn(64, 96, generator=g) * 0.02).to(torch.bfloat16)
        base = {
            "blocks.0.mlp.fc1.weight": a.view(300, 257),
            "blocks.0.mlp.fc1.weight_scale": torch.rand(300, 1, generator=g),
            "blocks.0.mlp.fc1.comfy_quant": torch.tensor(list(b'{"format": "int8_tensorwise"}'), dtype=torch.uint8),
            "token_refiner.blocks.0.attn.qkv_proj.weight": rt,
            "blocks.0.adaln_proj.linear.weight": torch.randn(48, 8, generator=g).to(torch.float16),
            "final_layer.video_out.weight": torch.randn(12, 64, generator=g),
            "rope.inv_freq": torch.rand(16, generator=g),
        }
        target = dict(base)
        target["blocks.0.mlp.fc1.weight"] = b.view(300, 257)
        target["blocks.0.mlp.fc1.weight_scale"] = base["blocks.0.mlp.fc1.weight_scale"] * 1.01
        target["token_refiner.blocks.0.attn.qkv_proj.weight"] = (rt.float() * 1.03).to(torch.bfloat16)
        target["blocks.0.adaln_proj.linear.weight"] = torch.randn(48, 8, generator=g).to(torch.float16)
        target["final_layer.video_out.weight"] = base["final_layer.video_out.weight"] + 1e-3
        for trunk in ("fast2-esc2", "fast2-nib4"):  # the default, then v1 (its packages must still be made and load)
            with self.subTest(trunk=trunk), tempfile.TemporaryDirectory() as d:
                self.pack_and_verify(d, base, target, trunk)

    def pack_and_verify(self, d, base, target, trunk):
        fb, ft, out = (os.path.join(d, n) for n in ("x_fl2va.safetensors", "x_ref2va.safetensors", "x.h3delta"))
        write_safetensors(fb, base)
        write_safetensors(ft, target)
        cmd = [sys.executable, "-I", os.path.join(HERE, "pack.py"), fb, ft, out, "--cpu-threads", "2"]
        r = subprocess.run(cmd + ["--trunk-codec", trunk], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        verify = json.loads(r.stdout.strip().splitlines()[-1])["verify"]
        self.assertEqual(verify["mismatch"], [])
        self.assertEqual(verify["tensors"], 5)
        pkg = container.Reader(out)
        try:
            self.assertEqual(sorted(pkg.header["identical"]), ["blocks.0.mlp.fc1.comfy_quant", "rope.inv_freq"])
            self.assertEqual(pkg.header["base"]["engine"], "fl2va")
            self.assertEqual(pkg.header["target"]["engine"], "ref2va")
            codecs = {k: v["codec"] for k, v in pkg.tensors.items()}
            self.assertEqual(codecs["blocks.0.mlp.fc1.weight"], trunk)
            self.assertEqual(codecs["blocks.0.mlp.fc1.weight_scale"], "replace")
            self.assertEqual(codecs["token_refiner.blocks.0.attn.qkv_proj.weight"], "i16d8")
            self.assertEqual(codecs["blocks.0.adaln_proj.linear.weight"], "xor")
            self.assertEqual(codecs["final_layer.video_out.weight"], "xor")
            off, _ = pkg.tensors["blocks.0.mlp.fc1.weight"]["sections"]["packed"]
        finally:
            del pkg
        with open(out, "r+b") as f:  # one flipped bit in the trunk delta: the packer's verify must refuse it
            f.seek(off + 100)
            byte = f.read(1)[0]
            f.seek(off + 100)
            f.write(bytes([byte ^ 1]))
        r = subprocess.run(cmd + ["--verify-only"], capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("MISMATCH blocks.0.mlp.fc1.weight", r.stdout)
        with open(out, "r+b") as f:
            f.seek(0)
            f.write(b"XXXXXXXX")
        with self.assertRaises(ValueError):
            container.Reader(out)

if __name__ == "__main__":
    unittest.main(verbosity=2)
