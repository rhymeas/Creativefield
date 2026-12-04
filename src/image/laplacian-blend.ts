/** Multi-band 4-level Burt-Adelson Laplacian pyramid blending in O(w * h).
 *  Blends low-frequency illumination smoothly over a wide band while keeping high-frequency surface grain razor sharp. */

const KERNEL = [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16] as const;

const mirrorIndex = (i: number, max: number): number => {
  if (max <= 1) return 0;
  let idx = i;
  while (idx < 0 || idx >= max) {
    if (idx < 0) idx = -idx;
    if (idx >= max) idx = 2 * max - 2 - idx;
  }
  return idx;
};

/** Downsample a single channel by 2x using a separable 5-tap [1,4,6,4,1]/16 Burt-Adelson kernel. */
export function reduce2x(src: Float32Array, width: number, height: number): { data: Float32Array; width: number; height: number } {
  const dstW = Math.max(1, Math.ceil(width / 2));
  const dstH = Math.max(1, Math.ceil(height / 2));
  const tmp = new Float32Array(dstW * height);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    const dstRow = y * dstW;
    for (let x = 0; x < dstW; x++) {
      const cx = x * 2;
      let sum = 0;
      for (let k = -2; k <= 2; k++) {
        sum += src[row + mirrorIndex(cx + k, width)] * KERNEL[k + 2];
      }
      tmp[dstRow + x] = sum;
    }
  }

  const out = new Float32Array(dstW * dstH);
  for (let y = 0; y < dstH; y++) {
    const cy = y * 2;
    const dstRow = y * dstW;
    for (let x = 0; x < dstW; x++) {
      let sum = 0;
      for (let k = -2; k <= 2; k++) {
        sum += tmp[mirrorIndex(cy + k, height) * dstW + x] * KERNEL[k + 2];
      }
      out[dstRow + x] = sum;
    }
  }

  return { data: out, width: dstW, height: dstH };
}

/** Upsample a single channel to (dstW, dstH) with exact DC-normalized Burt-Adelson 5-tap weights. */
export function expand2x(
  src: Float32Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Float32Array {
  const horiz = new Float32Array(dstW * srcH);
  for (let y = 0; y < srcH; y++) {
    const srcRow = y * srcW;
    const dstRow = y * dstW;
    for (let x = 0; x < dstW; x++) {
      let sum = 0;
      let wSum = 0;
      for (let k = -2; k <= 2; k++) {
        const sx2 = x - k;
        if ((sx2 & 1) !== 0) continue;
        const sx = Math.max(0, Math.min(srcW - 1, sx2 >> 1));
        const w = KERNEL[k + 2];
        sum += src[srcRow + sx] * w;
        wSum += w;
      }
      horiz[dstRow + x] = wSum > 0 ? sum / wSum : 0;
    }
  }

  const out = new Float32Array(dstW * dstH);
  for (let y = 0; y < dstH; y++) {
    const dstRow = y * dstW;
    for (let x = 0; x < dstW; x++) {
      let sum = 0;
      let wSum = 0;
      for (let k = -2; k <= 2; k++) {
        const sy2 = y - k;
        if ((sy2 & 1) !== 0) continue;
        const sy = Math.max(0, Math.min(srcH - 1, sy2 >> 1));
        const w = KERNEL[k + 2];
        sum += horiz[sy * dstW + x] * w;
        wSum += w;
      }
      out[dstRow + x] = wSum > 0 ? sum / wSum : 0;
    }
  }

  return out;
}

type PyramidLevel = { data: Float32Array; width: number; height: number };

function buildGaussianPyramid(base: Float32Array, width: number, height: number, levels: number): PyramidLevel[] {
  const pyr: PyramidLevel[] = [{ data: base, width, height }];
  for (let l = 1; l < levels; l++) {
    const prev = pyr[l - 1];
    pyr.push(reduce2x(prev.data, prev.width, prev.height));
  }
  return pyr;
}

function buildLaplacianPyramid(base: Float32Array, width: number, height: number, levels: number): PyramidLevel[] {
  const gauss = buildGaussianPyramid(base, width, height, levels);
  const lap: PyramidLevel[] = new Array(levels);
  for (let l = 0; l < levels - 1; l++) {
    const cur = gauss[l];
    const next = gauss[l + 1];
    const up = expand2x(next.data, next.width, next.height, cur.width, cur.height);
    const diff = new Float32Array(cur.data.length);
    for (let i = 0; i < diff.length; i++) diff[i] = cur.data[i] - up[i];
    lap[l] = { data: diff, width: cur.width, height: cur.height };
  }
  lap[levels - 1] = gauss[levels - 1];
  return lap;
}

/** Blend `original` and `generated` RGB with normalized mask `alpha` (0..255) via a `levels`-level Laplacian pyramid.
 *  Preserves exact `original` pixels wherever `alpha[i] === 0`. */
export function laplacianPyramidBlend(
  original: Uint8ClampedArray,
  generated: Uint8ClampedArray,
  alpha: Uint8ClampedArray,
  width: number,
  height: number,
  levels = 4,
): Uint8ClampedArray {
  const total = width * height;
  const out = new Uint8ClampedArray(original.length);
  if (total <= 0) return out;

  const effectiveLevels = Math.min(
    Math.max(1, levels),
    Math.max(1, Math.floor(Math.log2(Math.max(2, Math.min(width, height)))) - 1),
  );

  if (effectiveLevels < 2 || width < 16 || height < 16) {
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      const a = alpha[i] / 255;
      if (a <= 0) {
        out[p] = original[p];
        out[p + 1] = original[p + 1];
        out[p + 2] = original[p + 2];
        out[p + 3] = original[p + 3];
      } else if (a >= 1) {
        out[p] = generated[p];
        out[p + 1] = generated[p + 1];
        out[p + 2] = generated[p + 2];
        out[p + 3] = 255;
      } else {
        const inv = 1 - a;
        out[p] = Math.round(original[p] * inv + generated[p] * a);
        out[p + 1] = Math.round(original[p + 1] * inv + generated[p + 1] * a);
        out[p + 2] = Math.round(original[p + 2] * inv + generated[p + 2] * a);
        out[p + 3] = Math.round(original[p + 3] * inv + 255 * a);
      }
    }
    return out;
  }

  const maskFloat = new Float32Array(total);
  for (let i = 0; i < total; i++) maskFloat[i] = alpha[i] / 255;
  const maskPyr = buildGaussianPyramid(maskFloat, width, height, effectiveLevels);

  const origCh = new Float32Array(total);
  const genCh = new Float32Array(total);

  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < total; i++) {
      const p = i * 4 + c;
      origCh[i] = original[p];
      genCh[i] = generated[p];
    }
    const lapOrig = buildLaplacianPyramid(origCh, width, height, effectiveLevels);
    const lapGen = buildLaplacianPyramid(genCh, width, height, effectiveLevels);

    const blended: PyramidLevel[] = new Array(effectiveLevels);
    for (let l = 0; l < effectiveLevels; l++) {
      const lo = lapOrig[l].data;
      const lg = lapGen[l].data;
      const m = maskPyr[l].data;
      const dst = new Float32Array(lo.length);
      for (let i = 0; i < dst.length; i++) {
        const a = Math.max(0, Math.min(1, m[i]));
        dst[i] = lo[i] * (1 - a) + lg[i] * a;
      }
      blended[l] = { data: dst, width: lapOrig[l].width, height: lapOrig[l].height };
    }

    let cur = blended[effectiveLevels - 1].data;
    let curW = blended[effectiveLevels - 1].width;
    let curH = blended[effectiveLevels - 1].height;
    for (let l = effectiveLevels - 2; l >= 0; l--) {
      const up = expand2x(cur, curW, curH, blended[l].width, blended[l].height);
      const band = blended[l].data;
      for (let i = 0; i < up.length; i++) up[i] += band[i];
      cur = up;
      curW = blended[l].width;
      curH = blended[l].height;
    }

    for (let i = 0; i < total; i++) {
      const p = i * 4 + c;
      out[p] = alpha[i] === 0 ? original[p] : Math.max(0, Math.min(255, Math.round(cur[i])));
    }
  }

  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const a = alpha[i] / 255;
    out[p + 3] = a <= 0 ? original[p + 3] : a >= 1 ? 255 : Math.round(original[p + 3] * (1 - a) + 255 * a);
  }

  return out;
}
