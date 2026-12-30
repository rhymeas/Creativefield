/** Shared seamless compositing for local edits and material drops (Canvas, FotoField, Simple):
 *  - exact 2D Euclidean distance transform (Felzenszwalb-Huttenlocher),
 *  - core preservation + C1 smoothstep outward feathering (zero inward ghosting, zero Mach bands),
 *  - micro translation alignment on textured borders (never moves flat studio backdrops),
 *  - local ring tone + spatial gradient matching (gain=1 on flat backdrops so material contrast stays true). */

import { laplacianPyramidBlend } from "./laplacian-blend";
import {stretchAlpha} from "./edge-stretch";
import { blendGuidedRegion } from "./guided-blend";

export type CompositeBox = { x: number; y: number; w: number; h: number };
export type CropEdges = { left: boolean; top: boolean; right: boolean; bottom: boolean };

const INF = 1e12;

function edt1d(f: Float64Array, d: Float64Array, v: Int32Array, z: Float64Array, n: number): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    d[q] = dx * dx + f[v[k]];
  }
}

/** Exact 2D Euclidean distance transform: pixel distance to nearest non-zero `inside` pixel (0 inside; Infinity if empty). */
export function edt2d(inside: Uint8Array, width: number, height: number): Float32Array {
  const total = width * height;
  const out = new Float32Array(total);
  if (width <= 0 || height <= 0) return out;
  let any = false;
  for (let i = 0; i < total; i++) {
    if (inside[i] !== 0) { any = true; break; }
  }
  if (!any) {
    out.fill(Infinity);
    return out;
  }

  const sq = new Float64Array(total);
  for (let i = 0; i < total; i++) sq[i] = inside[i] !== 0 ? 0 : INF;

  const maxDim = Math.max(width, height);
  const f = new Float64Array(maxDim);
  const d = new Float64Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float64Array(maxDim + 1);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) f[x] = sq[row + x];
    edt1d(f, d, v, z, width);
    for (let x = 0; x < width; x++) sq[row + x] = d[x];
  }

  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) f[y] = sq[y * width + x];
    edt1d(f, d, v, z, height);
    for (let y = 0; y < height; y++) out[y * width + x] = Math.sqrt(d[y]);
  }

  return out;
}

/** Bounding box of set mask pixels, or undefined when empty. */
export function maskBounds(
  data: ArrayLike<number>,
  width: number,
  height: number,
  stride = 4,
  offset = 0,
  threshold = 127,
): CompositeBox | undefined {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (data[(row + x) * stride + offset] > threshold) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? undefined : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** A hard edge's anti-aliasing width in px (hardEdge): wide enough to hide stair steps, too narrow to glow. */
export const HARD_EDGE_FEATHER = 2;

export function seamlessEdgeParams(bounds: { w: number; h: number }, imageWidth: number, imageHeight: number) {
  const coreGrow = Math.max(2, Math.min(5, Math.round(0.0025 * Math.max(imageWidth, imageHeight))));
  const feather = Math.max(10, Math.min(32, Math.round(Math.min(bounds.w, bounds.h) * 0.06)));
  const ringWidth = Math.max(24, feather);
  return { coreGrow, feather, ringWidth };
}

/** Outward C1 smoothstep alpha: 255 inside core + coreGrow, fading outward over `feather` px. */
export function buildOutwardAlpha(
  dist: Float32Array,
  width: number,
  height: number,
  options: { coreGrow: number; feather: number; cropEdges?: CropEdges },
): Uint8ClampedArray {
  const { coreGrow, feather, cropEdges } = options;
  const out = new Uint8ClampedArray(width * height);
  const rampLen = Math.min(feather, 16);
  const margin = 2;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    let yScale = 1;
    if (cropEdges) {
      if (cropEdges.top) {
        if (y <= margin) yScale = 0;
        else if (y < margin + rampLen) {
          const u = (y - margin) / rampLen;
          yScale *= u * u * (3 - 2 * u);
        }
      }
      if (cropEdges.bottom) {
        const db = height - 1 - y;
        if (db <= margin) yScale = 0;
        else if (db < margin + rampLen) {
          const u = (db - margin) / rampLen;
          yScale *= u * u * (3 - 2 * u);
        }
      }
    }

    for (let x = 0; x < width; x++) {
      const d = dist[row + x];
      if (d >= coreGrow + feather) continue;
      let a: number;
      if (d <= coreGrow) {
        a = 1;
      } else {
        const t = 1 - (d - coreGrow) / feather;
        a = t * t * (3 - 2 * t);
      }
      if (cropEdges && yScale > 0) {
        let edgeScale = yScale;
        if (cropEdges.left) {
          if (x <= margin) edgeScale = 0;
          else if (x < margin + rampLen) {
            const u = (x - margin) / rampLen;
            edgeScale *= u * u * (3 - 2 * u);
          }
        }
        if (cropEdges.right) {
          const dr = width - 1 - x;
          if (dr <= margin) edgeScale = 0;
          else if (dr < margin + rampLen) {
            const u = (dr - margin) / rampLen;
            edgeScale *= u * u * (3 - 2 * u);
          }
        }
        a *= edgeScale;
      } else if (cropEdges) {
        a = 0;
      }
      out[row + x] = Math.round(a * 255);
    }
  }
  return out;
}

/** Generous edit mask sent to ComfyUI so SIFT-aligned generated pixels survive across core, feather, and ring. */
export function buildAllowMask(dist: Float32Array, width: number, height: number, allowRadius: number, tail = 8): Uint8ClampedArray {
  const total = width * height;
  const out = new Uint8ClampedArray(total);
  for (let i = 0; i < total; i++) {
    const d = dist[i];
    if (d <= allowRadius) {
      out[i] = 255;
    } else if (tail > 0 && d < allowRadius + tail) {
      const t = 1 - (d - allowRadius) / tail;
      out[i] = Math.round(t * t * (3 - 2 * t) * 255);
    }
  }
  return out;
}

function luma(rgba: Uint8ClampedArray, idx: number): number {
  return 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
}

/** Micro integer translation alignment over textured pixels in the unchanged ring. */
export function alignTranslation(
  generated: Uint8ClampedArray,
  original: Uint8ClampedArray,
  ringMask: Uint8Array,
  width: number,
  height: number,
  maxShift = 4,
): { dx: number; dy: number } {
  const margin = maxShift + 1;
  if (width <= margin * 2 || height <= margin * 2) return { dx: 0, dy: 0 };

  const candidates: number[] = [];
  for (let y = margin; y < height - margin; y++) {
    const row = y * width;
    for (let x = margin; x < width - margin; x++) {
      if (ringMask[row + x] !== 0) candidates.push(row + x);
    }
  }
  if (candidates.length < 100) return { dx: 0, dy: 0 };

  const step = Math.max(1, Math.floor(candidates.length / 12000));
  const sx: number[] = [];
  const sy: number[] = [];
  const ogx: number[] = [];
  const ogy: number[] = [];
  let gradSum = 0;

  for (let k = 0; k < candidates.length; k += step) {
    const idx = candidates[k];
    const x = idx % width;
    const y = (idx - x) / width;
    const gx = Math.abs(luma(original, (idx + 1) * 4) - luma(original, (idx - 1) * 4));
    const gy = Math.abs(luma(original, (idx + width) * 4) - luma(original, (idx - width) * 4));
    sx.push(x);
    sy.push(y);
    ogx.push(gx);
    ogy.push(gy);
    gradSum += gx + gy;
  }

  if (gradSum / sx.length < 4) return { dx: 0, dy: 0 };

  let bestDx = 0, bestDy = 0;
  let sadZero = 0;
  for (let i = 0; i < sx.length; i++) {
    const p = sy[i] * width + sx[i];
    const ggx = Math.abs(luma(generated, (p + 1) * 4) - luma(generated, (p - 1) * 4));
    const ggy = Math.abs(luma(generated, (p + width) * 4) - luma(generated, (p - width) * 4));
    sadZero += Math.abs(ogx[i] - ggx) + Math.abs(ogy[i] - ggy);
  }

  let bestSad = sadZero;
  for (let dy = -maxShift; dy <= maxShift; dy++) {
    for (let dx = -maxShift; dx <= maxShift; dx++) {
      if (dx === 0 && dy === 0) continue;
      let sad = 0;
      for (let i = 0; i < sx.length; i++) {
        const p = (sy[i] + dy) * width + (sx[i] + dx);
        const ggx = Math.abs(luma(generated, (p + 1) * 4) - luma(generated, (p - 1) * 4));
        const ggy = Math.abs(luma(generated, (p + width) * 4) - luma(generated, (p - width) * 4));
        sad += Math.abs(ogx[i] - ggx) + Math.abs(ogy[i] - ggy);
        if (sad >= bestSad) break;
      }
      if (sad < bestSad) {
        bestSad = sad;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  if (bestSad < sadZero * 0.85) return { dx: bestDx, dy: bestDy };
  return { dx: 0, dy: 0 };
}

export function shiftRgba(src: Uint8ClampedArray, width: number, height: number, dx: number, dy: number): Uint8ClampedArray {
  if (dx === 0 && dy === 0) return src;
  const out = new Uint8ClampedArray(src.length);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(height - 1, Math.max(0, y + dy));
    const dstRow = y * width;
    const srcRow = sy * width;
    for (let x = 0; x < width; x++) {
      const sx = Math.min(width - 1, Math.max(0, x + dx));
      const d = (dstRow + x) * 4;
      const s = (srcRow + sx) * 4;
      out[d] = src[s];
      out[d + 1] = src[s + 1];
      out[d + 2] = src[s + 2];
      out[d + 3] = src[s + 3];
    }
  }
  return out;
}

export type RingChannelTone = { gain: number; c0: number; cx: number; cy: number };
export type RingToneModel = [RingChannelTone, RingChannelTone, RingChannelTone];

function solve3x3(a: number[][], b: number[]): [number, number, number] | null {
  const m = [
    [a[0][0], a[0][1], a[0][2], b[0]],
    [a[1][0], a[1][1], a[1][2], b[1]],
    [a[2][0], a[2][1], a[2][2], b[2]],
  ];
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
    }
    if (Math.abs(m[pivot][col]) < 1e-8) return null;
    if (pivot !== col) {
      const tmp = m[col];
      m[col] = m[pivot];
      m[pivot] = tmp;
    }
    const div = m[col][col];
    for (let j = col; j < 4; j++) m[col][j] /= div;
    for (let row = 0; row < 3; row++) {
      if (row === col) continue;
      const factor = m[row][col];
      for (let j = col; j < 4; j++) m[row][j] -= factor * m[col][j];
    }
  }
  return [m[0][3], m[1][3], m[2][3]];
}

/** Per-channel gain (texture only, 1 on flat backdrops) + ridge-regularized spatial offset plane over the unchanged ring. */
/** A ring pixel counts as unchanged (a reference for the model's colour drift) within this many levels per channel. At 40,
 *  oak next to a gilded frame (196,140,82 vs 214,176,40) still counted and pulled the part toward lilac. */
export const TONE_INLIER = 24;

export function matchRingTone(
  generated: Uint8ClampedArray,
  original: Uint8ClampedArray,
  ringIndices: ArrayLike<number>,
  width: number,
  height: number,
): RingToneModel | null {
  const inliers: number[] = [];
  for (let k = 0; k < ringIndices.length; k++) {
    const idx = ringIndices[k];
    const p = idx * 4;
    const dr = Math.abs(original[p] - generated[p]);
    const dg = Math.abs(original[p + 1] - generated[p + 1]);
    const db = Math.abs(original[p + 2] - generated[p + 2]);
    if (Math.max(dr, dg, db) <= TONE_INLIER) inliers.push(idx);
  }

  // Too few unchanged pixels around the part: the model changed its surroundings on purpose (a gold drop gilded the
  // whole frame next to the seat), so there is no reference left. Matching against the changed ring "corrected" the new
  // material back toward the old one and tinted the part lilac (2026-12-11); no tone match is safer.
  if (inliers.length < 300 || inliers.length < 0.3 * ringIndices.length) return null;
  const sample: ArrayLike<number> = inliers;

  const n = sample.length;
  const halfW = width / 2;
  const halfH = height / 2;
  const halfSpan = Math.max(1, Math.max(width, height) / 2);
  const lambda = 0.08 * n;

  const model: RingChannelTone[] = [];
  for (let c = 0; c < 3; c++) {
    let sg = 0, so = 0, qg = 0, qo = 0;
    for (let k = 0; k < n; k++) {
      const p = sample[k] * 4 + c;
      const g = generated[p], o = original[p];
      sg += g;
      so += o;
      qg += g * g;
      qo += o * o;
    }
    const mg = sg / n, mo = so / n;
    const stdGen = Math.sqrt(Math.max(0, qg / n - mg * mg));
    const stdOrig = Math.sqrt(Math.max(0, qo / n - mo * mo));
    const gain = stdGen > 12 && stdOrig > 12 ? Math.min(1.25, Math.max(0.8, stdOrig / stdGen)) : 1;

    let sumNx = 0, sumNy = 0, sumNx2 = 0, sumNy2 = 0, sumNxNy = 0;
    let sumE = 0, sumENx = 0, sumENy = 0;
    for (let k = 0; k < n; k++) {
      const idx = sample[k];
      const x = idx % width;
      const y = (idx - x) / width;
      const nx = (x - halfW) / halfSpan;
      const ny = (y - halfH) / halfSpan;
      const p = idx * 4 + c;
      const e = original[p] - gain * generated[p];
      sumNx += nx;
      sumNy += ny;
      sumNx2 += nx * nx;
      sumNy2 += ny * ny;
      sumNxNy += nx * ny;
      sumE += e;
      sumENx += e * nx;
      sumENy += e * ny;
    }

    const solved = solve3x3(
      [
        [n, sumNx, sumNy],
        [sumNx, sumNx2 + lambda, sumNxNy],
        [sumNy, sumNxNy, sumNy2 + lambda],
      ],
      [sumE, sumENx, sumENy],
    );

    if (solved) {
      model.push({ gain, c0: solved[0], cx: solved[1], cy: solved[2] });
    } else {
      model.push({ gain, c0: sumE / n, cx: 0, cy: 0 });
    }
  }

  return model as RingToneModel;
}

export function applyRingTone(pixels: Uint8ClampedArray, width: number, height: number, model: RingToneModel): void {
  const halfW = width / 2;
  const halfH = height / 2;
  const halfSpan = Math.max(1, Math.max(width, height) / 2);

  for (let y = 0; y < height; y++) {
    const ny = (y - halfH) / halfSpan;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const nx = (x - halfW) / halfSpan;
      const p = (row + x) * 4;
      for (let c = 0; c < 3; c++) {
        const ch = model[c];
        const slope = Math.max(-18, Math.min(18, ch.cx * nx + ch.cy * ny));
        const offset = Math.max(-35, Math.min(35, ch.c0 + slope));
        pixels[p + c] = ch.gain * pixels[p + c] + offset;
      }
    }
  }
}

/** Thresholds of the guided blend: a pixel the model changed by less than CHANGE_LO (of 255, in its strongest channel,
 *  after alignment and tone match) is drift and stays original; from CHANGE_HI on it is the model's real change. */
export const CHANGE_LO = 14;
export const CHANGE_HI = 36;

/** The mask as a guide (material drop): beyond the part's own alpha, keep what the model really changed near the part,
 *  such as fibres over the outline, a thicker rim or the contact with what it touches, up to `reach` px from the part
 *  (the area the edit was allowed to change), fading over its last 40 %. Unchanged pixels stay the original's, so the
 *  result is not cut along the part's outline and the backdrop does not drift. */
export function guidedAlpha(
  alpha: Uint8ClampedArray,
  corrected: Uint8ClampedArray,
  original: Uint8ClampedArray,
  dist: Float32Array,
  width: number,
  height: number,
  reach: number,
  cropEdges?: CropEdges,
): Uint8ClampedArray {
  const total = width * height;
  const diff = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    if (dist[i] > reach) continue;
    const p = i * 4;
    diff[i] = Math.max(Math.abs(corrected[p] - original[p]), Math.abs(corrected[p + 1] - original[p + 1]), Math.abs(corrected[p + 2] - original[p + 2]));
  }
  /* A 3×3 mean keeps lone noisy pixels from switching on and lets a fibre's soft flank follow its core. */
  const soft = new Float32Array(total);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          sum += diff[yy * width + xx];
          n++;
        }
      }
      soft[y * width + x] = Math.max(diff[y * width + x] * 0.5, sum / n);
    }
  }
  const edges = cropEdges ? buildOutwardAlpha(dist, width, height, { coreGrow: Number.MAX_VALUE, feather: 1, cropEdges }) : null;
  const out = new Uint8ClampedArray(alpha);
  const full = reach * 0.6;
  for (let i = 0; i < total; i++) {
    const d = dist[i];
    if (d > reach || alpha[i] === 255) continue;
    const u = Math.min(1, Math.max(0, (soft[i] - CHANGE_LO) / (CHANGE_HI - CHANGE_LO)));
    if (u <= 0) continue;
    const t = d <= full ? 1 : 1 - (d - full) / (reach - full);
    let a = u * u * (3 - 2 * u) * t * t * (3 - 2 * t);
    if (edges) a *= edges[i] / 255;
    const v = Math.round(a * 255);
    if (v > out[i]) out[i] = v;
  }
  return out;
}

export function seamlessCompositePixels(o: {
  generated: Uint8ClampedArray;
  original: Uint8ClampedArray;
  mask: Uint8Array;
  width: number;
  height: number;
  fullWidth?: number;
  fullHeight?: number;
  cropEdges?: CropEdges;
  mode: "blend" | "layer";
  /** The mask is a guide: also keep what the model really changed near it (guidedAlpha). */
  guide?: boolean;
  /** Laplacian pyramid levels for blend mode (0 disables multi-band pyramid and uses linear alpha blend). */
  pyramidLevels?: number;
  /** The mask's outline is a real edge (a material ends at its part): keep coreGrow, fade over HARD_EDGE_FEATHER px
   *  and blend linearly, so nothing of the new material glows into the neighbour (user 2026-12-11: denim haze on the
   *  shoe tongue and the chair's backrest, up to 32 px outward feather plus the pyramid's low bands). */
  hardEdge?: boolean;
  /** The outward fade in px from the outline, blended linearly: a short soft edge that neither cuts stair steps nor glows. */
  feather?: number;
  /** A masked edit drew its own edge: judged along the outline where to keep it and where to cut (edge-stretch.ts). */
  perStretch?: boolean;
}): { rgba: Uint8ClampedArray; alpha: Uint8ClampedArray; bounds?: CompositeBox } {
  const { generated, original, mask, width, height, mode } = o;
  const total = width * height;
  const bounds = maskBounds(mask, width, height, 1, 0, 0);
  if (!bounds) {
    const rgba = mode === "blend" ? new Uint8ClampedArray(original) : new Uint8ClampedArray(total * 4);
    return { rgba, alpha: new Uint8ClampedArray(total) };
  }

  const fullW = o.fullWidth ?? width;
  const fullH = o.fullHeight ?? height;
  const params = seamlessEdgeParams(bounds, fullW, fullH);
  if (o.hardEdge) params.feather = HARD_EDGE_FEATHER;
  /* The short soft edge starts at the outline: grown first, it carried the new material's colour onto the neighbour. */
  if (o.feather !== undefined) Object.assign(params, { coreGrow: 1, feather: o.feather });
  const dist = edt2d(mask, width, height);
  let alpha = buildOutwardAlpha(dist, width, height, {
    coreGrow: params.coreGrow,
    feather: params.feather,
    cropEdges: o.cropEdges,
  });

  const ringLimit = params.coreGrow + params.feather + params.ringWidth;
  const ringMask = new Uint8Array(total);
  const ringIndices: number[] = [];
  for (let i = 0; i < total; i++) {
    if (alpha[i] === 0 && original[i * 4 + 3] > 250 && dist[i] <= ringLimit) {
      ringMask[i] = 1;
      ringIndices.push(i);
    }
  }
  if (ringIndices.length < 400) {
    ringIndices.length = 0;
    ringMask.fill(0);
    for (let i = 0; i < total; i++) {
      if (alpha[i] === 0 && original[i * 4 + 3] > 250) {
        ringMask[i] = 1;
        ringIndices.push(i);
      }
    }
  }

  const shift = alignTranslation(generated, original, ringMask, width, height);
  const aligned = shiftRgba(generated, width, height, shift.dx, shift.dy);
  const corrected = new Uint8ClampedArray(aligned);
  const tone = matchRingTone(corrected, original, ringIndices, width, height);
  if (tone) applyRingTone(corrected, width, height, tone);
  /* The kept change fades out around the part before it could meet a cut side of the crop, which showed as a straight
     end of whatever the model drew that far. */
  const room = Math.min(o.cropEdges?.left ? bounds.x : Infinity, o.cropEdges?.top ? bounds.y : Infinity,
    o.cropEdges?.right ? width - bounds.x - bounds.w : Infinity, o.cropEdges?.bottom ? height - bounds.y - bounds.h : Infinity);
  const reach = Math.max(params.coreGrow, Math.min(ringLimit, room - Math.min(params.feather, 16) - 2));
  if (o.guide) alpha = guidedAlpha(alpha, corrected, original, dist, width, height, reach, o.cropEdges);
  if (o.perStretch) alpha = stretchAlpha({ alpha, generated: corrected, original, mask, dist, width, height });

  if (mode === "blend") {
    let hasTransparency = false;
    for (let i = 0; i < total; i++) {
      if (original[i * 4 + 3] < 255) { hasTransparency = true; break; }
    }
    if (hasTransparency) {
      // Never bleed opaque halo pixels into a transparent cutout background: clip blend alpha by the source silhouette.
      const clipped = new Uint8ClampedArray(alpha.length);
      for (let i = 0; i < total; i++) clipped[i] = Math.round((alpha[i] * original[i * 4 + 3]) / 255);
      alpha = clipped;
    }
    const usePyramid = !o.hardEdge && o.feather === undefined && !o.perStretch && width >= 32 && height >= 32 && total <= 1_500_000;
    const levels = o.pyramidLevels ?? (usePyramid ? (o.guide ? 2 : 4) : 0);
    if (levels >= 2) {
      // Measure the final alpha. Fibres may extend beyond the original part, and transparency can cut it back.
      const blended = levels === 2 && usePyramid && o.guide
        ? blendGuidedRegion(original, corrected, alpha, width, height, maskBounds(alpha, width, height, 1, 0, 0))
        : laplacianPyramidBlend(original, corrected, alpha, width, height, levels);
      if (hasTransparency) {
        for (let i = 0; i < total; i++) blended[i * 4 + 3] = original[i * 4 + 3];
      }
      return { rgba: blended, alpha, bounds };
    }
    const rgba = new Uint8ClampedArray(total * 4);
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      const a = alpha[i] / 255;
      if (a <= 0) {
        rgba[p] = original[p];
        rgba[p + 1] = original[p + 1];
        rgba[p + 2] = original[p + 2];
        rgba[p + 3] = original[p + 3];
      } else if (a >= 1) {
        rgba[p] = corrected[p];
        rgba[p + 1] = corrected[p + 1];
        rgba[p + 2] = corrected[p + 2];
        rgba[p + 3] = hasTransparency ? original[p + 3] : 255;
      } else {
        const inv = 1 - a;
        rgba[p] = Math.round(original[p] * inv + corrected[p] * a);
        rgba[p + 1] = Math.round(original[p + 1] * inv + corrected[p + 1] * a);
        rgba[p + 2] = Math.round(original[p + 2] * inv + corrected[p + 2] * a);
        rgba[p + 3] = hasTransparency ? original[p + 3] : Math.round(original[p + 3] * inv + 255 * a);
      }
    }
    return { rgba, alpha, bounds };
  }
  const rgba = new Uint8ClampedArray(total * 4);

  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const a = alpha[i];
      if (a === 0) continue;
      const p = i * 4;
      rgba[p] = corrected[p];
      rgba[p + 1] = corrected[p + 1];
      rgba[p + 2] = corrected[p + 2];
      rgba[p + 3] = a;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }

  const outBounds = x1 < 0 ? undefined : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  return { rgba, alpha, bounds: outBounds };
}
