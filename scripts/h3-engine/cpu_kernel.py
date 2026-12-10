"""numba kernels for the fast2-nib4 CPU table path (see codec.apply_fast2_cpu). Imported only when the CPU path runs.

A trunk tensor has only 2-3 package chunks, too few for 16 threads, so the work is cut into BLOCK-weight blocks and
each block's start in the escape streams is computed first, in parallel:
  1. ESC symbols per block, from a 256-entry table of ESC counts per packed byte; prefix sum -> nibble offsets.
  2. level-3 escapes (zero nibbles) per block's nibble range; prefix sum -> level-3 offsets.
  3. decode + apply per block: a packed byte without ESC adds its four deltas from the 256-entry delta table, a
     byte with ESC reads the nibble / level-3 streams. uint8 arithmetic wraps, so sign = -1 undoes sign = +1.
The package's per-chunk running counts must equal the computed offsets at every chunk start (checked: a damaged or
mismatched package raises instead of writing wrong codes).
"""
import numba
import numpy as np

BLOCK = 1 << 20  # weights per parallel block; a multiple of 8, and the package chunk (2^25) is a multiple of it


@numba.njit(parallel=True, nogil=True, cache=True)
def _esc_counts(packed, n, block, lut_cnt):
    nb = (n + block - 1) // block
    out = np.zeros(nb + 1, dtype=np.int64)
    for s in numba.prange(nb):
        a = s * block
        b = min(n, a + block)
        cnt = 0
        for j in range(a // 4, (b + 3) // 4):
            cnt += lut_cnt[packed[j]]
        out[s + 1] = cnt
    return out


@numba.njit(parallel=True, nogil=True, cache=True)
def _l3_counts(nibbles, esc_start):
    nb = esc_start.size - 1
    out = np.zeros(nb + 1, dtype=np.int64)
    for s in numba.prange(nb):
        cnt = 0
        for e in range(esc_start[s], esc_start[s + 1]):
            if (nibbles[e >> 1] >> ((e & 1) * 4)) & 15 == 0:
                cnt += 1
        out[s + 1] = cnt
    return out


@numba.njit(parallel=True, nogil=True, cache=True)
def _apply(codes, packed, nibbles, l3, esc_start, l3_start, n, block, sign, lut, lut_any):
    nb = esc_start.size - 1
    for s in numba.prange(nb):
        a = s * block
        b = min(n, a + block)
        e = esc_start[s]
        l = l3_start[s]
        for j in range(a // 4, (b + 3) // 4):
            byte = np.int64(packed[j])
            i0 = j * 4
            if not lut_any[byte] and i0 + 4 <= b:
                for k in range(4):
                    codes[i0 + k] = (np.int64(codes[i0 + k]) + sign * np.int64(lut[byte, k])) & 255
                continue
            for k in range(4):
                i = i0 + k
                if i >= b:
                    break
                if (byte >> (2 * k)) & 3 == 3:
                    nbl = (np.int64(nibbles[e >> 1]) >> ((e & 1) * 4)) & 15
                    e += 1
                    if nbl == 0:
                        dv = np.int64(l3[l])
                        l += 1
                    else:
                        dv = ((nbl ^ 8) - 8) & 255
                else:
                    dv = np.int64(lut[byte, k])
                codes[i] = (np.int64(codes[i]) + sign * dv) & 255


def fast2_kernel(codes, packed, nibbles, l3, esc_index, l3_index, n, chunk, sign, lut, lut_any, lut_cnt):
    block = BLOCK if chunk % BLOCK == 0 else chunk
    esc_start = np.cumsum(_esc_counts(packed, n, block, lut_cnt))
    l3_start = np.cumsum(_l3_counts(nibbles, esc_start))
    step = chunk // block
    if not (np.array_equal(esc_start[::step], esc_index[:len(esc_start[::step])])
            and np.array_equal(l3_start[::step], l3_index[:len(l3_start[::step])])
            and esc_start[-1] == esc_index[-1] and l3_start[-1] == l3_index[-1]):
        raise ValueError("fast2 package: escape counts do not match the stored chunk index (damaged package?)")
    _apply(codes, packed, nibbles, l3, esc_start, l3_start, n, block, sign, lut, lut_any)
