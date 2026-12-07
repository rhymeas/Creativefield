/** Flicker score of a clip: the share of its fine detail that jumps from one frame to the next instead of moving.
 *
 *  Method (the "warping error" of Lai et al., "Learning Blind Video Temporal Consistency", ECCV 2018, measured on fine
 *  detail only): every frame is read in grey at one fixed width, so clips of any size compare fairly. Its fine detail is
 *  the frame minus a 5x5 box blur. For each pair of frames the motion of every 16x16 block is found (coarse-to-fine block
 *  matching, then a quarter pixel), the earlier frame's detail is moved along it, and what still differs is detail that did
 *  not simply move: shimmer, crawling texture, smeared edges. Per pair:
 *
 *      flicker(t) = sum over blocks |d(t+1) - moved d(t)|  /  sum over blocks (|d(t+1)| + |moved d(t)|) / 2
 *
 *  leaving out the worst 10 % of blocks (things that appear or are uncovered; that is real change, not flicker).
 *  The clip's score is the mean of flicker(t) in percent. 0 = every detail moves cleanly, 100 = detail is new every frame.
 *  `detail` (mean |d|) is reported beside it so a blurrier result cannot look steadier for free, and `pump` (the mean
 *  second difference of whole-frame brightness) catches light that pulses. Measured on what the worker made, before the
 *  finish's grain: an A/B of engines or settings compares their own frames. */
import {spawn} from "node:child_process";
import {ffmpegPath, probeMedia, streamsOfType} from "./audio-processing-validation";

export type Grey = {w: number; h: number; frames: Float32Array[]};
export type FlickerScore = {flicker: number; flickerP90: number; detail: number; pump: number; frames: number; perFrame: number[]; spikes: number[]};

const BLOCK = 16, TRIM = 0.1;

/** Box blur of radius r (integral image, edges clamped). */
function boxBlur(f: Float32Array, w: number, h: number, r: number): Float32Array {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += f[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      out[y * w + x] = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

/** Fine detail: a 3x3 blur minus a 7x7 blur. The band of texture, hair and edges where shimmer lives; the single-pixel
 *  band is left out because moving any picture by a fraction of a pixel softens it, which is not flicker. */
export function detailOf(f: Float32Array, w: number, h: number): Float32Array {
  const fine = boxBlur(f, w, h, 1), coarse = boxBlur(f, w, h, 3);
  return fine.map((v, i) => v - coarse[i]);
}

const half = (f: Float32Array, w: number, h: number) => {
  const w2 = w >> 1, h2 = h >> 1, out = new Float32Array(w2 * h2);
  for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
    const i = 2 * y * w + 2 * x; out[y * w2 + x] = (f[i] + f[i + 1] + f[i + w] + f[i + w + 1]) / 4;
  }
  return out;
};

/** Catmull-Rom weights: a fraction of a pixel moves detail without the softening a bilinear blend adds. */
const cubic = (t: number): [number, number, number, number] => {
  const t2 = t * t, t3 = t2 * t;
  return [(-t3 + 2 * t2 - t) / 2, (3 * t3 - 5 * t2 + 2) / 2, (-3 * t3 + 4 * t2 + t) / 2, (t3 - t2) / 2];
};
/** Bicubic sample with clamped edges. */
const at = (f: Float32Array, w: number, h: number, x: number, y: number) => {
  x = Math.min(w - 1, Math.max(0, x)); y = Math.min(h - 1, Math.max(0, y));
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  if (fx === 0 && fy === 0) return f[y0 * w + x0];
  const wx = cubic(fx), wy = cubic(fy);
  let s = 0;
  for (let j = 0; j < 4; j++) {
    const yy = Math.min(h - 1, Math.max(0, y0 + j - 1)) * w;
    let row = 0;
    for (let i = 0; i < 4; i++) row += wx[i] * f[yy + Math.min(w - 1, Math.max(0, x0 + i - 1))];
    s += wy[j] * row;
  }
  return s;
};

/** Sum of absolute differences of the block at (bx, by) in `next` against `prev` moved by (dx, dy). */
function sad(prev: Float32Array, next: Float32Array, w: number, h: number, bx: number, by: number, size: number, dx: number, dy: number, limit: number) {
  let s = 0;
  const whole = Number.isInteger(dx) && Number.isInteger(dy) && bx + dx >= 0 && by + dy >= 0 && bx + dx + size <= w && by + dy + size <= h;
  for (let y = 0; y < size && y + by < h; y++) {
    for (let x = 0; x < size && x + bx < w; x++) {
      const p = whole ? prev[(by + y + dy) * w + bx + x + dx] : at(prev, w, h, bx + x + dx, by + y + dy);
      s += Math.abs(next[(by + y) * w + bx + x] - p);
    }
    if (s >= limit) return s;
  }
  return s;
}

/** Motion of every BLOCK x BLOCK block from `prev` to `next`: exhaustive search on half size, then +-1, half and a quarter pixel. */
export function blockMotion(prev: Float32Array, next: Float32Array, w: number, h: number, range = 10): Array<[number, number]> {
  const w2 = w >> 1, h2 = h >> 1, p2 = half(prev, w, h), n2 = half(next, w, h), out: Array<[number, number]> = [];
  for (let by = 0; by + BLOCK <= h; by += BLOCK) for (let bx = 0; bx + BLOCK <= w; bx += BLOCK) {
    let best = Infinity, vx = 0, vy = 0;
    const cx = bx >> 1, cy = by >> 1, size = BLOCK >> 1;
    for (let dy = -range; dy <= range; dy++) for (let dx = -range; dx <= range; dx++) {
      if (cx + dx < 0 || cy + dy < 0 || cx + dx + size > w2 || cy + dy + size > h2) continue;
      const s = sad(p2, n2, w2, h2, cx, cy, size, dx, dy, best);
      if (s < best || (s === best && Math.abs(dx) + Math.abs(dy) < Math.abs(vx) + Math.abs(vy))) { best = s; vx = dx; vy = dy; }
    }
    let fx = 2 * vx, fy = 2 * vy; best = Infinity;
    for (const step of [1, 0.5, 0.25]) {
      const sx = fx, sy = fy;
      for (let dy = -step; dy <= step; dy += step) for (let dx = -step; dx <= step; dx += step) {
        const s = sad(prev, next, w, h, bx, by, BLOCK, sx + dx, sy + dy, best);
        if (s < best) { best = s; fx = sx + dx; fy = sy + dy; }
      }
    }
    out.push([fx, fy]);
  }
  return out;
}

/** Flicker of one pair of frames, from their grey pixels. */
export function pairFlicker(prev: Float32Array, next: Float32Array, w: number, h: number): {ratio: number; detail: number} {
  const motion = blockMotion(prev, next, w, h), dp = detailOf(prev, w, h), dn = detailOf(next, w, h);
  const blocks: Array<[number, number]> = [];
  let k = 0, energy = 0;
  for (let by = 0; by + BLOCK <= h; by += BLOCK) for (let bx = 0; bx + BLOCK <= w; bx += BLOCK) {
    const [mx, my] = motion[k++];
    let r = 0, e = 0;
    for (let y = by; y < by + BLOCK; y++) for (let x = bx; x < bx + BLOCK; x++) {
      const moved = at(dp, w, h, x + mx, y + my), now = dn[y * w + x];
      r += Math.abs(now - moved); e += (Math.abs(now) + Math.abs(moved)) / 2;
    }
    blocks.push([r, e]); energy += e;
  }
  blocks.sort((a, b) => a[0] / (a[1] + 1e-6) - b[0] / (b[1] + 1e-6));
  const kept = blocks.slice(0, Math.max(1, Math.ceil(blocks.length * (1 - TRIM))));
  const r = kept.reduce((s, b) => s + b[0], 0), e = kept.reduce((s, b) => s + b[1], 0);
  return {ratio: e > 0 ? r / e : 0, detail: energy / (blocks.length * BLOCK * BLOCK)};
}

/** The score of a whole clip from its grey frames. */
export function clipFlicker(clip: Grey): FlickerScore {
  const {w, h, frames} = clip, perFrame: number[] = [], details: number[] = [];
  for (let t = 0; t + 1 < frames.length; t++) { const p = pairFlicker(frames[t], frames[t + 1], w, h); perFrame.push(100 * p.ratio); details.push(p.detail); }
  const means = frames.map(f => f.reduce((s, v) => s + v, 0) / f.length);
  const jumps = means.slice(1, -1).map((m, i) => Math.abs(means[i] - 2 * m + means[i + 2]));
  const mean = (a: number[]) => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
  const sorted = [...perFrame].sort((a, b) => a - b), median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
  return {flicker: round(mean(perFrame)), flickerP90: round(sorted[Math.floor(sorted.length * 0.9)] ?? 0), detail: round(mean(details)),
    pump: round(mean(jumps), 3), frames: frames.length, perFrame: perFrame.map(v => round(v, 1)),
    spikes: perFrame.flatMap((v, i) => v > 1.6 * median ? [i + 1] : [])};
}

/** Reads a clip's frames in grey at `width` px (area scaling), optionally a crop "w:h:x:y" first. */
export async function readGrey(file: string, width = 384, crop?: string): Promise<Grey> {
  const info = streamsOfType(await probeMedia(file, "video"), "video")[0];
  if (!info?.width || !info.height) throw new Error(`no video stream in ${file}`);
  const [cw, ch] = crop ? crop.split(":").map(Number) : [info.width, info.height];
  const w = width, h = Math.round(ch * width / cw / 2) * 2;
  const chunks: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    const ff = spawn(ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-nostdin", "-i", file, "-map", "0:v:0",
      "-vf", `${crop ? `crop=${crop},` : ""}scale=${w}:${h}:flags=area,format=gray`, "-f", "rawvideo", "-"], {windowsHide: true});
    (ff.stdout as NodeJS.EventEmitter).on("data", (chunk: Buffer) => chunks.push(chunk));
    ff.on("error", reject);
    ff.on("close", code => code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code} reading ${file}`)));
  });
  const raw = Buffer.concat(chunks), size = w * h, frames: Float32Array[] = [];
  for (let i = 0; (i + 1) * size <= raw.length; i++) frames.push(Float32Array.from(raw.subarray(i * size, (i + 1) * size)));
  return {w, h, frames};
}

export const flickerOf = async (file: string, width = 384, crop?: string) => clipFlicker(await readGrey(file, width, crop));
