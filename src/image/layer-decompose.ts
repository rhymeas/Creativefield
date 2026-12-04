/** Shared O(n) flat-image layer decomposition helpers (FotoField + Canvas).
 *  Splits a flat image into a cutout foreground mask, optional text/logo mask,
 *  and pixel-preserving clean-plate composite using separable 1D box operations. */
import type { CapabilityManifestV2 } from "../capabilities/types";

export const DECOMPOSE_MIN_COVERAGE = 0.0015;
export const DECOMPOSE_FG_PROMPT = "main subject, foreground object, person";
export const DECOMPOSE_TEXT_PROMPT = "text, letters, logo, sign, title";

export function cleanPlatePrompt(subject?: string): string {
  const what = subject?.trim() || "foreground subject and overlays";
  return (
    `Remove the ${what} completely and reconstruct only the hidden background behind it cleanly. ` +
    "Match the surrounding textures, lighting, colours, shadows and perspective seamlessly. Do not keep any ghost silhouette or halo."
  );
}

/** Discover segmentation and image-edit capabilities purely from manifest shape (zero app-id checks). */
export function findDecomposeWorkflows<T extends { manifest: CapabilityManifestV2 }>(
  ready: readonly T[],
): { segment: T | null; edit: T | null } {
  const segment =
    ready.find(
      entry =>
        entry.manifest.outputs.some(o => o.id === "mask") &&
        entry.manifest.inputs.some(i => i.type === "image") &&
        entry.manifest.controls.some(c => c.id === "prompt"),
    ) ?? null;

  const edit =
    ready.find(
      entry =>
        entry.manifest.category === "image" &&
        entry.manifest.inputs.some(i => i.required && i.type === "image") &&
        entry.manifest.outputs.some(o => o.type === "image") &&
        entry.manifest.controls.some(c => c.id === "prompt") &&
        entry.manifest.outputs.every(o => o.id !== "mask"),
    ) ?? null;

  return { segment, edit };
}

/** Measure bright mask coverage [0..1] from RGBA mask pixels (uses R/L channel). */
export function maskCoverage(maskRgba: Uint8ClampedArray): number {
  const total = Math.floor(maskRgba.length / 4);
  if (total <= 0) return 0;
  let active = 0;
  for (let i = 0; i < maskRgba.length; i += 4) {
    if (maskRgba[i] > 127) active++;
  }
  return active / total;
}

/** Combine maskA and maskB via per-pixel maximum (grayscale R channel copied to RGB, A=255). */
export function unionMasks(a: Uint8ClampedArray, b: Uint8ClampedArray): Uint8ClampedArray {
  const len = Math.min(a.length, b.length);
  const out = new Uint8ClampedArray(len);
  for (let i = 0; i < len; i += 4) {
    const v = Math.max(a[i], b[i]);
    out[i] = out[i + 1] = out[i + 2] = v;
    out[i + 3] = 255;
  }
  return out;
}

/** Remove `subtract` pixels from `primary` mask so foreground and text layers stay disjoint. */
export function subtractMask(primary: Uint8ClampedArray, subtract: Uint8ClampedArray): Uint8ClampedArray {
  const len = Math.min(primary.length, subtract.length);
  const out = new Uint8ClampedArray(len);
  for (let i = 0; i < len; i += 4) {
    const keep = primary[i] * (1 - subtract[i] / 255);
    const v = Math.max(0, Math.min(255, Math.round(keep)));
    out[i] = out[i + 1] = out[i + 2] = v;
    out[i + 3] = 255;
  }
  return out;
}

/** Separable O(w*h) 1D sliding-window morphological dilation on RGBA grayscale masks.
 *  Runs independent of radius via integral prefix counts in each row and column. */
export function dilateMask(maskRgba: Uint8ClampedArray, w: number, h: number, radius: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(maskRgba.length);
  const r = Math.max(0, Math.round(radius));
  if (w <= 0 || h <= 0) return out;
  if (r === 0) {
    for (let i = 0; i < maskRgba.length; i += 4) {
      out[i] = out[i + 1] = out[i + 2] = maskRgba[i];
      out[i + 3] = 255;
    }
    return out;
  }

  // Horizontal pass: sliding max approximation via thresholded integral sum + exact grey retention
  const horiz = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    // Deque-based O(w) exact 1D sliding maximum
    const deque = new Int32Array(w);
    let head = 0;
    let tail = 0;
    for (let x = 0; x < Math.min(r, w); x++) {
      const val = maskRgba[(row + x) * 4];
      while (tail > head && maskRgba[(row + deque[tail - 1]) * 4] <= val) tail--;
      deque[tail++] = x;
    }
    for (let x = 0; x < w; x++) {
      const enter = x + r;
      if (enter < w) {
        const val = maskRgba[(row + enter) * 4];
        while (tail > head && maskRgba[(row + deque[tail - 1]) * 4] <= val) tail--;
        deque[tail++] = enter;
      }
      if (deque[head] < x - r) head++;
      horiz[row + x] = maskRgba[(row + deque[head]) * 4];
    }
  }

  // Vertical pass: O(w) deque sliding maximum per column
  const deque = new Int32Array(h);
  for (let x = 0; x < w; x++) {
    let head = 0;
    let tail = 0;
    for (let y = 0; y < Math.min(r, h); y++) {
      const val = horiz[y * w + x];
      while (tail > head && horiz[deque[tail - 1] * w + x] <= val) tail--;
      deque[tail++] = y;
    }
    for (let y = 0; y < h; y++) {
      const enter = y + r;
      if (enter < h) {
        const val = horiz[enter * w + x];
        while (tail > head && horiz[deque[tail - 1] * w + x] <= val) tail--;
        deque[tail++] = enter;
      }
      if (deque[head] < y - r) head++;
      const v = horiz[deque[head] * w + x];
      const p = (y * w + x) * 4;
      out[p] = out[p + 1] = out[p + 2] = v;
      out[p + 3] = 255;
    }
  }
  return out;
}

/** Extract RGBA cutout layer pixels by multiplying source alpha with the grayscale mask. */
export function extractMaskedPixels(
  sourceRgba: Uint8ClampedArray,
  maskRgba: Uint8ClampedArray,
  w: number,
  h: number,
): Uint8ClampedArray {
  const n = Math.min(sourceRgba.length, maskRgba.length, w * h * 4);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < n; i += 4) {
    const m = maskRgba[i] / 255;
    if (m <= 0) continue;
    out[i] = sourceRgba[i];
    out[i + 1] = sourceRgba[i + 1];
    out[i + 2] = sourceRgba[i + 2];
    out[i + 3] = Math.round(sourceRgba[i + 3] * m);
  }
  return out;
}

/** O(w*h) separable 1D box blur on scalar [0..255] values for soft mask feathering. */
function boxBlurScalar(src: Uint8ClampedArray, w: number, h: number, radius: number): Float32Array {
  const n = w * h;
  if (radius <= 0) {
    const exact = new Float32Array(n);
    for (let i = 0; i < n; i++) exact[i] = src[i * 4];
    return exact;
  }
  const tmp = new Float32Array(n);
  const out = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    let count = 0;
    for (let x = 0; x <= Math.min(radius, w - 1); x++) {
      sum += src[(row + x) * 4];
      count++;
    }
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / count;
      const removeX = x - radius;
      const addX = x + radius + 1;
      if (removeX >= 0) {
        sum -= src[(row + removeX) * 4];
        count--;
      }
      if (addX < w) {
        sum += src[(row + addX) * 4];
        count++;
      }
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    let count = 0;
    for (let y = 0; y <= Math.min(radius, h - 1); y++) {
      sum += tmp[y * w + x];
      count++;
    }
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / count;
      const removeY = y - radius;
      const addY = y + radius + 1;
      if (removeY >= 0) {
        sum -= tmp[removeY * w + x];
        count--;
      }
      if (addY < h) {
        sum += tmp[addY * w + x];
        count++;
      }
    }
  }
  return out;
}

/** Composite clean-plate inpainting strictly inside the dilated cutout mask while keeping
 *  unmasked background pixels bit-identical to `originalRgba`. */
export function compositeCleanPlate(
  originalRgba: Uint8ClampedArray,
  inpaintedRgba: Uint8ClampedArray,
  maskRgba: Uint8ClampedArray,
  w: number,
  h: number,
  featherRadius = 3,
): Uint8ClampedArray {
  const blurred = boxBlurScalar(maskRgba, w, h, Math.max(0, Math.round(featherRadius)));
  const out = new Uint8ClampedArray(originalRgba.length);
  const n = Math.min(w * h, Math.floor(originalRgba.length / 4), Math.floor(inpaintedRgba.length / 4));
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    // Keep zero-feather pixels strictly 0 so untouched background suffers zero quantization noise
    const a = maskRgba[i] === 0 && blurred[p] < 1 ? 0 : Math.min(1, blurred[p] / 255);
    if (a <= 0) {
      out[i] = originalRgba[i];
      out[i + 1] = originalRgba[i + 1];
      out[i + 2] = originalRgba[i + 2];
      out[i + 3] = originalRgba[i + 3];
    } else if (a >= 1) {
      out[i] = inpaintedRgba[i];
      out[i + 1] = inpaintedRgba[i + 1];
      out[i + 2] = inpaintedRgba[i + 2];
      out[i + 3] = originalRgba[i + 3];
    } else {
      const inv = 1 - a;
      out[i] = Math.round(originalRgba[i] * inv + inpaintedRgba[i] * a);
      out[i + 1] = Math.round(originalRgba[i + 1] * inv + inpaintedRgba[i + 1] * a);
      out[i + 2] = Math.round(originalRgba[i + 2] * inv + inpaintedRgba[i + 2] * a);
      out[i + 3] = originalRgba[i + 3];
    }
  }
  return out;
}
