import { getBitmap } from "./bitmaps";
import type { Doc, Layer } from "./doc";
import { combine, editSelected, wandShape } from "./selection";

/**
 * Paint bucket: fill the region of similar colour under `at` on the active layer.
 * The region is found on the layer itself (not the merged picture), stays inside an active selection,
 * and uses the same tolerance and "connected only" setting as the magic wand.
 * Returns the new pixel bitmap key for the layer, or null when the layer cannot be painted.
 */
export function bucketFill(doc: Doc, layer: Layer, at: { x: number; y: number }, color: string, tolerance: number, contiguous = true): string | null {
  if (layer.kind === "adjust" || layer.smartObject || layer.locks?.paint) return null;
  const source = getBitmap(layer.src);
  if (!source) return null;
  const region = wandShape(doc, at, tolerance, { contiguous, onlyLayer: layer.id });
  const selection = combine(doc, region, doc.selection ? "intersect" : "replace");
  return editSelected({ ...doc, selection }, layer, { kind: "fill", color }, source)?.key ?? null;
}
