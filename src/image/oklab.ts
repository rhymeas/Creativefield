/** Perceptual OKLab colour space conversions, palette extraction, and specular-preserving CMF recolouring.
 *  Implements Björn Ottosson's OKLab transform with binary-search chroma gamut clipping into sRGB [0, 1]^3. */

export type Oklab = readonly [number, number, number];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

export const srgbToLinear = (u: number): number =>
  u <= 0.04045 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4);

export const linearToSrgb = (u: number): number =>
  u <= 0.0031308 ? 12.92 * u : 1.055 * Math.pow(clamp01(u), 1 / 2.4) - 0.055;

/* Whole pictures go through these two curves pixel by pixel: whole byte values and the 8-bit output come from tables. */
const LINEAR_OF_BYTE = Float64Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255));
const linearOf = (v: number): number => (Number.isInteger(v) && v >= 0 && v <= 255 ? LINEAR_OF_BYTE[v] : srgbToLinear(clamp01(v / 255)));
/** Linear light above which the output byte is at least i. */
const BYTE_STARTS = Float64Array.from({ length: 256 }, (_, i) => (i === 0 ? 0 : srgbToLinear((i - 0.5) / 255)));
const BYTE_GUESS = Uint8Array.from({ length: 4097 }, (_, i) => Math.round(clamp01(linearToSrgb(i / 4096)) * 255));
const byteOf = (linear: number): number => {
  const u = clamp01(linear);
  let byte = BYTE_GUESS[Math.floor(u * 4096)];
  while (byte < 255 && u >= BYTE_STARTS[byte + 1]) byte++;
  while (byte > 0 && u < BYTE_STARTS[byte]) byte--;
  return byte;
};

/** Convert 8-bit sRGB (0..255) to OKLab (L in [0, 1], a/b roughly [-0.4, 0.4]). */
export function srgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const lr = linearOf(r);
  const lg = linearOf(g);
  const lb = linearOf(b);

  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;

  const l_ = Math.cbrt(Math.max(0, l));
  const m_ = Math.cbrt(Math.max(0, m));
  const s_ = Math.cbrt(Math.max(0, s));

  return [
    0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
  ];
}

function oklabToLinearRgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}

const inGamut = (r: number, g: number, b: number) =>
  r >= -1e-4 && r <= 1.0001 && g >= -1e-4 && g <= 1.0001 && b >= -1e-4 && b <= 1.0001;

/** Convert OKLab back to 8-bit sRGB, reducing chroma along constant hue/lightness if outside sRGB gamut. */
export function oklabToSrgb(L: number, a: number, b: number): [number, number, number] {
  const clampedL = clamp01(L);
  if (clampedL <= 0) return [0, 0, 0];
  if (clampedL >= 1) return [255, 255, 255];

  let [lr, lg, lb] = oklabToLinearRgb(clampedL, a, b);
  if (!inGamut(lr, lg, lb)) {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) * 0.5;
      const [tr, tg, tb] = oklabToLinearRgb(clampedL, a * mid, b * mid);
      if (inGamut(tr, tg, tb)) lo = mid;
      else hi = mid;
    }
    [lr, lg, lb] = oklabToLinearRgb(clampedL, a * lo, b * lo);
  }
  return [byteOf(lr), byteOf(lg), byteOf(lb)];
}

export function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  const full = clean.length === 3
    ? clean.split("").map((c) => c + c).join("")
    : clean.padEnd(6, "0").slice(0, 6);
  const n = Number.parseInt(full, 16);
  if (!Number.isFinite(n)) return [128, 128, 128];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function hexToOklab(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex);
  return srgbToOklab(r, g, b);
}

export function oklabToHex(L: number, a: number, b: number): string {
  const [r, g, b_] = oklabToSrgb(L, a, b);
  return rgbToHex(r, g, b_);
}

export const oklabDistanceSq = (p: Oklab, q: Oklab): number => {
  const dL = p[0] - q[0];
  const da = p[1] - q[1];
  const db = p[2] - q[2];
  return dL * dL + da * da + db * db;
};

type Bucket = {
  weight: number;
  rSum: number;
  gSum: number;
  bSum: number;
  L: number;
  a: number;
  b: number;
};

/** Extract up to `count` perceptually distinct palette hex strings from RGBA pixels using OKLab weighted k-means++. */
export function extractPaletteOklab(rgba: ArrayLike<number>, count = 6): string[] {
  const totalPixels = Math.floor(rgba.length / 4);
  if (totalPixels <= 0 || count <= 0) return [];

  const stride = Math.max(1, Math.floor(totalPixels / 9216));
  const exactMap = new Map<number, { weight: number; r: number; g: number; b: number }>();
  let useExact = true;

  for (let p = 0; p < totalPixels; p += stride) {
    const i = p * 4;
    if (rgba[i + 3] < 128) continue;
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    const exactKey = (r << 16) | (g << 8) | b;
    const prev = exactMap.get(exactKey);
    if (prev) prev.weight++;
    else {
      exactMap.set(exactKey, { weight: 1, r, g, b });
      if (exactMap.size > 64) {
        useExact = false;
        break;
      }
    }
  }

  let buckets: Bucket[] = [];
  if (useExact) {
    if (!exactMap.size) return [];
    buckets = [...exactMap.values()]
      .sort((a, b) => b.weight - a.weight || ((b.r << 16) | (b.g << 8) | b.b) - ((a.r << 16) | (a.g << 8) | a.b))
      .map((entry) => {
        const [L, a, b] = srgbToOklab(entry.r, entry.g, entry.b);
        return {
          weight: entry.weight,
          rSum: entry.r * entry.weight,
          gSum: entry.g * entry.weight,
          bSum: entry.b * entry.weight,
          L,
          a,
          b,
        };
      });
  } else {
    const quantMap = new Map<number, { weight: number; rSum: number; gSum: number; bSum: number }>();
    for (let p = 0; p < totalPixels; p += stride) {
      const i = p * 4;
      if (rgba[i + 3] < 128) continue;
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      const entry = quantMap.get(key);
      if (entry) {
        entry.weight++;
        entry.rSum += r;
        entry.gSum += g;
        entry.bSum += b;
      } else {
        quantMap.set(key, { weight: 1, rSum: r, gSum: g, bSum: b });
      }
    }
    if (!quantMap.size) return [];
    buckets = [...quantMap.values()]
      .sort((a, b) => b.weight - a.weight)
      .map((entry) => {
        const [L, a, b] = srgbToOklab(entry.rSum / entry.weight, entry.gSum / entry.weight, entry.bSum / entry.weight);
        return { ...entry, L, a, b };
      });
  }

  if (buckets.length <= count) {
    const picked: Bucket[] = [];
    for (const bucket of buckets) {
      if (picked.some((other) => Math.sqrt(oklabDistanceSq([other.L, other.a, other.b], [bucket.L, bucket.a, bucket.b])) < 0.06)) continue;
      picked.push(bucket);
      if (picked.length === count) break;
    }
    return picked.map((b) => rgbToHex(b.rSum / b.weight, b.gSum / b.weight, b.bSum / b.weight));
  }

  // Deterministic weighted k-means++ seeding (start at heaviest bucket, iteratively pick max w * minDistSq).
  const k = Math.min(buckets.length, count * 2);
  const centers: Array<[number, number, number]> = [[buckets[0].L, buckets[0].a, buckets[0].b]];
  const minDistSq = new Float64Array(buckets.length);
  for (let i = 0; i < buckets.length; i++) {
    minDistSq[i] = oklabDistanceSq([buckets[i].L, buckets[i].a, buckets[i].b], centers[0]);
  }
  while (centers.length < k) {
    let bestIdx = -1;
    let bestScore = -1;
    for (let i = 0; i < buckets.length; i++) {
      const score = buckets[i].weight * minDistSq[i];
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx < 0 || bestScore <= 0) break;
    const nextCenter: [number, number, number] = [buckets[bestIdx].L, buckets[bestIdx].a, buckets[bestIdx].b];
    centers.push(nextCenter);
    for (let i = 0; i < buckets.length; i++) {
      const d2 = oklabDistanceSq([buckets[i].L, buckets[i].a, buckets[i].b], nextCenter);
      if (d2 < minDistSq[i]) minDistSq[i] = d2;
    }
  }

  const assignments = new Int32Array(buckets.length);
  const weights = new Float64Array(centers.length);
  const sumL = new Float64Array(centers.length);
  const sumA = new Float64Array(centers.length);
  const sumB = new Float64Array(centers.length);

  for (let iter = 0; iter < 12; iter++) {
    weights.fill(0);
    sumL.fill(0);
    sumA.fill(0);
    sumB.fill(0);
    for (let i = 0; i < buckets.length; i++) {
      const bk = buckets[i];
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const d2 = oklabDistanceSq([bk.L, bk.a, bk.b], centers[c]);
        if (d2 < bestD) {
          bestD = d2;
          bestC = c;
        }
      }
      assignments[i] = bestC;
      weights[bestC] += bk.weight;
      sumL[bestC] += bk.L * bk.weight;
      sumA[bestC] += bk.a * bk.weight;
      sumB[bestC] += bk.b * bk.weight;
    }
    for (let c = 0; c < centers.length; c++) {
      if (weights[c] > 0) {
        centers[c] = [sumL[c] / weights[c], sumA[c] / weights[c], sumB[c] / weights[c]];
      }
    }
  }

  const clusters = centers
    .map((lab, c) => ({ lab, weight: weights[c] }))
    .filter((c) => c.weight > 0)
    .sort((a, b) => b.weight - a.weight);

  const merged: Array<{ lab: [number, number, number]; weight: number }> = [];
  for (const cluster of clusters) {
    if (merged.some((other) => Math.sqrt(oklabDistanceSq(other.lab, cluster.lab)) < 0.06)) continue;
    merged.push(cluster);
    if (merged.length === count) break;
  }

  return merged.map((c) => oklabToHex(c.lab[0], c.lab[1], c.lab[2]));
}

/** Mean over a (2r+1)² window, edges extended: running sums, so the cost does not depend on the radius. Both passes
 *  walk the picture row by row, because jumping from row to row made large pictures several times slower. */
function boxMean(src: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r < 1) return src;
  const rows = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const share = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const start = y * w, end = start + w - 1;
    let sum = src[start] * (r + 1);
    for (let k = 1; k <= r; k++) sum += src[Math.min(end, start + k)];
    for (let i = start; i <= end; i++) {
      rows[i] = sum * share;
      sum += src[i + r + 1 > end ? end : i + r + 1] - src[i - r < start ? start : i - r];
    }
  }
  const sums = new Float64Array(w);
  for (let k = -r; k <= r; k++) {
    const row = Math.min(h - 1, Math.max(0, k)) * w;
    for (let x = 0; x < w; x++) sums[x] += rows[row + x];
  }
  for (let y = 0; y < h; y++) {
    const row = y * w, enters = Math.min(h - 1, y + r + 1) * w, leaves = Math.max(0, y - r) * w;
    for (let x = 0; x < w; x++) {
      out[row + x] = sums[x] * share;
      sums[x] += rows[enters + x] - rows[leaves + x];
    }
  }
  return out;
}

const BINS = 65;
const BIN_SIZE = 0.02;
const binOf = (v: number) => Math.max(2, Math.min(BINS - 3, Math.round(v / BIN_SIZE) + (BINS >> 1)));
const binValue = (i: number) => (i - (BINS >> 1)) * BIN_SIZE;
/** Below this colour-per-lightness a paint counts as white, grey or black. */
const NEUTRAL = 0.045;
/** Grey tyres, metal or glass may cover more than the paint: a real colour on this share of the part wins over grey. */
const COLOUR_WINS_AT = 0.18;

/** The part's main paint as colour per lightness (a/L, b/L), which stays the same in light and in shadow, and its
 *  middle lightness. Null when the part has no visible pixels. */
function mainPaint(L: Float32Array, a: Float32Array, b: Float32Array, inside: Float32Array): { a: number; b: number; L: number } | null {
  const steps = 1024;
  const histogram = new Uint32Array(steps);
  let total = 0;
  for (let i = 0; i < L.length; i++) {
    if (inside[i] <= 0.5) continue;
    histogram[Math.min(steps - 1, Math.floor(L[i] * (steps - 1)))]++;
    total++;
  }
  if (!total) return null;
  const quantile = (share: number) => {
    let seen = 0;
    for (let i = 0; i < steps; i++) {
      seen += histogram[i];
      if (seen >= share * total) return i / (steps - 1);
    }
    return 1;
  };
  // Deep shadow and highlights say little about the paint.
  const low = quantile(0.2) - 1 / steps;
  const high = quantile(0.85) + 1 / (steps - 1);
  const bins = new Uint32Array(BINS * BINS);
  let counted = 0;
  const eachMidtone = (visit: (i: number, x: number, y: number) => void) => {
    for (let i = 0; i < L.length; i++) {
      if (inside[i] <= 0.5 || L[i] < low || L[i] > high) continue;
      const light = Math.max(L[i], 0.05);
      visit(i, a[i] / light, b[i] / light);
    }
  };
  eachMidtone((_, x, y) => { bins[binOf(y) * BINS + binOf(x)]++; counted++; });
  const peak = (reach: number, minimum: number) => {
    let best = -1, bx = 0, by = 0;
    for (let y = 2; y < BINS - 2; y++) for (let x = 2; x < BINS - 2; x++) {
      if (Math.hypot(binValue(x), binValue(y)) < minimum) continue;
      let sum = 0;
      for (let j = -reach; j <= reach; j++) for (let k = -reach; k <= reach; k++) sum += bins[(y + j) * BINS + x + k];
      if (sum > best) { best = sum; bx = x; by = y; }
    }
    return { count: best, a: binValue(bx), b: binValue(by) };
  };
  let main = peak(1, 0);
  if (Math.hypot(main.a, main.b) < NEUTRAL) {
    const colour = peak(2, 0.1);
    if (colour.count > COLOUR_WINS_AT * counted) main = colour;
  }
  let sumA = 0, sumB = 0, sumL = 0, near = 0;
  eachMidtone((i, x, y) => {
    if (Math.hypot(x - main.a, y - main.b) >= 0.05) return;
    sumA += x; sumB += y; sumL += L[i]; near++;
  });
  return near ? { a: sumA / near, b: sumB / near, L: sumL / near } : { a: main.a, b: main.b, L: (low + high) / 2 };
}

/** The main paint inside a mask of 0..1 values as OKLab, to check a result against the colour asked for. */
export function mainPaintColour(rgba: Uint8ClampedArray, inside: Float32Array): [number, number, number] | null {
  const L = new Float32Array(inside.length), a = new Float32Array(inside.length), b = new Float32Array(inside.length);
  for (let i = 0; i < inside.length; i++) {
    if (inside[i] <= 0.5) continue;
    const lab = srgbToOklab(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
    L[i] = lab[0]; a[i] = lab[1]; b[i] = lab[2];
  }
  const main = mainPaint(L, a, b, inside);
  return main && [main.L, main.a * main.L, main.b * main.L];
}

/** Recolour the masked part's main paint to `targetHex`: shadows, folds, prints and white gloss stay, and parts of
 *  another colour inside the mask (a brass foot, a leather grip) keep theirs. Pure JS, no GPU.
 *  `matchLightness` 0 keeps the part as light as it was, 1 makes it as light as the target. */
export function recolorPartOklab(
  rgba: Uint8ClampedArray,
  mask: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  targetHex: string,
  options: { strength?: number; matchLightness?: number; maskStride?: number; maskOffset?: number } = {},
): Uint8ClampedArray {
  const strength = clamp01(options.strength ?? 1);
  const matchLightness = clamp01(options.matchLightness ?? 0.7);
  const maskStride = options.maskStride ?? 1;
  const maskOffset = options.maskOffset ?? 0;

  const out = new Uint8ClampedArray(rgba);
  if (width * height <= 0 || strength <= 0) return out;

  // Masks come as 0..1 or as 0..255; in the second kind a 1 is a faint edge, not a full hit.
  let brightest = 0;
  for (let i = maskOffset; i < mask.length; i += maskStride) if (mask[i] > brightest) brightest = mask[i];
  const scale = brightest > 1 ? 1 / 255 : 1;
  const maskAt = (i: number) => (rgba[i * 4 + 3] === 0 ? 0 : (mask[i * maskStride + maskOffset] ?? 0) * scale);
  // Work on the part's own rectangle only: a small part of a large picture stays instant.
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (maskAt(y * width + x) <= 0) continue;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (x1 < 0) return out;
  const w = x1 - x0 + 1, h = y1 - y0 + 1, total = w * h;
  const L = new Float32Array(total), a = new Float32Array(total), b = new Float32Array(total), inside = new Float32Array(total);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    const s = (y0 + y) * width + x0 + x, p = s * 4;
    inside[i] = maskAt(s);
    const lab = srgbToOklab(rgba[p], rgba[p + 1], rgba[p + 2]);
    L[i] = lab[0]; a[i] = lab[1]; b[i] = lab[2];
  }
  // Grain and compression blocks must not decide what is paint.
  const radius = Math.round(Math.max(width, height) / 700);
  const softL = boxMean(L, w, h, radius), softA = boxMean(a, w, h, radius), softB = boxMean(b, w, h, radius);
  const main = mainPaint(softL, softA, softB, inside);
  if (!main) return out;

  const saturation = Math.hypot(main.a, main.b);
  const neutral = saturation < NEUTRAL;
  // On white, grey or black paint only what is clearly lighter than the paint is gloss: a white cup is not one highlight.
  const glossFrom = Math.max(0.93, main.L + 0.07);
  const paint = new Float32Array(total);
  let other = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    if (inside[i] <= 0) continue;
    const light = Math.max(softL[i], 0.05), x = softA[i] / light, y = softB[i] / light, chroma = Math.hypot(x, y);
    if (neutral) {
      paint[i] = 1 - smoothstep(glossFrom, glossFrom + 0.065, L[i]);
      other[i] = smoothstep(0.09, 0.16, Math.hypot(x - main.a, y - main.b));
    } else {
      const dot = x * main.a + y * main.b;
      paint[i] = clamp01(dot / (saturation * saturation) / 0.7);
      const alike = chroma > 1e-4 ? dot / (chroma * saturation) : 1;
      other[i] = smoothstep(0.2 * saturation, 0.45 * saturation, chroma) * (1 - smoothstep(0.3, 0.65, alike));
    }
  }
  other = boxMean(other, w, h, radius);

  const [targetL, targetA, targetB] = hexToOklab(targetHex);
  const gain = Math.pow(Math.max(targetL, 0.02) / Math.max(main.L, 0.05), matchLightness);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    const amount = inside[i] * strength;
    if (amount <= 0) continue;
    const mine = 1 - other[i];
    let light = L[i] * (1 + (gain - 1) * mine * paint[i]);
    // A lighter colour rolls off towards white instead of clipping, and never darkens a highlight.
    if (gain > 1 && light > 0.8) light = Math.max(L[i], 0.8 + 0.2 * (1 - Math.exp(-(light - 0.8) / 0.2)));
    // Colour follows the light up to the target's own lightness and stops there, so lit spots do not glow.
    const colour = mine * paint[i] * Math.min(1, light / Math.max(targetL, 0.02));
    const next = oklabToSrgb(light, colour * targetA + other[i] * a[i], colour * targetB + other[i] * b[i]);
    const p = ((y0 + y) * width + x0 + x) * 4;
    for (let c = 0; c < 3; c++) out[p + c] = rgba[p + c] + (next[c] - rgba[p + c]) * amount;
  }
  return out;
}
