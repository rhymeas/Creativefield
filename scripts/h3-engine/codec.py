"""Exact deltas between two checkpoints that share one layout (MiniMax-H3 FL2VA -> Ref2VA, Comfy-Org pruned INT8 ConvRot).

Codecs, all exact and invertible, all decodable on the GPU with a few elementwise ops (no entropy decoder):

  fast2-esc2  int8 codes, the default trunk codec since 2026-12-09 (IDEA-3415). d = (c_to - c_from) mod 256. Level 1:
              2-bit symbols {-1, 0, +1, ESC}, four per byte. Level 2 (one per ESC, in order): 2-bit symbols holding
              the tensor's three escape values (`esc_values`, default -2, +2, -3) or ESC2. Level 3 (one per ESC2): a
              nibble for 2 <= |d| <= 7, 0 = level 4. Level 4: d as a raw byte. Per CHUNK weights the running ESC,
              ESC2 and level-4 counts are stored, so any chunk decodes on its own. Escape values measured on the
              Ref2VA trunk: +-2 82.6 %, +-3 14.5 %, +-4 2.3 %, rest 0.6 %, so an escape costs ~2.4 bits, not 4.
  fast2-nib4  the v1 trunk codec (packages of 2026-12-08 still load): level 2 is the nibble, level 3 the raw byte.
              Apply (both): uint8 add (to) or subtract (back), wrap-around, bit for bit.
  i16d8       BF16/F16 bit patterns as integers. d = (b_to - b_from) mod 65536 as int16; stored as int8, -128 = escape,
              escapes as int16 in order. Close floats of one sign have close bit patterns, so 97 % fit in a byte.
  xor         raw x = a XOR b, its own inverse (F32 heads and the 8-wide AdaLN projections, which share no basis).
  replace     the target's values as they are (Ref2VA row scales; the base's own scales stay in the base file).

Measured on blocks 0/25/49 (2026-12-08): 43 % of codes equal, 43 % +-1, 13.6 % ESC; 78 % of ESC are +-2,
99.84 % of all codes have |d| <= 7. Package trunk ~6.2 GB vs 21 GB for a second file (theta-h3-lab E8/E10).

The fast2-nib4 CPU path (`apply_fast2_cpu`) maps each packed byte to four int8 deltas through a 256-entry table and
reads the escape streams only for bytes that hold an ESC symbol; numba-compiled over 1 M-weight blocks
(cpu_kernel.py), numpy fallback per chunk. fast2-esc2 has no CPU kernel: the engine decodes the trunk only on the GPU
(the torch path also runs on the CPU, for tests). `check_esc2` checks every count against the chunk indexes.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

import numpy as np
import torch

CHUNK = 1 << 25  # weights per independently decodable chunk (multiple of 8 so 2-bit and nibble packing align)


# ---------------------------------------------------------------------------------------------- encode (packer)
def _pack2(sym: torch.Tensor) -> torch.Tensor:
    pad = (-sym.numel()) % 4
    if pad:
        sym = torch.cat([sym, sym.new_ones(pad)])  # pad with symbol 1 (= delta 0)
    q = sym.view(-1, 4).to(torch.int32)
    return (q[:, 0] | (q[:, 1] << 2) | (q[:, 2] << 4) | (q[:, 3] << 6)).to(torch.uint8)


def _pack4(nib: torch.Tensor) -> torch.Tensor:
    if nib.numel() % 2:
        nib = torch.cat([nib, nib.new_zeros(1)])
    q = nib.view(-1, 2).to(torch.int32)
    return (q[:, 0] | (q[:, 1] << 4)).to(torch.uint8)


def _chunk_counts(mask: torch.Tensor, chunk: int) -> np.ndarray:
    """Running count of True at every chunk start, plus the total: int64 [n_chunks + 1]."""
    n = mask.numel()
    nc = (n + chunk - 1) // chunk
    counts = torch.zeros(nc, dtype=torch.int64, device=mask.device)
    full = n // chunk
    if full:
        counts[:full] = mask[:full * chunk].view(full, chunk).sum(1)
    if n % chunk:
        counts[full] = mask[full * chunk:].sum()
    return np.concatenate([[0], torch.cumsum(counts, 0).cpu().numpy()]).astype(np.int64)


def encode_int8(c_from: torch.Tensor, c_to: torch.Tensor, chunk: int = CHUNK) -> dict:
    """fast2-nib4 sections for c_to given c_from (int8 tensors of one shape, any device)."""
    assert chunk % 8 == 0
    d = (c_to.contiguous().view(torch.uint8) - c_from.contiguous().view(torch.uint8)).flatten()
    sd = d.view(torch.int8).to(torch.int16)
    sym = torch.full_like(d, 3)
    sym[sd == -1], sym[sd == 0], sym[sd == 1] = 0, 1, 2
    esc_mask = sym == 3
    esc = sd[esc_mask]
    small = esc.abs() <= 7
    nib = torch.where(small, esc & 15, torch.zeros_like(esc)).to(torch.uint8)
    l3 = esc[~small].to(torch.int8)
    l3_mask = esc_mask.clone()
    l3_mask[esc_mask] = ~small
    return {
        "n": d.numel(), "n_esc": int(esc.numel()), "n_l3": int(l3.numel()), "chunk": chunk,
        "packed": _pack2(sym).cpu().numpy(),
        "nibbles": _pack4(nib).cpu().numpy(),
        "l3": l3.view(torch.uint8).cpu().numpy(),
        "esc_index": _chunk_counts(esc_mask, chunk),
        "l3_index": _chunk_counts(l3_mask, chunk),
    }


ESC2_VALUES = (-2, 2, -3)  # level-2 symbols 0, 1, 2 of fast2-esc2; symbol 3 = ESC2 (the nibble level)
ESC2_SECTIONS = ("packed", "esc2", "nibbles", "raw")
ESC2_INDEXES = ("esc_index", "nib_index", "raw_index")


def encode_int8_esc2(c_from: torch.Tensor, c_to: torch.Tensor, chunk: int = CHUNK, values=ESC2_VALUES) -> dict:
    """fast2-esc2 sections for c_to given c_from (int8 tensors of one shape, any device)."""
    values = [int(v) for v in values]
    assert chunk % 8 == 0 and len(set(values)) == 3 and all(-128 <= v <= 127 and abs(v) >= 2 for v in values)
    d = (c_to.contiguous().view(torch.uint8) - c_from.contiguous().view(torch.uint8)).flatten()
    sd = d.view(torch.int8).to(torch.int16)
    sym = torch.full_like(d, 3)
    sym[sd == -1], sym[sd == 0], sym[sd == 1] = 0, 1, 2
    esc_mask = sym == 3
    esc = sd[esc_mask]
    s2 = torch.full_like(esc, 3)
    for i, v in enumerate(values):
        s2[esc == v] = i
    in_nib = s2 == 3
    rest = esc[in_nib]
    small = rest.abs() <= 7
    nib = torch.where(small, rest & 15, torch.zeros_like(rest)).to(torch.uint8)
    raw = rest[~small].to(torch.int8)
    nib_mask = esc_mask.clone()  # weight positions whose escape goes to the nibble level
    nib_mask[esc_mask] = in_nib
    raw_mask = torch.zeros_like(esc_mask)  # weight positions whose escape is a raw byte
    raw_mask[nib_mask] = ~small
    return {
        "n": d.numel(), "n_esc": int(esc.numel()), "n_nib": int(rest.numel()), "n_raw": int(raw.numel()),
        "chunk": chunk, "esc_values": values,
        "packed": _pack2(sym).cpu().numpy(),
        "esc2": _pack2(s2.to(torch.uint8)).cpu().numpy(),
        "nibbles": _pack4(nib).cpu().numpy(),
        "raw": raw.view(torch.uint8).cpu().numpy(),
        "esc_index": _chunk_counts(esc_mask, chunk),
        "nib_index": _chunk_counts(nib_mask, chunk),
        "raw_index": _chunk_counts(raw_mask, chunk),
    }


def encode_i16d8(a: torch.Tensor, b: torch.Tensor) -> dict:
    """i16d8 sections for b given a (16-bit float tensors of one shape)."""
    x = a.contiguous().view(torch.int16).flatten().to(torch.int32)
    y = b.contiguous().view(torch.int16).flatten().to(torch.int32)
    d = ((y - x + 32768) % 65536) - 32768  # signed 16-bit difference, wraps
    esc_mask = (d > 127) | (d < -127)
    d8 = torch.where(esc_mask, torch.full_like(d, -128), d).to(torch.int8)
    return {"n": d.numel(), "n_esc": int(esc_mask.sum()), "d8": d8.view(torch.uint8).cpu().numpy(),
            "esc16": d[esc_mask].to(torch.int16).cpu().numpy().view(np.uint8)}


def encode_xor(a: torch.Tensor, b: torch.Tensor) -> dict:
    ua = a.contiguous().view(torch.uint8).flatten()
    ub = b.contiguous().view(torch.uint8).flatten()
    return {"n": ua.numel(), "xor": (ua ^ ub).cpu().numpy()}


# ---------------------------------------------------------------------------------------------- decode (torch)
_SHIFT2 = {}
_SHIFT4 = {}


def _unpack2(packed: torch.Tensor) -> torch.Tensor:
    s = _SHIFT2.get(packed.device)
    if s is None:
        s = _SHIFT2[packed.device] = torch.tensor([0, 2, 4, 6], dtype=torch.uint8, device=packed.device)
    return ((packed.unsqueeze(-1) >> s) & 3).flatten()


def _unpack4(packed: torch.Tensor) -> torch.Tensor:
    s = _SHIFT4.get(packed.device)
    if s is None:
        s = _SHIFT4[packed.device] = torch.tensor([0, 4], dtype=torch.uint8, device=packed.device)
    return ((packed.unsqueeze(-1) >> s) & 15).flatten()


def fast2_chunk_delta(packed: torch.Tensor, nibbles: torch.Tensor, l3: torch.Tensor, esc_index, l3_index,
                      c: int, n: int, chunk: int) -> torch.Tensor:
    """uint8 delta of weights [c*chunk, min(n, (c+1)*chunk)) from the full sections of one tensor (any device).
    No boolean-mask indexing (that would sync the GPU per chunk): every escape finds its value by its rank,
    an inclusive cumulative sum over the escape mask, then one gather and one where."""
    a, b = c * chunk, min(n, (c + 1) * chunk)
    sym = _unpack2(packed[a // 4:(b + 3) // 4])[:b - a]
    d = sym - 1  # 0 -> 255 (= -1), 1 -> 0, 2 -> 1, 3 -> 2 (placeholder, replaced below)
    e0, e1 = int(esc_index[c]), int(esc_index[c + 1])
    if e1 > e0:
        nib = _unpack4(nibbles[e0 // 2:(e1 + 1) // 2])[e0 % 2:e0 % 2 + (e1 - e0)]
        v = (nib ^ 8) - 8  # 4-bit two's complement as a wrapping uint8: 15 -> 255 (= -1), 8 -> 248 (= -8)
        l0, l1 = int(l3_index[c]), int(l3_index[c + 1])
        if l1 > l0:
            is3 = nib == 0
            l3p = torch.cat([l3.new_zeros(1), l3[l0:l1]])  # slot 0 for "no level-3 escape yet"
            v = torch.where(is3, l3p.index_select(0, torch.cumsum(is3, 0, dtype=torch.int32)), v)
        esc = sym == 3
        vp = torch.cat([v.new_zeros(1), v])  # inclusive rank r -> escape r - 1, no shift pass needed
        d = torch.where(esc, vp.index_select(0, torch.cumsum(esc, 0, dtype=torch.int32)), d)
    return d


def apply_fast2(codes: torch.Tensor, sec: dict, sign: int = 1) -> None:
    """In place: codes (int8, any device) += sign * d, chunk by chunk. sec holds packed / nibbles / l3 as uint8
    tensors on the codes' device and esc_index / l3_index / n / chunk as plain numbers."""
    cu = codes.view(torch.uint8).view(-1)
    n, chunk = sec["n"], sec["chunk"]
    assert cu.numel() == n, (cu.numel(), n)
    for c in range((n + chunk - 1) // chunk):
        d = fast2_chunk_delta(sec["packed"], sec["nibbles"], sec["l3"], sec["esc_index"], sec["l3_index"], c, n, chunk)
        seg = cu[c * chunk:c * chunk + d.numel()]
        if sign > 0:
            seg.add_(d)
        else:
            seg.sub_(d)


_LUT2 = {}


def _esc2_lut(values, device) -> torch.Tensor:
    """uint8 [4]: the three level-2 escape values as wrapping bytes, slot 3 a placeholder (cached per device)."""
    key = (str(device), tuple(values))
    t = _LUT2.get(key)
    if t is None:
        t = _LUT2[key] = torch.tensor([v & 255 for v in values] + [0], dtype=torch.uint8, device=device)
    return t


def _ranked(mask: torch.Tensor, values: torch.Tensor, fallback: torch.Tensor) -> torch.Tensor:
    """fallback where mask is False; where it is True, values[r - 1] for the r-th True (inclusive rank)."""
    vp = torch.cat([values.new_zeros(1), values])
    return torch.where(mask, vp.index_select(0, torch.cumsum(mask, 0, dtype=torch.int32)), fallback)


def esc2_chunk_delta(sec: dict, c: int) -> torch.Tensor:
    """uint8 delta of weights [c*chunk, min(n, (c+1)*chunk)) of one fast2-esc2 tensor (any device). Same rank gather
    as fast2_chunk_delta, one level deeper, no host sync: ESC2 ranks pick nibbles, zero nibbles pick raw bytes."""
    n, chunk = sec["n"], sec["chunk"]
    a, b = c * chunk, min(n, (c + 1) * chunk)
    sym = _unpack2(sec["packed"][a // 4:(b + 3) // 4])[:b - a]
    d = sym - 1  # 0 -> 255 (= -1), 1 -> 0, 2 -> 1, 3 -> placeholder
    e0, e1 = int(sec["esc_index"][c]), int(sec["esc_index"][c + 1])
    if e1 > e0:
        s2 = _unpack2(sec["esc2"][e0 // 4:(e1 + 3) // 4])[e0 % 4:e0 % 4 + (e1 - e0)]
        v = _esc2_lut(sec["esc_values"], s2.device).index_select(0, s2.to(torch.int32))
        m0, m1 = int(sec["nib_index"][c]), int(sec["nib_index"][c + 1])
        if m1 > m0:
            nib = _unpack4(sec["nibbles"][m0 // 2:(m1 + 1) // 2])[m0 % 2:m0 % 2 + (m1 - m0)]
            w = (nib ^ 8) - 8  # 4-bit two's complement as a wrapping uint8
            r0, r1 = int(sec["raw_index"][c]), int(sec["raw_index"][c + 1])
            if r1 > r0:
                w = _ranked(nib == 0, sec["raw"][r0:r1], w)
            v = _ranked(s2 == 3, w, v)
        d = _ranked(sym == 3, v, d)
    return d


def _n(x) -> int:
    return int(x.numel()) if isinstance(x, torch.Tensor) else int(np.asarray(x).size)


def esc2_layout(sec: dict) -> None:
    """Cheap structural check of one fast2-esc2 tensor (no decode): index shapes, totals and section sizes agree.
    Raises ValueError. The runtime runs it when it maps a package."""
    n, chunk = int(sec["n"]), int(sec["chunk"])
    nc = (n + chunk - 1) // chunk
    totals = {"esc_index": sec["n_esc"], "nib_index": sec["n_nib"], "raw_index": sec["n_raw"]}
    for k, total in totals.items():
        x = np.asarray(sec[k], dtype=np.int64)
        if x.size != nc + 1 or x[0] != 0 or x[-1] != total or np.any(np.diff(x) < 0):
            raise ValueError(f"fast2-esc2: {k} does not fit {nc} chunks and {total} entries (damaged package?)")
    sizes = {"packed": (n + 3) // 4, "esc2": (sec["n_esc"] + 3) // 4, "nibbles": (sec["n_nib"] + 1) // 2,
             "raw": sec["n_raw"]}
    for k, want in sizes.items():
        if _n(sec[k]) != want:
            raise ValueError(f"fast2-esc2: section {k} has {_n(sec[k])} bytes, expected {want} (damaged package?)")
    if not (sec["n_raw"] <= sec["n_nib"] <= sec["n_esc"] <= n):
        raise ValueError("fast2-esc2: escape counts are not nested (damaged package?)")


def check_esc2(sec: dict) -> None:
    """Every chunk's ESC, ESC2 and level-4 counts against the stored chunk indexes (sections as tensors on any device;
    one host sync per tensor, so for the packer and tests, not the fault path). Raises ValueError before anything is
    written. A damaged index or a flipped symbol that changes a count is caught; a flipped value that keeps every
    count is not (only a compare with the target finds that, as pack.py's verify does)."""
    esc2_layout(sec)
    n, chunk = sec["n"], sec["chunk"]
    counts = []
    for c in range((n + chunk - 1) // chunk):
        a, b = c * chunk, min(n, (c + 1) * chunk)
        counts.append((_unpack2(sec["packed"][a // 4:(b + 3) // 4])[:b - a] == 3).sum())
    dev = sec["packed"].device
    esc_start = torch.cat([torch.zeros(1, dtype=torch.int64, device=dev), torch.cumsum(torch.stack(counts), 0)])
    s2 = _unpack2(sec["esc2"])[:sec["n_esc"]]
    nib_start = torch.cat([torch.zeros(1, dtype=torch.int64, device=dev), torch.cumsum(s2 == 3, 0)])
    nib = _unpack4(sec["nibbles"])[:sec["n_nib"]]
    raw_start = torch.cat([torch.zeros(1, dtype=torch.int64, device=dev), torch.cumsum(nib == 0, 0)])
    ei, mi = (torch.as_tensor(np.asarray(sec[k], dtype=np.int64), device=dev) for k in ("esc_index", "nib_index"))
    got = [esc_start, nib_start.index_select(0, ei), raw_start.index_select(0, mi)]
    for k, g in zip(ESC2_INDEXES, got):
        if not np.array_equal(g.cpu().numpy(), np.asarray(sec[k], dtype=np.int64)):
            raise ValueError(f"fast2-esc2: {k} does not match the symbols (damaged package?)")


def apply_fast2_esc2(codes: torch.Tensor, sec: dict, sign: int = 1, check: bool = False) -> None:
    """In place: codes (int8, any device) += sign * d, chunk by chunk. sec: packed / esc2 / nibbles / raw as uint8
    tensors on the codes' device; n, chunk, n_esc, n_nib, n_raw, esc_values and the three indexes as plain numbers.
    check=True runs check_esc2 first (one sync), so a damaged package raises before any code changes."""
    cu = codes.view(torch.uint8).view(-1)
    n, chunk = sec["n"], sec["chunk"]
    assert cu.numel() == n, (cu.numel(), n)
    if check:
        check_esc2(sec)
    for c in range((n + chunk - 1) // chunk):
        d = esc2_chunk_delta(sec, c)
        seg = cu[c * chunk:c * chunk + d.numel()]
        if sign > 0:
            seg.add_(d)
        else:
            seg.sub_(d)


def apply_i16d8(values: torch.Tensor, d8: torch.Tensor, esc16: torch.Tensor, sign: int = 1,
                esc_index=None, chunk: int = 1 << 24) -> None:
    """In place on a 16-bit float tensor: bit pattern += sign * d (mod 65536). With esc_index (running escape count
    at every chunk start, from `i16d8_index`) it works chunk by chunk, so the int32 working memory stays bounded."""
    bits = values.view(torch.int16).view(-1)
    n = bits.numel()
    e16 = esc16.view(torch.int16) if esc16.numel() else torch.empty(0, dtype=torch.int16, device=esc16.device)
    if esc_index is None:
        esc_index, chunk = [0, e16.numel()], max(n, 1)
    for c in range((n + chunk - 1) // chunk):
        a, b = c * chunk, min(n, (c + 1) * chunk)
        d = d8[a:b].view(torch.int8).to(torch.int32)
        e0, e1 = int(esc_index[c]), int(esc_index[c + 1])
        if e1 > e0:
            d[d == -128] = e16[e0:e1].to(torch.int32)
        seg = bits[a:b]
        seg.copy_((((seg.to(torch.int32) + sign * d + 32768) % 65536) - 32768).to(torch.int16))


def i16d8_index(d8: np.ndarray, chunk: int = 1 << 24) -> np.ndarray:
    """Running escape count of an i16d8 delta at every chunk start, plus the total: int64 [n_chunks + 1]."""
    counts = [np.count_nonzero(d8[a:a + chunk] == 0x80) for a in range(0, d8.size, chunk)]
    return np.concatenate([[0], np.cumsum(counts)]).astype(np.int64)


def apply_xor(values: torch.Tensor, x: torch.Tensor) -> None:
    u = values.view(torch.uint8).view(-1)
    u.bitwise_xor_(x)


# ---------------------------------------------------------------------------------------------- CPU table path
def _tables():
    deltas = np.zeros((256, 4), dtype=np.uint8)
    esc = np.zeros((256, 4), dtype=bool)
    for byte in range(256):
        for j in range(4):
            s = (byte >> (2 * j)) & 3
            deltas[byte, j] = (255, 0, 1, 0)[s]  # ESC -> 0, added from the escape list
            esc[byte, j] = s == 3
    return deltas, esc


LUT_DELTA, LUT_ESC = _tables()


def _cpu_chunk(cu: np.ndarray, sec: dict, c: int, sign: int) -> None:
    n, chunk = sec["n"], sec["chunk"]
    a, b = c * chunk, min(n, (c + 1) * chunk)
    pk = sec["packed"][a // 4:(b + 3) // 4]
    seg = cu[a:b]
    d = LUT_DELTA[pk].reshape(-1)[:b - a]
    e0, e1 = int(sec["esc_index"][c]), int(sec["esc_index"][c + 1])
    if e1 > e0:
        pos = np.flatnonzero(LUT_ESC[pk].reshape(-1)[:b - a])
        nb = sec["nibbles"][e0 // 2:(e1 + 1) // 2]
        nib = np.empty(nb.size * 2, dtype=np.uint8)
        nib[0::2], nib[1::2] = nb & 15, nb >> 4
        nib = nib[e0 % 2:e0 % 2 + (e1 - e0)]
        v = nib.astype(np.int16)
        v[v >= 8] -= 16
        l0, l1 = int(sec["l3_index"][c]), int(sec["l3_index"][c + 1])
        if l1 > l0:
            v[nib == 0] = sec["l3"][l0:l1].view(np.int8)
        d[pos] = (v & 255).astype(np.uint8)
    (np.add if sign > 0 else np.subtract)(seg, d, out=seg)


_KERNEL = None


def _numba_kernel():
    """The table path compiled with numba (cpu_kernel.py), or None when numba is missing (numpy path instead)."""
    global _KERNEL
    if _KERNEL is None:
        try:
            try:
                from .cpu_kernel import fast2_kernel
            except ImportError:
                from cpu_kernel import fast2_kernel  # loaded as a plain module (pack.py, tests)
            _KERNEL = fast2_kernel
        except ImportError:
            _KERNEL = False
    return _KERNEL or None


LUT_ANY_ESC = LUT_ESC.any(1)
LUT_ESC_COUNT = LUT_ESC.sum(1).astype(np.int64)


def apply_fast2_cpu(codes_u8: np.ndarray, sec: dict, sign: int = 1, threads: int = 16) -> None:
    """In place on a flat, writable uint8 view of int8 codes in RAM: += sign * d (uint8 wraps).
    sec holds numpy arrays (packed / nibbles / l3 as uint8, esc_index / l3_index as int64)."""
    assert codes_u8.dtype == np.uint8 and codes_u8.size == sec["n"]
    kernel = _numba_kernel()
    if kernel is not None:
        import numba
        numba.set_num_threads(max(1, min(threads, numba.config.NUMBA_NUM_THREADS)))
        kernel(codes_u8, np.asarray(sec["packed"]), np.asarray(sec["nibbles"]), np.asarray(sec["l3"]),
               np.asarray(sec["esc_index"], dtype=np.int64), np.asarray(sec["l3_index"], dtype=np.int64),
               int(sec["n"]), int(sec["chunk"]), int(sign), LUT_DELTA, LUT_ANY_ESC, LUT_ESC_COUNT)
        return
    apply_fast2_cpu_numpy(codes_u8, sec, sign, threads)


def apply_fast2_cpu_numpy(codes_u8: np.ndarray, sec: dict, sign: int = 1, threads: int = 16) -> None:
    """Fallback without numba: the same table per chunk with numpy, chunks in threads."""
    nc = (sec["n"] + sec["chunk"] - 1) // sec["chunk"]
    if threads <= 1 or nc == 1:
        for c in range(nc):
            _cpu_chunk(codes_u8, sec, c, sign)
        return
    with ThreadPoolExecutor(min(threads, nc)) as ex:
        list(ex.map(lambda c: _cpu_chunk(codes_u8, sec, c, sign), range(nc)))
