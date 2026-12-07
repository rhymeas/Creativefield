/** Picture checks of a clip that need no model: exposure (crushed shadows, clipped highlights), colour drift, and the
 *  steadiness and detail of the eyes. The flicker score (video-flicker.ts) covers the whole frame; these cover what it
 *  does not. An overall learned quality score is added beside them, not instead of them.
 *
 *  - crushed: share of pixels at or below 15 of 255 (the black the finish opens, video-finish.json open.black_luma);
 *    clipped: share at or above 250. Both averaged over the clip and as the worst frame.
 *  - colourDrift: how far the clip's mean colour moves from its first frames to its last (RGB distance, 0-255).
 *    Wanted with an end picture of another colour; unwanted otherwise (pi drifts warmer,).
 *  - eyes: around every eye the outline search finds (video-eye-detail.ts findEyeOutlines), the same detail-jump ratio as
 *    the flicker score, and the eye's detail strength. Eyes that swim or blur between frames show here first. */
import {pairFlicker, readGrey, type Grey} from "./video-flicker";
import {findEyeOutlines, type EyeOutlines} from "./video-eye-detail";
import {spawn} from "node:child_process";
import {ffmpegPath} from "./audio-processing-validation";

export type Exposure = {crushed: number; crushedWorst: number; clipped: number; clippedWorst: number};
export type EyeScore = {eyes: number; framesWithEyes: number; flicker: number; detail: number};

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

export function exposureOf(clip: Grey): Exposure {
  const crushed: number[] = [], clipped: number[] = [];
  for (const f of clip.frames) {
    let lo = 0, hi = 0;
    for (const v of f) { if (v <= 15) lo++; else if (v >= 250) hi++; }
    crushed.push(100 * lo / f.length); clipped.push(100 * hi / f.length);
  }
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
  return {crushed: round(mean(crushed)), crushedWorst: round(Math.max(0, ...crushed)), clipped: round(mean(clipped)), clippedWorst: round(Math.max(0, ...clipped))};
}

/** RGB distance between the mean colour of the first and the last `span` frames. */
export function colourDrift(rgbFrames: Uint8Array[], span = 6): number {
  const meanOf = (frames: Uint8Array[]) => {
    const sum = [0, 0, 0]; let n = 0;
    for (const f of frames) for (let i = 0; i < f.length; i += 3) { sum[0] += f[i]; sum[1] += f[i + 1]; sum[2] += f[i + 2]; n++; }
    return sum.map(s => s / Math.max(1, n));
  };
  if (rgbFrames.length < 2) return 0;
  const k = Math.min(span, Math.floor(rgbFrames.length / 2)), a = meanOf(rgbFrames.slice(0, k)), b = meanOf(rgbFrames.slice(-k));
  return round(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
}

async function readRgb(file: string, width = 64): Promise<Uint8Array[]> {
  const chunks: Buffer[] = [];
  let height = 0;
  await new Promise<void>((resolve, reject) => {
    const ff = spawn(ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-nostdin", "-i", file, "-map", "0:v:0", "-vf", `scale=${width}:${width}:flags=area,format=rgb24`, "-f", "rawvideo", "-"], {windowsHide: true});
    height = width;
    (ff.stdout as NodeJS.EventEmitter).on("data", (chunk: Buffer) => chunks.push(chunk));
    ff.on("error", reject);
    ff.on("close", code => code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code} reading ${file}`)));
  });
  const raw = Buffer.concat(chunks), size = width * height * 3, frames: Uint8Array[] = [];
  for (let i = 0; (i + 1) * size <= raw.length; i++) frames.push(raw.subarray(i * size, (i + 1) * size));
  return frames;
}

const crop = (f: Float32Array, w: number, x: number, y: number, cw: number, ch: number) => {
  const out = new Float32Array(cw * ch);
  for (let j = 0; j < ch; j++) out.set(f.subarray((y + j) * w + x, (y + j) * w + x + cw), j * cw);
  return out;
};

/** Steadiness and detail around each eye, from outlines found on the same clip at `outlines.width`. */
export function eyeScore(clip: Grey, outlines: EyeOutlines): EyeScore {
  const ratios: number[] = [], details: number[] = [];
  let framesWithEyes = 0, most = 0;
  for (let t = 0; t + 1 < clip.frames.length && t < outlines.eyes.length; t++) {
    const eyes = outlines.eyes[t] ?? [];
    if (eyes.length) framesWithEyes++;
    most = Math.max(most, eyes.length);
    for (const eye of eyes) {
      const xs = eye.map(p => p[0]), ys = eye.map(p => p[1]);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      // a square of at least 48 px around the eye: the eye with its lids and the skin around it, two blocks wide
      const side = Math.max(48, Math.ceil(1.8 * Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 16) * 16);
      const x = Math.round(cx - side / 2), y = Math.round(cy - side / 2);
      if (x < 0 || y < 0 || x + side > clip.w || y + side > clip.h) continue;
      const p = pairFlicker(crop(clip.frames[t], clip.w, x, y, side, side), crop(clip.frames[t + 1], clip.w, x, y, side, side), side, side);
      ratios.push(100 * p.ratio); details.push(p.detail);
    }
  }
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
  return {eyes: most, framesWithEyes, flicker: round(mean(ratios)), detail: round(mean(details))};
}

export type PictureChecks = {exposure: Exposure; colourDrift: number; eyes?: EyeScore};

/** The model-free picture checks of a clip. `faceOrigins`: ComfyUI addresses that can search faces (eyes are skipped without). */
export async function pictureChecks(file: string, faceOrigins: string[] = []): Promise<PictureChecks> {
  const grey = await readGrey(file, 384), exposure = exposureOf(grey), drift = colourDrift(await readRgb(file));
  const outlines = faceOrigins.length ? await findEyeOutlines(file, faceOrigins) : undefined;
  const eyes = outlines ? eyeScore(await readGrey(file, outlines.width), outlines) : undefined;
  return {exposure, colourDrift: drift, ...(eyes ? {eyes} : {})};
}
