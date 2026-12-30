import type { CompositeBox } from "./seamless-composite";

type Pixels = Uint8ClampedArray;
const f32 = Math.fround;

/** The guided two-level case of laplacianPyramidBlend. Reduction and expansion each
 *  reach two source pixels. Start on even coordinates to keep the sampling grid fixed.
 *  The original pixels outside the final alpha are copied unchanged. */
export function blendGuidedRegion(
  original: Pixels, edited: Pixels, alpha: Pixels, width: number, height: number, bounds: CompositeBox | undefined,
): Pixels {
  if (!bounds) return original.slice();
  const support = 4;
  const left = Math.max(0, bounds.x - support) & ~1;
  const top = Math.max(0, bounds.y - support) & ~1;
  const w = Math.min(width, bounds.x + bounds.w + support) - left;
  const h = Math.min(height, bounds.y + bounds.h + support) - top;
  // Avoid packing three crops when the edit already covers most of the picture.
  if (w * h > width * height * 0.8) return blendTwoLevels(original, edited, alpha, width, height);

  function crop(data: Pixels, stride: number): Pixels {
    const area = new Uint8ClampedArray(w * h * stride);
    for (let y = 0; y < h; y++) {
      const start = ((top + y) * width + left) * stride;
      area.set(data.subarray(start, start + w * stride), y * w * stride);
    }
    return area;
  }

  const area = blendTwoLevels(crop(original, 4), crop(edited, 4), crop(alpha, 1), w, h);
  const output = original.slice();
  for (let y = 0; y < h; y++) {
    output.set(area.subarray(y * w * 4, (y + 1) * w * 4), ((top + y) * width + left) * 4);
  }
  return output;
}

// The smallest crop is five pixels wide and high, so each tap reflects at most once.
const reflect = (x: number, n: number) => x < 0 ? -x : x >= n ? 2 * n - 2 - x : x;
const filter = (a: number, b: number, c: number, d: number, e: number) => (a + 4 * b + 6 * c + 4 * d + e) / 16;

/** Read the packed colour channel or the normalized alpha directly. Reuse the same
 *  intermediate rows for all seven reductions (mask and two sets of RGB). */
function reduce(
  src: Pixels, channel: number | undefined, w: number, h: number, rows: Float32Array, low: Float32Array,
) {
  const cw = Math.ceil(w / 2);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < cw; x++) {
      const center = x * 2;
      const a = row + reflect(center - 2, w), b = row + reflect(center - 1, w), c = row + center;
      const d = row + reflect(center + 1, w), e = row + reflect(center + 2, w);
      rows[y * cw + x] = channel === undefined
        ? filter(f32(src[a] / 255), f32(src[b] / 255), f32(src[c] / 255), f32(src[d] / 255), f32(src[e] / 255))
        : filter(src[4 * a + channel], src[4 * b + channel], src[4 * c + channel], src[4 * d + channel], src[4 * e + channel]);
    }
  }
  for (let y = 0; y < h; y += 2) {
    const a = reflect(y - 2, h) * cw, b = reflect(y - 1, h) * cw, c = y * cw;
    const d = reflect(y + 1, h) * cw, e = reflect(y + 2, h) * cw;
    for (let x = 0; x < cw; x++) {
      low[(y / 2) * cw + x] = filter(rows[a + x], rows[b + x], rows[c + x], rows[d + x], rows[e + x]);
    }
  }
}

// Only alternate taps contribute in expand2x. After normalization the weights
// are [1,6,1]/8 on even samples and [1,1]/2 on odd samples, clamped at the edge.
const even = (a: number, b: number, c: number) => (c + 6 * b + a) / 8;
const odd = (b: number, c: number) => (c + b) / 2;

function expandRows(src: Float32Array, dst: Float32Array, w: number, cw: number, ch: number) {
  for (let y = 0; y < ch; y++) {
    const row = y * cw;
    for (let x = 0; x < w; x += 2) {
      const i = row + x / 2;
      const left = i === row ? i : i - 1;
      const right = i + 1 === row + cw ? i : i + 1;
      dst[y * w + x] = even(src[left], src[i], src[right]);
      if (x + 1 < w) dst[y * w + x + 1] = odd(src[i], src[right]);
    }
  }
}

function blendTwoLevels(original: Pixels, edited: Pixels, alpha: Pixels, w: number, h: number): Pixels {
  const cw = Math.ceil(w / 2), ch = Math.ceil(h / 2);
  const rows = new Float32Array(cw * h), mask = new Float32Array(cw * ch);
  const low = new Float32Array(cw * ch), next = new Float32Array(cw * ch), mixed = new Float32Array(cw * ch);
  const before = new Float32Array(w * ch), after = new Float32Array(w * ch), blend = new Float32Array(w * ch);
  const out = original.slice();
  reduce(alpha, undefined, w, h, rows, mask);
  for (let i = 0; i < alpha.length; i++) {
    const a = alpha[i] / 255;
    out[4 * i + 3] = Math.round(original[4 * i + 3] * (1 - a) + 255 * a);
  }
  for (let channel = 0; channel < 3; channel++) {
    reduce(original, channel, w, h, rows, low);
    reduce(edited, channel, w, h, rows, next);
    for (let i = 0; i < mixed.length; i++) mixed[i] = low[i] * (1 - mask[i]) + next[i] * mask[i];
    expandRows(low, before, w, cw, ch);
    expandRows(next, after, w, cw, ch);
    expandRows(mixed, blend, w, cw, ch);

    // Fuse vertical expansion, detail blending and reconstruction. Round at the
    // same boundaries as the general pyramid's Float32 buffers for byte parity.
    for (let y = 0; y < h; y++) {
      const row = y >> 1;
      const top = Math.max(0, row - 1) * w, mid = row * w, bottom = Math.min(ch - 1, row + 1) * w;
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (alpha[i] === 0) continue;
        const p = i * 4 + channel, a = f32(alpha[i] / 255);
        const u = f32(y & 1 ? odd(before[mid + x], before[bottom + x]) : even(before[top + x], before[mid + x], before[bottom + x]));
        const v = f32(y & 1 ? odd(after[mid + x], after[bottom + x]) : even(after[top + x], after[mid + x], after[bottom + x]));
        const z = f32(y & 1 ? odd(blend[mid + x], blend[bottom + x]) : even(blend[top + x], blend[mid + x], blend[bottom + x]));
        const detail = f32(f32(original[p] - u) * (1 - a) + f32(edited[p] - v) * a);
        out[p] = Math.round(f32(z + detail));
      }
    }
  }
  return out;
}
