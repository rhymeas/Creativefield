import { mkdtemp, rmdir, unlink } from "node:fs/promises";
import { confirmFaces, sidecarFaceScores } from "./face-confirm";
import { sam3AllMatches } from "../src/capabilities/sam3-words";
import { dirname, join } from "node:path";
import type { Pool } from "pg";
import sharp from "sharp";
import type { ApiGraph } from "../src/workflow/build";
import type { FaceRefineMode } from "../src/capabilities/types";
import { HEAD_LIGHT_LOADER, HEAD_MAX_FACE_PX, HEAD_MODELS, HEAD_OUTPUT_NODE, HEAD_SIDE, buildHeadPassGraph, headDetailTransfer, headPassCheck, type HeadCheck } from "./face-head-pass";

export const EYE_REFINE_SIGMAS = "0.62, 0.39, 0.16, 0";
export const EYE_REFINE_PROMPT =
  "Optical deblur restoration of Picture 1. Preserve the exact original eye color and iris pigment, natural bare eyelashes, eyebrow shape, skin tone, and expression. Remove only blur and low-resolution softness with crisp natural camera focus.";

export const MAX_FACES_PER_IMAGE = 4;
export const MIN_FACE_PX = 24;
export const MAX_SMALL_FACE_PX = 480;
export const MAX_SMALL_FACE_HEIGHT_SHARE = 0.42;

const SAM3_CHECKPOINT = "sam3.1_multiplex_fp16.safetensors";
const H3_UNET = "minimax_h3_image_pruned_int8_convrot.safetensors";
const H3_CLIP = "qwen3vl_32b_minimax_h3_int4hybrid_convrot.safetensors";
const H3_VAE = "minimax_h3_image_vae_fp16.safetensors";

const SAM_DETECT_TIMEOUT_MS = 30_000;
const H3_REFINE_TIMEOUT_MS = 60_000;
const WORKER_CAPABILITY_TTL_MS = 5 * 60_000;

export type FaceBox = { x: number; y: number; w: number; h: number };
export type FaceRoi = { x: number; y: number; s: number };

export type FaceEyeRefineRecord = {
  applied: boolean;
  facesDetected?: number;
  facesRefined?: number;
  reason?: string;
  /** Per redrawn face: how much finer detail H3 added and how far the face's colour and brightness moved. */
  checks?: Array<FaceRedrawCheck | HeadCheck>;
};

/** A redraw is pasted back only when it adds real fine detail and keeps the face (user 2026-12-03: a sharp 4 MP
 *  portrait came back with brown eyes turned blue-grey and opened wider; that redraw had detail gain 1.01 and eye
 *  drift 52, a faithful sharpening of the same face measures about 11; a no-gain redraw at 8 MP measured 22.6). */
export const FACE_REDRAW_GUARD = { minDetailGain: 1.2, maxDrift: 16 };
export type FaceRedrawCheck = { gain: number; drift: number; verdict: "kept" | "no_detail" | "changed_face" };

/**
 * Detail gain: fine-detail energy (luma minus its blur at about 1.5 px) of the redraw over the original's, inside the
 * face core. Drift: the 99.9th percentile of the distance between both pictures blurred at about 2 px (luma plus
 * doubled chroma), inside the face core, so a changed iris or eye shape counts even when the rest of the face matches.
 */
export async function faceRedrawCheck(origRaw: Uint8Array, refRaw: Uint8Array, side: number): Promise<FaceRedrawCheck> {
  const blur = (raw: Uint8Array, channels: 1 | 3, sigma: number) =>
    sharp(Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength), { raw: { width: side, height: side, channels } }).blur(sigma).raw().toBuffer();
  const luma = (raw: Uint8Array) => {
    const y = new Uint8Array(side * side);
    for (let i = 0; i < y.length; i++) y[i] = Math.round(0.299 * raw[i * 3] + 0.587 * raw[i * 3 + 1] + 0.114 * raw[i * 3 + 2]);
    return y;
  };
  const fine = Math.max(1, side / 370), coarse = Math.max(1.5, side / 275);
  const yo = luma(origRaw), yr = luma(refRaw);
  const [lo, lr, co, cr] = await Promise.all([blur(yo, 1, fine), blur(yr, 1, fine), blur(origRaw, 3, coarse), blur(refRaw, 3, coarse)]);
  let eo = 0, er = 0;
  const distances: number[] = [];
  const half = side / 2;
  for (let py = 0; py < side; py++) {
    for (let px = 0; px < side; px++) {
      const r = Math.hypot((px - half) / half, (py - half) / half), i = py * side + px;
      if (r < 0.55) { eo += Math.abs(yo[i] - lo[i]); er += Math.abs(yr[i] - lr[i]); }
      if (r < 0.45) {
        const j = i * 3, dr = co[j] - cr[j], dg = co[j + 1] - cr[j + 1], db = co[j + 2] - cr[j + 2];
        const dy = 0.299 * dr + 0.587 * dg + 0.114 * db, dcb = -0.168736 * dr - 0.331264 * dg + 0.5 * db, dcr = 0.5 * dr - 0.418688 * dg - 0.081312 * db;
        distances.push(Math.hypot(dy, 2 * dcb, 2 * dcr));
      }
    }
  }
  distances.sort((a, b) => a - b);
  const gain = eo > 1e-6 ? er / eo : er > 0.5 ? Number.POSITIVE_INFINITY : 1;
  const drift = distances.length ? distances[Math.min(distances.length - 1, Math.floor(distances.length * 0.999))] : 0;
  const verdict = drift > FACE_REDRAW_GUARD.maxDrift ? "changed_face" : gain < FACE_REDRAW_GUARD.minDetailGain ? "no_detail" : "kept";
  return { gain: Math.round(gain * 100) / 100, drift: Math.round(drift * 10) / 10, verdict };
}

type CachedSupport = { ok: boolean; at: number };
const workerSupportCache = new Map<string, CachedSupport>();

/** Clears the cached worker model availability check (mainly for tests). */
export function clearWorkerRefineCache(): void {
  workerSupportCache.clear();
}

/** Whether an image output is eligible for automatic small-face / eye refinement. */
export function shouldRefineImageOutput(opts: {
  capabilityId?: string;
  width: number;
  height: number;
  hasAlpha?: boolean;
  /** The model's manifest field `faceRefine`; models without it are never refined. */
  faceRefine?: FaceRefineMode;
  env?: NodeJS.ProcessEnv;
}): boolean {
  const env = opts.env ?? process.env;
  if (env.CREATIVEFIELD_FACE_EYE_REFINE === "0" || !opts.faceRefine) return false;
  if (opts.hasAlpha) return false;
  if (!(opts.width >= 512) || !(opts.height >= 512)) return false;
  if (opts.capabilityId && /(cutout|mask|depth|pose|matte|alpha|segment)/i.test(opts.capabilityId)) return false;
  return true;
}

/** True when a detected face is small enough to suffer from VAE/latent quantization blur. */
export function isSmallFaceBox(box: FaceBox, imageW: number, imageH: number): boolean {
  const longest = Math.max(box.w, box.h);
  return longest >= MIN_FACE_PX && longest < MAX_SMALL_FACE_PX && imageH > 0 && box.h / imageH < MAX_SMALL_FACE_HEIGHT_SHARE && imageW > 0;
}

/** Splits a grayscale SAM3 mask into individual connected face bounding boxes mapped to source pixel coords. */
export function extractFaceBoxesFromMask(
  rawGray: Uint8Array,
  maskW: number,
  maskH: number,
  srcW: number,
  srcH: number,
  maxFaces = MAX_FACES_PER_IMAGE,
): FaceBox[] {
  if (maskW <= 0 || maskH <= 0 || srcW <= 0 || srcH <= 0 || rawGray.length < maskW * maskH) return [];
  const total = maskW * maskH;
  const visited = new Uint8Array(total);
  const scaleX = srcW / maskW;
  const scaleY = srcH / maskH;
  const components: Array<{ area: number; box: FaceBox }> = [];

  for (let start = 0; start < total; start++) {
    if (visited[start] || rawGray[start] <= 128) continue;
    visited[start] = 1;
    const stack = [start];
    let minX = maskW, minY = maskH, maxX = -1, maxY = -1, area = 0;
    while (stack.length > 0) {
      const idx = stack.pop()!;
      const x = idx % maskW;
      const y = (idx - x) / maskW;
      area++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      if (x > 0 && !visited[idx - 1] && rawGray[idx - 1] > 128) { visited[idx - 1] = 1; stack.push(idx - 1); }
      if (x + 1 < maskW && !visited[idx + 1] && rawGray[idx + 1] > 128) { visited[idx + 1] = 1; stack.push(idx + 1); }
      if (y > 0 && !visited[idx - maskW] && rawGray[idx - maskW] > 128) { visited[idx - maskW] = 1; stack.push(idx - maskW); }
      if (y + 1 < maskH && !visited[idx + maskW] && rawGray[idx + maskW] > 128) { visited[idx + maskW] = 1; stack.push(idx + maskW); }
    }
    const mw = maxX - minX + 1;
    const mh = maxY - minY + 1;
    if (area < 8 || mw < 6 || mh < 6) continue;
    const x = Math.max(0, Math.round(minX * scaleX));
    const y = Math.max(0, Math.round(minY * scaleY));
    const w = Math.min(srcW - x, Math.round(mw * scaleX));
    const h = Math.min(srcH - y, Math.round(mh * scaleY));
    if (w > 0 && h > 0) components.push({ area: w * h, box: { x, y, w, h } });
  }

  components.sort((a, b) => b.area - a.area);
  return components.slice(0, maxFaces).map(c => c.box);
}

/** Computes a square ROI (2.2x face longest axis) centered on the face and clamped inside image bounds. */
export function computeFaceRoi(box: FaceBox, imageW: number, imageH: number): FaceRoi {
  const s = Math.max(1, Math.min(Math.round(Math.max(box.w, box.h) * 2.2), imageW, imageH));
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const x = Math.max(0, Math.min(imageW - s, Math.round(cx - s / 2)));
  const y = Math.max(0, Math.min(imageH - s, Math.round(cy - s / 2)));
  return { x, y, s };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Combines border-ring tone/contrast matching, BT.601 YCbCr chroma lock (keeping original low-frequency
 * iris pigment and skin hue while taking refined H3 luminance sharpness), and smooth elliptical feathering.
 */
export function blendChromaLockedRoi(
  origRaw: Uint8Array,
  refRaw: Uint8Array,
  origLow: Uint8Array,
  refLow: Uint8Array,
  side: number,
): Buffer {
  const len = side * side * 3;
  const blended = Buffer.alloc(len);
  const half = side / 2;
  const sumO = [0, 0, 0];
  const sumR = [0, 0, 0];
  let count = 0;

  for (let py = 0; py < side; py++) {
    for (let px = 0; px < side; px++) {
      const r = Math.hypot((px - half) / half, (py - half) / half);
      if (r >= 0.70 && r <= 0.92) {
        const idx = (py * side + px) * 3;
        sumO[0] += origRaw[idx]; sumO[1] += origRaw[idx + 1]; sumO[2] += origRaw[idx + 2];
        sumR[0] += refRaw[idx];  sumR[1] += refRaw[idx + 1];  sumR[2] += refRaw[idx + 2];
        count++;
      }
    }
  }
  const mO = sumO.map(v => v / Math.max(1, count));
  const mR = sumR.map(v => v / Math.max(1, count));

  const varO = [0, 0, 0];
  const varR = [0, 0, 0];
  for (let py = 0; py < side; py++) {
    for (let px = 0; px < side; px++) {
      const r = Math.hypot((px - half) / half, (py - half) / half);
      if (r >= 0.70 && r <= 0.92) {
        const idx = (py * side + px) * 3;
        for (let c = 0; c < 3; c++) {
          varO[c] += (origRaw[idx + c] - mO[c]) ** 2;
          varR[c] += (refRaw[idx + c] - mR[c]) ** 2;
        }
      }
    }
  }
  const gains = [0, 1, 2].map(c => {
    const sO = Math.sqrt(varO[c] / Math.max(1, count));
    const sR = Math.sqrt(varR[c] / Math.max(1, count));
    return Math.max(0.85, Math.min(1.15, sR > 1e-3 ? sO / sR : 1));
  });

  for (let py = 0; py < side; py++) {
    for (let px = 0; px < side; px++) {
      const r = Math.hypot((px - half) / half, (py - half) / half);
      const alpha = r <= 0.55 ? 1 : r >= 0.92 ? 0 : 1 - smoothstep(0.55, 0.92, r);
      const idx = (py * side + px) * 3;
      if (alpha <= 0) {
        blended[idx] = origRaw[idx];
        blended[idx + 1] = origRaw[idx + 1];
        blended[idx + 2] = origRaw[idx + 2];
        continue;
      }

      const rR = refRaw[idx], rG = refRaw[idx + 1], rB = refRaw[idx + 2];
      const mr = Math.max(0, Math.min(255, mO[0] + (rR - mR[0]) * gains[0]));
      const mg = Math.max(0, Math.min(255, mO[1] + (rG - mR[1]) * gains[1]));
      const mb = Math.max(0, Math.min(255, mO[2] + (rB - mR[2]) * gains[2]));

      const yM = 0.299 * mr + 0.587 * mg + 0.114 * mb;
      const cbRef = -0.168736 * rR - 0.331264 * rG + 0.5 * rB;
      const crRef = 0.5 * rR - 0.418688 * rG - 0.081312 * rB;

      const olr = origLow[idx], olg = origLow[idx + 1], olb = origLow[idx + 2];
      const cbOL = -0.168736 * olr - 0.331264 * olg + 0.5 * olb;
      const crOL = 0.5 * olr - 0.418688 * olg - 0.081312 * olb;

      const rlr = refLow[idx], rlg = refLow[idx + 1], rlb = refLow[idx + 2];
      const cbRL = -0.168736 * rlr - 0.331264 * rlg + 0.5 * rlb;
      const crRL = 0.5 * rlr - 0.418688 * rlg - 0.081312 * rlb;

      const cb = cbOL + (cbRef - cbRL);
      const cr = crOL + (crRef - crRL);

      const crR = Math.max(0, Math.min(255, yM + 1.402 * cr));
      const crG = Math.max(0, Math.min(255, yM - 0.344136 * cb - 0.714136 * cr));
      const crB = Math.max(0, Math.min(255, yM + 1.772 * cb));

      blended[idx] = Math.round(origRaw[idx] * (1 - alpha) + crR * alpha);
      blended[idx + 1] = Math.round(origRaw[idx + 1] * (1 - alpha) + crG * alpha);
      blended[idx + 2] = Math.round(origRaw[idx + 2] * (1 - alpha) + crB * alpha);
    }
  }

  return blended;
}

export function buildSamFaceDetectGraph(imageName: string, prefix: string): ApiGraph {
  return {
    "1": { class_type: "LoadImage", inputs: { image: imageName } },
    "2": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: SAM3_CHECKPOINT } },
    "3": { class_type: "CLIPTextEncode", inputs: { clip: ["2", 1], text: sam3AllMatches("face", 16) } },
    "4": {
      class_type: "SAM3_Detect",
      inputs: {
        model: ["2", 0],
        image: ["1", 0],
        conditioning: ["3", 0],
        threshold: 0.25,
        refine_iterations: 2,
        individual_masks: false,
      },
    },
    "5": { class_type: "MaskToImage", inputs: { mask: ["4", 0] } },
    "6": { class_type: "SaveImage", inputs: { images: ["5", 0], filename_prefix: prefix } },
  };
}

/** The eye redraw loads H3 Image's picture network as the app's H3 Image graphs do: at 4 bits through CreativeField Slim
 *  (CreativeFieldSlimH3Image, LATER-3744), so the worker holds one copy of it. A worker without the pack loads the int8 file. */
export function buildH3EyeRefineGraph(imageName: string, prefix: string, seed = 42, slim = true): ApiGraph {
  return {
    "1": { class_type: "LoadImage", inputs: { image: imageName } },
    "2": slim
      ? { class_type: "CreativeFieldSlimH3Image", inputs: { unet_name: H3_UNET } }
      : { class_type: "UNETLoader", inputs: { unet_name: H3_UNET, weight_dtype: "default" } },
    "3": { class_type: "CLIPLoader", inputs: { clip_name: H3_CLIP, type: "minimax", device: "default" } },
    "4": { class_type: "VAELoader", inputs: { vae_name: H3_VAE } },
    "5": { class_type: "VAEEncode", inputs: { pixels: ["1", 0], vae: ["4", 0] } },
    "6": {
      class_type: "MiniMaxH3ImageConditioning",
      inputs: {
        clip: ["3", 0],
        vae: ["4", 0],
        prompt: EYE_REFINE_PROMPT,
        width: 1024,
        height: 1024,
        "images.image_1": ["1", 0],
      },
    },
    "7": { class_type: "ConditioningZeroOut", inputs: { conditioning: ["6", 0] } },
    "8": { class_type: "ManualSigmas", inputs: { sigmas: EYE_REFINE_SIGMAS } },
    "9": { class_type: "SamplerLCM", inputs: { s_noise: 0.95, s_noise_end: 0.95, noise_clip_std: 0 } },
    "10": {
      class_type: "SamplerCustom",
      inputs: {
        model: ["2", 0],
        add_noise: true,
        noise_seed: seed,
        cfg: 1,
        positive: ["6", 0],
        negative: ["7", 0],
        sampler: ["9", 0],
        sigmas: ["8", 0],
        latent_image: ["5", 0],
      },
    },
    "11": { class_type: "VAEDecode", inputs: { samples: ["10", 0], vae: ["4", 0] } },
    "12": {
      class_type: "SaveImageAdvanced",
      inputs: {
        images: ["11", 0],
        filename_prefix: prefix,
        format: "png",
        "format.bit_depth": "8-bit",
        "format.input_color_space": "sRGB",
      },
    },
  };
}

export type WorkerRow = { id: string; origin: string; api_prefix: string };

const workerBase = (worker: WorkerRow) => `${worker.origin.replace(/\/$/, "")}${worker.api_prefix.replace(/\/$/, "")}`;

/** The ComfyUI model folders a loader's file field reads from (GET /models/<folder> lists the files really there). */
const MODEL_FOLDERS: Record<string, string[]> = { ckpt_name: ["checkpoints"], unet_name: ["diffusion_models", "unet"], clip_name: ["text_encoders", "clip"] };
/** Model files a worker must list: [loader class, its file field, file name]. */
export type Need = Array<[string, string, string]>;
const EYES_NEED: Need = [["CheckpointLoaderSimple", "ckpt_name", SAM3_CHECKPOINT], ["UNETLoader", "unet_name", H3_UNET], ["CLIPLoader", "clip_name", H3_CLIP]];
const EYES_SLIM_NEED: Need = [["CheckpointLoaderSimple", "ckpt_name", SAM3_CHECKPOINT], ["CreativeFieldSlimH3Image", "unet_name", H3_UNET], ["CLIPLoader", "clip_name", H3_CLIP]];
const DETECT_NEED: Need = [["CheckpointLoaderSimple", "ckpt_name", SAM3_CHECKPOINT]];
const HEAD_NEED: Need = [["UNETLoader", "unet_name", HEAD_MODELS.unet], ["CLIPLoader", "clip_name", HEAD_MODELS.clip]];
const HEAD_LIGHT_NEED: Need = [[HEAD_LIGHT_LOADER.node, "unet_name", HEAD_LIGHT_LOADER.unet]];

export async function hasModels(fetchImpl: typeof fetch, worker: WorkerRow, need: Need = EYES_NEED): Promise<boolean> {
  const base = workerBase(worker);
  const now = Date.now();
  const cacheKey = `${base} ${need.map(item => `${item[0]}:${item[2]}`).join(" ")}`;
  const cached = workerSupportCache.get(cacheKey);
  if (cached && now - cached.at < WORKER_CAPABILITY_TTL_MS) return cached.ok;

  const checkList = async (nodeClass: string, field: string, expected: string): Promise<boolean> => {
    const res = await fetchImpl(`${base}/object_info/${nodeClass}`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return false;
    const json = (await res.json()) as Record<string, any>;
    const list = json?.[nodeClass]?.input?.required?.[field]?.[0];
    if (!Array.isArray(list) || !list.includes(expected)) return false;
    /* A loader's choices are not proof the file is there: our own loaders (scripts/ideogram-slim) offer their default
       name when the folder is empty, so a Fibo picture's head pass went to the Fibo worker, which has no Ideogram file
       (2026-12-14). ComfyUI's model folder listing is; a worker without that listing keeps the old answer. */
    const folders = MODEL_FOLDERS[field];
    if (!folders) return true;
    let listed = false;
    for (const folder of folders) {
      const files = await fetchImpl(`${base}/models/${folder}`, { signal: AbortSignal.timeout(4000) }).then(r => r.ok ? r.json() : undefined).catch(() => undefined);
      if (!Array.isArray(files)) continue;
      listed = true;
      if (files.includes(expected)) return true;
    }
    return !listed;
  };

  let ok = false;
  try {
    ok = (await Promise.all(need.map(([nodeClass, field, file]) => checkList(nodeClass, field, file)))).every(Boolean);
  } catch {
    ok = false;
  }
  workerSupportCache.set(cacheKey, { ok, at: now });
  return ok;
}

async function findRefineWorker(
  pool: Pool,
  workspaceId: string,
  preferredWorkerId: string | null | undefined,
  fetchImpl: typeof fetch,
  need: Need = EYES_NEED,
): Promise<WorkerRow | undefined> {
  const rows = (
    await pool.query(
      "SELECT id, origin, api_prefix FROM workers WHERE workspace_id=$1 AND enabled AND kind='local' ORDER BY id",
      [workspaceId],
    )
  ).rows as WorkerRow[];
  if (!rows.length) return undefined;
  const ordered = preferredWorkerId
    ? [...rows.filter(w => w.id === preferredWorkerId), ...rows.filter(w => w.id !== preferredWorkerId)]
    : rows;
  for (const worker of ordered) {
    if (await hasModels(fetchImpl, worker, need)) return worker;
  }
  return undefined;
}

async function isWorkerIdle(fetchImpl: typeof fetch, base: string): Promise<boolean> {
  const res = await fetchImpl(`${base}/queue`, { signal: AbortSignal.timeout(4000) });
  if (!res.ok) return false;
  const q = (await res.json()) as { queue_running?: unknown[]; queue_pending?: unknown[] };
  return (q.queue_running?.length ?? 0) === 0 && (q.queue_pending?.length ?? 0) === 0;
}

async function uploadPng(fetchImpl: typeof fetch, base: string, buf: Buffer, name: string): Promise<void> {
  const form = new FormData();
  form.append("image", new Blob([new Uint8Array(buf)], { type: "image/png" }), name);
  form.append("overwrite", "true");
  const res = await fetchImpl(`${base}/upload/image`, { method: "POST", body: form, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Upload ${name} failed (${res.status})`);
}

async function runSingleOutputGraph(
  fetchImpl: typeof fetch,
  base: string,
  graph: ApiGraph,
  outputNodeId: string,
  timeoutMs: number,
): Promise<Buffer> {
  const res = await fetchImpl(`${base}/prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: graph }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Submit failed (${res.status})`);
  const { prompt_id: promptId } = (await res.json()) as { prompt_id: string };
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 400));
    const histRes = await fetchImpl(`${base}/history/${encodeURIComponent(promptId)}`, { signal: AbortSignal.timeout(8000) });
    if (!histRes.ok) continue;
    const hist = (await histRes.json()) as Record<string, any>;
    const entry = hist[promptId];
    if (!entry) continue;
    if (entry.status?.status_str === "error") {
      throw new Error(`Worker failed during eye refine (${JSON.stringify(entry.status?.messages?.at(-1) ?? "error").slice(0, 200)})`);
    }
    const img = entry.outputs?.[outputNodeId]?.images?.[0] as { filename: string; subfolder?: string; type?: string } | undefined;
    if (img?.filename) {
      const viewUrl = `${base}/view?${new URLSearchParams({ filename: img.filename, subfolder: img.subfolder ?? "", type: img.type ?? "output" })}`;
      const viewRes = await fetchImpl(viewUrl, { signal: AbortSignal.timeout(15_000) });
      if (!viewRes.ok) throw new Error(`View failed (${viewRes.status})`);
      return Buffer.from(await viewRes.arrayBuffer());
    }
  }

  // Per-job cancel only on stall/timeout (never global /interrupt).
  await fetchImpl(`${base}/queue`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ delete: [promptId] }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => undefined);
  throw new Error("eye_refine_timeout");
}

async function freeWorkerModels(fetchImpl: typeof fetch, base: string): Promise<void> {
  await fetchImpl(`${base}/free`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ unload_models: true, free_memory: true }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}

/**
 * Automatically sharpens small faces/eyes in a finished image (`D + ChromaLock`) without distorting identity or eye color.
 * Never throws: if skipped or an error occurs, returns `{ applied: false, reason }` so the original output is preserved.
 */
export async function withRefinedFaces<T>(
  deps: { pool: Pool; workspaceId: string; preferredWorkerId?: string | null; fetchImpl?: typeof fetch; seed?: number; faceScores?: (picture: Buffer) => Promise<number[] | undefined>;
    /** Fast next run (opt-in): the next run may already be on the redrawing worker; the redraw then queues behind it. */fastNextRun?: boolean;
    /** Called with the searching ComfyUI's address before the face search (face-refine-later.ts). */onSearch?: (origin: string) => void;
    /** Asked before the first redraw; false skips the redraw ("card_busy"): another run holds the card. */beforeRedraw?: () => Promise<boolean> },
  sourceFile: string,
  contentType: "image/png" | "image/jpeg" | "image/webp",
  meta: { capabilityId?: string; width: number; height: number; hasAlpha?: boolean; seed?: number; faceRefine?: FaceRefineMode },
  use: (file: string) => Promise<T>,
): Promise<{ faceEyeRefine: FaceEyeRefineRecord; result?: T }> {
  if (!shouldRefineImageOutput({ capabilityId: meta.capabilityId, width: meta.width, height: meta.height, hasAlpha: meta.hasAlpha, faceRefine: meta.faceRefine })) {
    return { faceEyeRefine: { applied: false, reason: "skipped_policy" } };
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  /* "head": SAM searches on its worker, the model's own worker redraws each head at 2048 px (face-head-pass.ts). */
  const light = meta.faceRefine === "head-light", head = meta.faceRefine === "head" || light;
  const totalBudgetMs = Math.max(15_000, Number(process.env.CREATIVEFIELD_EYE_REFINE_TIMEOUT_MS ?? (head ? 200_000 : 120_000)));
  const overallDeadline = Date.now() + totalBudgetMs;

  try {
    const slimWorker = head ? undefined : await findRefineWorker(deps.pool, deps.workspaceId, deps.preferredWorkerId, fetchImpl, EYES_SLIM_NEED);
    const worker = slimWorker ?? await findRefineWorker(deps.pool, deps.workspaceId, head ? undefined : deps.preferredWorkerId, fetchImpl, head ? DETECT_NEED : EYES_NEED);
    const redrawer = head ? await findRefineWorker(deps.pool, deps.workspaceId, deps.preferredWorkerId, fetchImpl, light ? HEAD_LIGHT_NEED : HEAD_NEED) : worker;
    if (!worker || !redrawer) return { faceEyeRefine: { applied: false, reason: "no_worker" } };
    const base = workerBase(worker), redrawBase = workerBase(redrawer);
    if (!(await isWorkerIdle(fetchImpl, base)) || (redrawBase !== base && !deps.fastNextRun && !(await isWorkerIdle(fetchImpl, redrawBase)))) {
      return { faceEyeRefine: { applied: false, reason: "worker_busy" } };
    }

    const detectBuf = await sharp(sourceFile)
      .resize({ width: 1024, height: 1024, fit: "inside", kernel: sharp.kernel.lanczos3 })
      .png()
      .toBuffer();
    const runTag = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const detectName = `cf-eye-detect-${runTag}.png`;
    await uploadPng(fetchImpl, base, detectBuf, detectName);

    deps.onSearch?.(worker.origin);
    const maskPng = await runSingleOutputGraph(
      fetchImpl,
      base,
      buildSamFaceDetectGraph(detectName, `ComfyField/eye-detect-${runTag}`),
      "6",
      Math.min(SAM_DETECT_TIMEOUT_MS, Math.max(5_000, overallDeadline - Date.now())),
    );
    const { data: maskGray, info: maskInfo } = await sharp(maskPng).greyscale().raw().toBuffer({ resolveWithObject: true });
    const allFaces = extractFaceBoxesFromMask(maskGray, maskInfo.width, maskInfo.height, meta.width, meta.height);
    const samSmall = allFaces.filter(box => isSmallFaceBox(box, meta.width, meta.height) && (!head || Math.max(box.w, box.h) < HEAD_MAX_FACE_PX));

    if (!samSmall.length) {
      return { faceEyeRefine: { applied: false, facesDetected: allFaces.length, facesRefined: 0, reason: "no_small_faces" } };
    }
    // SAM 3 also marks car doors, wheels and posters as "face": each box needs the face analyzer's word (face-confirm.ts).
    const origins = [...new Set(((await deps.pool.query("SELECT origin FROM workers WHERE workspace_id=$1 AND enabled AND kind='local'", [deps.workspaceId])).rows as Array<{ origin: string }>).map(w => w.origin))];
    const smallFaces = (await confirmFaces(sourceFile, samSmall, meta.width, meta.height, deps.faceScores ?? sidecarFaceScores(origins))) ?? samSmall;
    if (!smallFaces.length) {
      return { faceEyeRefine: { applied: false, facesDetected: allFaces.length, facesRefined: 0, reason: "no_confirmed_faces" } };
    }

    // Release SAM3 from VRAM/host memory before loading Qwen3-VL + H3 UNET (prevents HostBuffer slice errors).
    await freeWorkerModels(fetchImpl, base);
    if (deps.beforeRedraw && !(await deps.beforeRedraw())) {
      return { faceEyeRefine: { applied: false, facesDetected: allFaces.length, facesRefined: 0, reason: "card_busy" } };
    }

    const overlays: Array<{ input: Buffer; left: number; top: number }> = [];
    const checks: Array<FaceRedrawCheck | HeadCheck> = [];
    const baseSeed = typeof meta.seed === "number" && Number.isFinite(meta.seed) ? meta.seed : deps.seed ?? 42;

    for (let i = 0; i < smallFaces.length; i++) {
      const remaining = overallDeadline - Date.now();
      if (remaining < 10_000) break;
      const roi = computeFaceRoi(smallFaces[i], meta.width, meta.height);
      const origRaw = await sharp(sourceFile)
        .extract({ left: roi.x, top: roi.y, width: roi.s, height: roi.s })
        .removeAlpha()
        .raw()
        .toBuffer();
      const side = head ? HEAD_SIDE : 1024;
      const orig1024 = await sharp(origRaw, { raw: { width: roi.s, height: roi.s, channels: 3 } })
        .resize(side, side, { kernel: sharp.kernel.lanczos3 })
        .png()
        .toBuffer();

      const roiName = `cf-eye-roi-${runTag}-${i}.png`;
      await uploadPng(fetchImpl, redrawBase, orig1024, roiName);
      const prefix = `ComfyField/${head ? "head-pass" : "eye-refine"}-${runTag}-${i}`;
      const refined1024 = await runSingleOutputGraph(
        fetchImpl,
        redrawBase,
        head ? buildHeadPassGraph(roiName, prefix, baseSeed, undefined, light) : buildH3EyeRefineGraph(roiName, prefix, baseSeed, slimWorker !== undefined),
        head ? HEAD_OUTPUT_NODE : "12",
        head ? remaining : Math.min(H3_REFINE_TIMEOUT_MS, remaining),
      );

      const refRaw = await sharp(refined1024)
        .resize(roi.s, roi.s, { kernel: sharp.kernel.lanczos3 })
        .removeAlpha()
        .raw()
        .toBuffer();
      if (head) {
        const check = await headPassCheck(origRaw, refRaw, roi.s);
        checks.push(check);
        if (check.verdict !== "kept") continue;
        const patch = await sharp(await headDetailTransfer(origRaw, refRaw, roi.s), { raw: { width: roi.s, height: roi.s, channels: 3 } }).png().toBuffer();
        overlays.push({ input: patch, left: roi.x, top: roi.y });
        continue;
      }
      const check = await faceRedrawCheck(origRaw, refRaw, roi.s);
      checks.push(check);
      if (check.verdict !== "kept") continue;
      const [origLow, refLow] = await Promise.all([
        sharp(origRaw, { raw: { width: roi.s, height: roi.s, channels: 3 } }).blur(8).raw().toBuffer(),
        sharp(refRaw, { raw: { width: roi.s, height: roi.s, channels: 3 } }).blur(8).raw().toBuffer(),
      ]);

      const blendedRaw = blendChromaLockedRoi(origRaw, refRaw, origLow, refLow, roi.s);
      const patchPng = await sharp(blendedRaw, { raw: { width: roi.s, height: roi.s, channels: 3 } }).png().toBuffer();
      overlays.push({ input: patchPng, left: roi.x, top: roi.y });
    }

    if (!overlays.length) {
      /* Every redraw failed its check (the still stays as made), or time ran out before one finished. */
      const reason = checks.some(c => c.verdict === "changed_face" || c.verdict === "moved") ? "changed_face" : checks.length ? "no_detail" : "timeout";
      return { faceEyeRefine: { applied: false, facesDetected: allFaces.length, facesRefined: 0, reason, ...(checks.length ? { checks } : {}) } };
    }

    const folder = await mkdtemp(join(dirname(sourceFile), ".eye-refine-"));
    const ext = contentType === "image/jpeg" ? "jpg" : contentType === "image/webp" ? "webp" : "png";
    const outputPath = join(folder, `refined.${ext}`);
    try {
      const composited = sharp(sourceFile).composite(overlays);
      if (contentType === "image/jpeg") await composited.jpeg({ quality: 95 }).toFile(outputPath);
      else if (contentType === "image/webp") await composited.webp({ quality: 95 }).toFile(outputPath);
      else await composited.png().toFile(outputPath);

      const result = await use(outputPath);
      return {
        faceEyeRefine: { applied: true, facesDetected: allFaces.length, facesRefined: overlays.length, checks },
        result,
      };
    } finally {
      await unlink(outputPath).catch(() => {});
      await rmdir(folder).catch(() => {});
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[eye-refine] skipped (${message})`);
    return { faceEyeRefine: { applied: false, reason: message === "eye_refine_timeout" ? "timeout" : "error" } };
  }
}
