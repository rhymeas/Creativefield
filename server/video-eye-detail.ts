import {execFile} from "node:child_process";
import {existsSync} from "node:fs";
import path from "node:path";
import {promisify} from "node:util";
import type {Pool} from "pg";
import {analyzeMedia} from "./media-analysis";
import {comfyFolders, comfyPython} from "./model-install";

const run = promisify(execFile);

/** Eye detail for upscaled clips (user 2026-12-04: "could we improve the eyes quickly during upscale? or is it impossible
 *  without increasing the loading time of 30 sec?").
 *
 *  A generative face pass per frame would cost minutes and change the person; this one only raises the fine detail the
 *  upscale already made, inside the eyes, and costs the eye search:
 *  - the analysis service (media-analysis.ts,) finds every eye with MediaPipe's face landmarker (Google,
 *    Apache-2.0) as ONNX on the CPU, about 1.5 s for a 3 s 2K clip and no torch start, and smooths the outlines over
 *    +-2 frames; where no worker has that service, scripts/eye-outlines.py does the same with the PyTorch port and
 *    weights that ship with ComfyUI, on the graphics card (about 6 s, 14 s cold);
 *  - the picture is changed in the toe hold's 16-bit pass (video-toe-hold.ts), so there is no second encode: inside a
 *    feathered ellipse around each eye the luma's fine detail is raised (unsharp mask at 1/24 of the eye width), the same
 *    amount on R, G and B so the iris keeps its colour;
 *  - lightening is capped at 14 of 255 and darkening at 6, and a pixel darker than 70 of 255 is never darkened: lashes
 *    and lid lines are already dark, and darkening them read as drawn eyeliner (A/B on ReCaVSR 0f1656ae, 2026-12-04).
 *    A finish is never deeper black than the take.
 *  Every pixel outside the eyes stays as it was. A clip without a face, a ComfyUI without the port or the model, or any
 *  failure keeps the clip as made. */

export const EYE_GAIN = 0.7;
export const LIGHTEN_CAP = 14 / 255;
export const DARKEN_CAP = 6 / 255;
/** Pixels darker than this (luma 0-1) are never darkened. */
export const SHADOW = 70 / 255;
/** Narrower eyes (full-size pixels) have no detail to raise. */
export const MIN_EYE_PX = 10;
/** Stall rule (CONVE-2997): the eye search is stopped after this long and the clip goes on without it. */
export const EYE_SEARCH_LIMIT_MS = 180_000;
export const FACE_MODEL = "mediapipe_face_fp32.safetensors";
const SCRIPT = path.resolve("scripts", "eye-outlines.py");

/** One eye outline: 16 [x, y] points in full-size pixels. */
export type EyeOutline = Array<[number, number]>;
export type EyeOutlines = {width: number; height: number; frames: number; eyes: EyeOutline[][]};

const BT709 = [0.2126, 0.7152, 0.0722];

/** Separable Gaussian blur of a w x h float plane, edges clamped. */
export function gaussianBlur(plane: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const r = Math.max(1, Math.round(sigma * 3));
  const kernel = new Float32Array(2 * r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) sum += kernel[i + r] = Math.exp(-0.5 * (i / sigma) ** 2);
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 0;
    for (let k = -r; k <= r; k++) v += kernel[k + r] * plane[y * w + Math.min(w - 1, Math.max(0, x + k))];
    tmp[y * w + x] = v;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 0;
    for (let k = -r; k <= r; k++) v += kernel[k + r] * tmp[Math.min(h - 1, Math.max(0, y + k)) * w + x];
    out[y * w + x] = v;
  }
  return out;
}

/** Raises the fine detail of one eye in an interleaved 16-bit RGB frame, in place. Returns whether it changed anything. */
export function crispEye(pixels: Uint16Array, width: number, height: number, outline: EyeOutline, gain = EYE_GAIN): boolean {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, cx = 0, cy = 0;
  for (const [x, y] of outline) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); cx += x; cy += y; }
  cx /= outline.length; cy /= outline.length;
  const ew = maxX - minX, eh = Math.max(maxY - minY, ew * 0.35);
  if (!(ew >= MIN_EYE_PX)) return false;
  const rx = ew * 0.85, ry = eh * 1.2;
  const x0 = Math.max(0, Math.floor(cx - rx * 1.3)), x1 = Math.min(width, Math.ceil(cx + rx * 1.3) + 1);
  const y0 = Math.max(0, Math.floor(cy - ry * 1.3)), y1 = Math.min(height, Math.ceil(cy + ry * 1.3) + 1);
  const w = x1 - x0, h = y1 - y0;
  if (w < 4 || h < 4) return false;
  const luma = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = ((y + y0) * width + x + x0) * 3;
    luma[y * w + x] = (BT709[0] * pixels[p] + BT709[1] * pixels[p + 1] + BT709[2] * pixels[p + 2]) / 65535;
  }
  const blurred = gaussianBlur(luma, w, h, Math.max(0.8, ew / 24));
  let changed = false;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = Math.hypot((x + x0 - cx) / rx, (y + y0 - cy) / ry);
    const mask = Math.min(1, Math.max(0, (1.25 - d) / 0.5)) ** 2;
    if (mask === 0) continue;
    const i = y * w + x;
    let delta = Math.min(LIGHTEN_CAP, Math.max(-DARKEN_CAP, gain * (luma[i] - blurred[i]))) * mask;
    if (delta < 0 && luma[i] < SHADOW) delta = 0;
    const step = Math.round(delta * 65535);
    if (step === 0) continue;
    const p = ((y + y0) * width + x + x0) * 3;
    for (let c = 0; c < 3; c++) pixels[p + c] = Math.min(65535, Math.max(0, pixels[p + c] + step));
    changed = true;
  }
  return changed;
}

/** Every eye of one frame; returns how many were changed. */
export function crispEyes(pixels: Uint16Array, width: number, height: number, outlines: EyeOutline[] | undefined): number {
  let count = 0;
  for (const outline of outlines ?? []) if (crispEye(pixels, width, height, outline)) count++;
  return count;
}

const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;

/** The ComfyUIs on this computer that may search: the one that made the clip first, then every other enabled local worker.
 *  The clip's own worker need not have the face landmarker (the HyperFlow worker that upscales has none). */
export async function localComfyOrigins(pool: Pool, workspaceId: string, first?: string): Promise<string[]> {
  const rows = (await pool.query("SELECT origin FROM workers WHERE workspace_id=$1 AND enabled AND kind='local'", [workspaceId])).rows as Array<{origin: string}>;
  return [...new Set([first, ...rows.map(row => row.origin)].filter((origin): origin is string => !!origin).map(origin => origin.replace(/\/$/, "")))]
    .filter(origin => LOOPBACK.test(origin));
}

type Searcher = {python: string; base: string; model: string};
/** The first ComfyUI that has a Python, the MediaPipe port and the face model; remembered once found. */
let searcher: Searcher | undefined;
async function eyeSearcher(origins: string[]): Promise<Searcher | undefined> {
  if (searcher && existsSync(searcher.python) && existsSync(searcher.model)) return searcher;
  for (const origin of origins) {
    const folders = await comfyFolders(origin).catch(() => undefined);
    const base = folders?.base, python = base ? comfyPython(base) : undefined;
    if (!folders || !base || !python || !existsSync(path.join(base, "comfy_extras", "mediapipe", "face_landmarker.py"))) continue;
    const model = [folders.first("detection"), path.join(base, "models", "detection")]
      .filter((folder): folder is string => !!folder).map(folder => path.join(folder, FACE_MODEL)).find(file => existsSync(file));
    if (model) return (searcher = {python, base, model});
  }
  return undefined;
}

/** The eye outlines of every frame of a clip, searched by the first ComfyUI in `origins` that can (its Python, its MediaPipe
 *  port and the face model in its models/detection). Undefined when none can, the clip has no eyes, or the search fails. */
export async function findEyeOutlines(clip: string, origins: string[]): Promise<EyeOutlines | undefined> {
  const analysed = await analyzeMedia(origins, clip, ["face"], {width: 640, points: "eyes", smooth: 2}, {limitMs: EYE_SEARCH_LIMIT_MS}).catch(() => undefined);
  if (analysed) {
    const eyes = analysed.results.face.map(faces => faces.flatMap(face => face.points as EyeOutline[]));
    return eyes.some(frame => frame.length) ? {width: analysed.width, height: analysed.height, frames: analysed.frames, eyes} : undefined;
  }
  try {
    const found = await eyeSearcher(origins);
    if (!found) {
      console.warn(`[eye-detail] skipped: no ComfyUI on this computer has the MediaPipe face landmarker and ${FACE_MODEL}`);
      return undefined;
    }
    const {stdout} = await run(found.python, ["-s", SCRIPT, found.base, found.model, clip], {timeout: EYE_SEARCH_LIMIT_MS, maxBuffer: 256 * 1024 * 1024, windowsHide: true});
    const outlines = JSON.parse(stdout) as EyeOutlines;
    return outlines.eyes.some(frame => frame.length) ? outlines : undefined;
  } catch (error) {
    const e = error as {killed?: boolean; message?: string};
    console.warn(`[eye-detail] kept the clip without eye detail: ${e.killed ? `the eye search took longer than ${EYE_SEARCH_LIMIT_MS / 1000} s and was stopped` : String(e.message ?? error).split("\n").slice(-2).join(" ")}`);
    return undefined;
  }
}
