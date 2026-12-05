/* FotoField's round trip with the Canvas board and its iterations as layers (user request 2026-12-04).
   A Canvas picture with iterations opens as one layer per step, oldest at the bottom; the steps that lead to the
   opened picture are shown, newer and side versions are hidden layers. The document has the opened picture's size,
   so "Save & back to canvas" (replace or copy) saves what it saved before: the opened picture plus the edits. */

import {assetUrl} from "../../team/api";
import type {IterationLayer} from "../../team/canvas/iterations";
import {referenceEditFor} from "../../team/reference-return";
import {blankCanvas, loadBitmap, type Bitmap} from "./bitmaps";
import {emptyDoc, imageLayer, MAX_SIDE, type Doc} from "./doc";

export {cancelReferenceEdit, finishReferenceEdit, referenceEditFor} from "../../team/reference-return";

/** A step whose picture loaded: its bitmap key (`src`), natural size and, for the opened step, whether it has see-through pixels. */
export type LoadedStep = {step: IterationLayer; src: string; w: number; h: number; transparent?: boolean};

/** The layer stack for loaded steps, or undefined without the opened one. Each step is fitted inside the opened
 *  picture's frame. Below a see-through opened picture (a cutout) the older steps are hidden, so the picture still
 *  looks and saves as it did. Pure. */
export function iterationDoc(loaded: readonly LoadedStep[]): Doc | undefined {
  const openedAt = loaded.findIndex((l) => l.step.opened);
  const opened = loaded[openedAt];
  if (!opened) return undefined;
  const k = Math.min(1, MAX_SIDE / Math.max(opened.w, opened.h));
  const doc = emptyDoc(Math.round(opened.w * k), Math.round(opened.h * k));
  const layers = loaded.map((l, index) => ({
    ...imageLayer(doc, l.step.name, l.src, l.w, l.h, Math.min(doc.width / l.w, doc.height / l.h)),
    visible: l.step.visible && !(opened.transparent && index < openedAt),
  }));
  return {...doc, layers, selectedId: layers[openedAt].id};
}

/** Whether a picture has see-through pixels (sampled small; a cutout's background shows at any size). */
function seeThrough(bitmap: Bitmap): boolean {
  try {
    const canvas = blankCanvas(96, 96), context = canvas.getContext("2d", {willReadFrequently: true})!;
    context.drawImage(bitmap, 0, 0, 96, 96);
    const pixels = context.getImageData(0, 0, 96, 96).data;
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 250) return true;
  } catch { /* an unreadable picture counts as solid */ }
  return false;
}

/** The iteration stack for the picture FotoField opens, when it came from a Canvas picture with iterations.
 *  A step that fails to load is left out; undefined (open the picture alone) when the opened one fails. */
export async function openIterationStack(workspaceId: string, assetId: string): Promise<Doc | undefined> {
  const ticket = referenceEditFor(workspaceId, assetId);
  const steps = ticket?.kind === "canvas" ? ticket.layers : undefined;
  if (!steps?.some((step) => step.opened && step.assetId === assetId)) return undefined;
  const loaded = await Promise.all(steps.map(async (step): Promise<LoadedStep | undefined> => {
    try {
      const src = assetUrl(workspaceId, step.assetId), {bitmap, w, h} = await loadBitmap(src);
      return {step, src, w, h, ...(step.opened ? {transparent: seeThrough(bitmap)} : {})};
    } catch { return undefined; }
  }));
  return iterationDoc(loaded.filter((l): l is LoadedStep => !!l));
}
