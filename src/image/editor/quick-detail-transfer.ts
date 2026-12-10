import { blankCanvas } from "./bitmaps";
import { blurPlane, detailWeights, guardedPatch, tileDetail } from "./quick-upscale";

/* Detailed quick upscale, the way the 2K head pass works (server/face-head-pass.ts; user 2026-12-10 on the head
   trials: "all of these are great"). The model redraws the tile larger; from its answer only the fine light detail is
   kept, laid over the original's own colour and light, so nothing is recoloured, relit or moved:
     out = blur(original enlarged) + (luma(answer) - blur(luma(answer)))
   only where the original has texture (flat areas stay the plain enlargement). An answer that does not lie on the
   original (its 1.5-6 px band correlates under ALIGNED_MIN with the original's) falls back to the agreement guard
   (guardedPatch), which keeps the answer only where it matches. */
export const ALIGNED_MIN = 0.8;
/** Detail finer than this many ORIGINAL pixels comes from the answer. */
export const TRANSFER_SIGMA_SOURCE_PX = 1.5;
/** Local contrast (0..255) under which a pixel counts as flat, and from which it gets the full detail. */
export const TRANSFER_FLAT = 1, TRANSFER_DETAILED = 5;

const luma = (data: Uint8ClampedArray) => { const out = new Float32Array(data.length / 4); for (let i = 0; i < out.length; i++) out[i] = .299 * data[i * 4] + .587 * data[i * 4 + 1] + .114 * data[i * 4 + 2]; return out; };

/** Correlation of the mid band (about 1.5 to 6 px) of two planes of one size: 1 = same structure in the same place. */
export function alignment(a: ArrayLike<number>, b: ArrayLike<number>, w: number, h: number): number {
  const band = (p: ArrayLike<number>) => { const fine = blurPlane(p, w, h, 1), coarse = blurPlane(p, w, h, 5); return fine.map((v, i) => v - coarse[i]); };
  const x = band(a), y = band(b);
  let xy = 0, xx = 0, yy = 0;
  for (let i = 0; i < x.length; i++) { xy += x[i] * y[i]; xx += x[i] * x[i]; yy += y[i] * y[i]; }
  return xx && yy ? xy / Math.sqrt(xx * yy) : 0;
}

/** Pure part: RGBA of the original enlarged (`base`) and of the answer, both W×H, and the texture weight per pixel
 *  (W×H, 0..1). Returns the RGBA of the result. `radius` is the blur in result pixels. */
export function transferDetail(base: Uint8ClampedArray, answer: Uint8ClampedArray, weight: ArrayLike<number>, W: number, H: number, radius: number): Uint8ClampedArray {
  const n = W * H, out = new Uint8ClampedArray(n * 4), ya = luma(answer), lowA = blurPlane(ya, W, H, radius);
  const low = [0, 1, 2].map(c => blurPlane(Float32Array.from({ length: n }, (_, i) => base[i * 4 + c]), W, H, radius));
  for (let i = 0; i < n; i++) {
    const detail = ya[i] - lowA[i], k = weight[i];
    for (let c = 0; c < 3; c++) out[i * 4 + c] = base[i * 4 + c] + k * (low[c][i] + detail - base[i * 4 + c]);
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** The detailed tile at the answer's size: detail transfer when the answer lies on the original, else the guard. */
export function detailPatch(source: HTMLCanvasElement, answer: HTMLCanvasElement, detail = tileDetail(source)): HTMLCanvasElement {
  const w = source.width, h = source.height, W = answer.width, H = answer.height;
  const small = blankCanvas(w, h); small.getContext("2d")!.drawImage(answer, 0, 0, w, h);
  const read = (canvas: HTMLCanvasElement) => canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height).data;
  if (alignment(luma(read(source)), luma(read(small)), w, h) < ALIGNED_MIN) return guardedPatch(source, answer, detail);
  const base = blankCanvas(W, H), bctx = base.getContext("2d")!; bctx.imageSmoothingQuality = "high"; bctx.drawImage(source, 0, 0, W, H);
  /* The texture weights, softened and brought to the result's size. Softer than the guard's: a soft face reads as almost
     flat (local contrast under 3 levels) yet is where the detail matters most (user 2026-12-10); only truly flat areas
     (under 1 level, a clear sky) keep the plain enlargement. */
  const soft = blurPlane(detailWeights(luma(read(source)), w, h, 2, TRANSFER_FLAT, TRANSFER_DETAILED), w, h, 1), weight = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) weight[y * W + x] = soft[Math.min(h - 1, Math.floor(y * h / H)) * w + Math.min(w - 1, Math.floor(x * w / W))];
  const radius = Math.max(1, Math.round(TRANSFER_SIGMA_SOURCE_PX * W / w));
  const out = blankCanvas(W, H), octx = out.getContext("2d")!, image = octx.createImageData(W, H);
  image.data.set(transferDetail(read(base), read(answer), blurPlane(weight, W, H, Math.round(W / w)), W, H, radius));
  octx.putImageData(image, 0, 0);
  return out;
}
