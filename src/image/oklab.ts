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

/** Convert 8-bit sRGB (0..255) to OKLab (L in [0, 1], a/b roughly [-0.4, 0.4]). */
export function srgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const lr = srgbToLinear(clamp01(r / 255));
  const lg = srgbToLinear(clamp01(g / 255));
  const lb = srgbToLinear(clamp01(b / 255));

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
  return [
    Math.round(clamp01(linearToSrgb(lr)) * 255),
    Math.round(clamp01(linearToSrgb(lg)) * 255),
    Math.round(clamp01(linearToSrgb(lb)) * 255),
  ];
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

/** Luminance-preserving OKLab chromatic transfer onto masked pixels with glossy specular protection.
 *  Runs in milliseconds in pure JS (0 s GPU), keeping cast shadows, micro-shading, and crisp white highlights intact. */
export function recolorPartOklab(
  rgba: Uint8ClampedArray,
  mask: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  targetHex: string,
  options: { strength?: number; preserveLightness?: number; maskStride?: number; maskOffset?: number } = {},
): Uint8ClampedArray {
  const strength = clamp01(options.strength ?? 1);
  const preserveLightness = clamp01(options.preserveLightness ?? 0.72);
  const maskStride = options.maskStride ?? 1;
  const maskOffset = options.maskOffset ?? 0;

  const out = new Uint8ClampedArray(rgba);
  const total = width * height;
  if (total <= 0 || strength <= 0) return out;

  const [Lt, at, bt] = hexToOklab(targetHex);

  let lSum = 0;
  let weightSum = 0;
  for (let i = 0; i < total; i++) {
    const rawMask = mask[i * maskStride + maskOffset] ?? 0;
    const m = rawMask > 1 ? rawMask / 255 : rawMask;
    if (m <= 0 || rgba[i * 4 + 3] === 0) continue;
    const p = i * 4;
    const [L] = srgbToOklab(rgba[p], rgba[p + 1], rgba[p + 2]);
    lSum += L * m;
    weightSum += m;
  }
  if (weightSum <= 0) return out;

  const meanL = lSum / weightSum;
  const rawDeltaL = (Lt - meanL) * (1 - preserveLightness);
  const deltaL = Math.max(-0.18, Math.min(0.18, rawDeltaL));

  for (let i = 0; i < total; i++) {
    const rawMask = mask[i * maskStride + maskOffset] ?? 0;
    const m = rawMask > 1 ? rawMask / 255 : rawMask;
    if (m <= 0) continue;
    const p = i * 4;
    if (rgba[p + 3] === 0) continue;

    const [L, a, b] = srgbToOklab(rgba[p], rgba[p + 1], rgba[p + 2]);
    const specProtect = 1 - smoothstep(0.82, 0.98, L);
    const blend = m * strength * specProtect;

    const Lnext = clamp01(L + deltaL * blend);
    const aNext = a + (at - a) * blend;
    const bNext = b + (bt - b) * blend;

    const [nr, ng, nb] = oklabToSrgb(Lnext, aNext, bNext);
    out[p] = nr;
    out[p + 1] = ng;
    out[p + 2] = nb;
  }

  return out;
}
