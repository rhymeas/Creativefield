/* Head pass for models whose small faces come out flat (manifest `faceRefine: "head"`, Ideogram 4.6; user 2026-12-10:
   "face resolution and details fall flat on 832 x 1248").

   Each confirmed small face (face-eye-refine.ts finds them) is cut out as its head square, scaled to 2048 px and
   redrawn by the model's own edit graph, then scaled back. Only the fine light detail of the redraw is kept: colour,
   light and everything coarser come from the original (headDetailTransfer), so eye colour, skin tone and exposure
   cannot move. A full paste of the redraw turned dark eyes blue and lit the face differently (head trial 2026-12-10).

   The check is its own: the H3 eye check (faceRedrawCheck) is tuned for sharpening a face that already has detail and
   read this pass as "no detail" and "changed face" although the eyes, lids and mouth visibly gained drawing.
   - aligned: correlation of the 1.5-6 px band of original and redraw inside the face core. The kept redraw measured
     0.99; the same redraw moved by 3 px 0.61, by 6 px -0.03 (a moved face would draw double contours).
   - gain: energy of the 0.6-2 px band, redraw over original. The kept redraws measured 1.21 and 1.34. */
import sharp from "sharp";
import template from "../native-workflows/ideogram46-edit/template.api.json";
import lightTemplate from "../native-workflows/ideogram46-slim-edit/template.api.json";
import type { ApiGraph } from "../src/workflow/build";
import { bypassImageNode } from "../src/capabilities/size-blend";
import { removeNode } from "../src/capabilities/graph-prune";

export const HEAD_SIDE = 2048;
export const HEAD_STEPS = 12;
export const HEAD_GUARD = { minAligned: 0.8, minGain: 1.15 };
/** Detail finer than this many pixels (of the head square in the picture) comes from the redraw. */
/* Detail finer than 3 px comes from the redraw: on a small, soft face (football player, about 110 px) this is the look
   the user liked; 1.5 px lost most of it. On a large, already sharp face 3 px only changed the iris (Lisbon still), so
   such faces are left alone (HEAD_MAX_FACE_PX) instead of thinning the detail for everyone (user 2026-12-10). */
export const HEAD_DETAIL_SIGMA = 3;
/** A face this large (longest side, picture pixels) is already drawn sharply by the model; the head pass leaves it alone. */
export const HEAD_MAX_FACE_PX = 240;
export const HEAD_PROMPT =
  "Same photo of the same person: keep the exact eye colour, skin tone, head pose, expression, hair, lighting and colours. Render the face in full natural photographic detail: sharp eyes with clear irises and catchlights, natural skin texture, defined eyebrows and individual hair strands. Change nothing else.";
export const HEAD_OUTPUT_NODE = "18";

const graph = template as unknown as ApiGraph;
const lightGraph = lightTemplate as unknown as ApiGraph;
/** The model files the redraw needs on a worker (from the edit pack, so a model update changes data only). */
export const HEAD_MODELS = {
  unet: String((graph["1"].inputs as Record<string, unknown>).unet_name),
  clip: String((graph["2"].inputs as Record<string, unknown>).clip_name),
};
/** "head-light" (Ideogram 4.6 CreativeField Slim; the mode id keeps its old name): the Slim edit pack redraws the heads, so a Slim picture never loads the 8B reader. */
export const HEAD_LIGHT_LOADER = { node: String(lightGraph["1"].class_type), unet: String((lightGraph["1"].inputs as Record<string, unknown>).unet_name) };

/** The edit pack's graph with one source picture, no references, no prompt rewrite and no snapback (the paste
 *  below decides what is kept). */
export function buildHeadPassGraph(imageName: string, prefix: string, seed = 42, steps = HEAD_STEPS, light = false): ApiGraph {
  const g = structuredClone(light ? lightGraph : graph) as Record<string, { class_type: string; inputs: Record<string, unknown> }>;
  const missing = (value: unknown) => Array.isArray(value) && typeof value[0] === "string" && !(value[0] in g);
  for (const [id, node] of Object.entries(g)) if (node.class_type === "LoadImage" && id !== "55") delete g[id];
  // Remove the reference slots first, then every node left pointing at a removed one (the reference resizers).
  for (let changed = true; changed;) {
    changed = false;
    for (const node of Object.values(g)) for (const [key, value] of Object.entries(node.inputs))
      if (key.startsWith("images.") && missing(value)) { delete node.inputs[key]; changed = true; }
    for (const [id, node] of Object.entries(g)) if (Object.values(node.inputs).some(missing)) { delete g[id]; changed = true; }
  }
  if (light) {
    g["9"].inputs.text = HEAD_PROMPT;
    // The head prompt is fixed and complete: the Slim pack's writer for short prompts stays out.
    removeNode(g as unknown as ApiGraph, "7");
  }
  else {
    delete g["7"];
    g["8"].inputs.on_true = ["5", 0];
    g["5"].inputs.value = HEAD_PROMPT;
    g["6"].inputs.value = false;
  }
  // The head square is cut from the finished picture at full size: the edit's sharpening of small sources stays out.
  bypassImageNode(g as unknown as ApiGraph, "96");
  g["55"].inputs.image = imageName;
  g["54"].inputs["resize_type.megapixels"] = (HEAD_SIDE * HEAD_SIDE) / 1_000_000;
  g["15"].inputs.steps = steps;
  g["11"].inputs.noise_seed = seed;
  g["18"].inputs.images = ["14", 0];
  g["18"].inputs.filename_prefix = prefix;
  return g as unknown as ApiGraph;
}

const coreMask = (side: number) => (x: number, y: number) => Math.hypot((x - side / 2) / (side / 2), (y - side / 2) / (side / 2)) <= 0.55;
const luma = (raw: Uint8Array, side: number) => {
  const y = Buffer.alloc(side * side);
  for (let i = 0; i < y.length; i++) y[i] = Math.round(0.299 * raw[i * 3] + 0.587 * raw[i * 3 + 1] + 0.114 * raw[i * 3 + 2]);
  return y;
};
async function band(y: Buffer, side: number, fine: number, coarse: number): Promise<Float64Array> {
  const raw = { raw: { width: side, height: side, channels: 1 as const } };
  const [a, b] = await Promise.all([sharp(y, raw).blur(fine).raw().toBuffer(), sharp(y, raw).blur(coarse).raw().toBuffer()]);
  return Float64Array.from(a, (v, i) => v - b[i]);
}

export type HeadCheck = { aligned: number; gain: number; verdict: "kept" | "moved" | "no_detail" };

/** Whether the redraw (scaled back to the head square) lies on the original and adds fine detail. */
export async function headPassCheck(origRaw: Uint8Array, refRaw: Uint8Array, side: number): Promise<HeadCheck> {
  const yo = luma(origRaw, side), yr = luma(refRaw, side), core = coreMask(side);
  const [om, rm, of, rf] = await Promise.all([band(yo, side, 1.5, 6), band(yr, side, 1.5, 6), band(yo, side, 0.6, 2), band(yr, side, 0.6, 2)]);
  let ab = 0, aa = 0, bb = 0, eo = 0, er = 0;
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    if (!core(x, y)) continue;
    const i = y * side + x;
    ab += om[i] * rm[i]; aa += om[i] ** 2; bb += rm[i] ** 2; eo += of[i] ** 2; er += rf[i] ** 2;
  }
  const aligned = Math.round((aa && bb ? ab / Math.sqrt(aa * bb) : 0) * 100) / 100;
  const gain = Math.round((eo ? Math.sqrt(er / eo) : 1) * 100) / 100;
  const verdict = aligned < HEAD_GUARD.minAligned ? "moved" : gain < HEAD_GUARD.minGain ? "no_detail" : "kept";
  return { aligned, gain, verdict };
}

/** Original colour and light plus the redraw's fine light detail, feathered into the picture at the square's edge. */
export async function headDetailTransfer(origRaw: Uint8Array, refRaw: Uint8Array, side: number, sigma = HEAD_DETAIL_SIGMA): Promise<Buffer> {
  const raw = { raw: { width: side, height: side, channels: 3 as const } };
  const [origLow, refLow] = await Promise.all([
    sharp(Buffer.from(origRaw), raw).blur(sigma).raw().toBuffer(),
    sharp(Buffer.from(refRaw), raw).blur(sigma).raw().toBuffer(),
  ]);
  const out = Buffer.alloc(side * side * 3), half = side / 2;
  const Y = (b: Uint8Array, i: number) => 0.299 * b[i] + 0.587 * b[i + 1] + 0.114 * b[i + 2];
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const i = (y * side + x) * 3, d = Math.hypot((x - half) / half, (y - half) / half);
    const t = Math.max(0, Math.min(1, (d - 0.55) / 0.37)), alpha = d <= 0.55 ? 1 : d >= 0.92 ? 0 : 1 - t * t * (3 - 2 * t);
    const detail = Y(refRaw, i) - Y(refLow, i);
    for (let c = 0; c < 3; c++) {
      const v = Math.max(0, Math.min(255, origLow[i + c] + detail));
      out[i + c] = Math.round(origRaw[i + c] * (1 - alpha) + v * alpha);
    }
  }
  return out;
}
