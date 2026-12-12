/* Whole-layer pixel operations of the FotoField Layers menu. Each reads the layer at document size and returns a new
   canvas, or a sentence saying why it could not; ImageEditor puts the result in as one undo step. */
import {blankCanvas,getBitmap,loadBitmap} from "./bitmaps";
import {layerCanvas,renderDoc} from "./render";
import type {Doc,Layer} from "./doc";
import {recolorPartOklab} from "../oklab";
import {makeSeamlessTile} from "../seamless-tile";
import {decomposeImageToCanvases,type DecomposeRunner,type DecomposedLayers} from "../layer-decompose-dom";

function layerPixels(doc: Doc, layer: Layer): ImageData | string {
  const pixels = layerCanvas(doc, layer);
  if (!pixels) return "The selected layer is not loaded yet.";
  return pixels.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, doc.width, doc.height);
}

function toCanvas(rgba: ArrayLike<number>, width: number, height: number): HTMLCanvasElement {
  const out = blankCanvas(width, height);
  out.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
  return out;
}

/** Instant OKLab recolour of the selection (or of the layer's own shape), keeping shading and glossy highlights. */
export function recolorLayer(doc: Doc, layer: Layer, color: string): HTMLCanvasElement | string {
  const data = layerPixels(doc, layer);
  if (typeof data === "string") return data;
  const mask = new Uint8Array(doc.width * doc.height);
  if (doc.selection) {
    const selection = getBitmap(doc.selection);
    if (!selection) return "The selection is not loaded yet.";
    const context = blankCanvas(doc.width, doc.height).getContext("2d", { willReadFrequently: true })!;
    context.drawImage(selection, 0, 0, doc.width, doc.height);
    const alpha = context.getImageData(0, 0, doc.width, doc.height).data;
    for (let i = 0; i < mask.length; i++) mask[i] = alpha[i * 4 + 3];
  } else {
    for (let i = 0; i < mask.length; i++) mask[i] = data.data[i * 4 + 3];
  }
  return toCanvas(recolorPartOklab(data.data, mask, doc.width, doc.height, color), doc.width, doc.height);
}

/** Quilt the layer into a seamlessly tileable texture (half-offset plus minimum-error seam cuts). */
export function seamlessTileLayer(doc: Doc, layer: Layer): HTMLCanvasElement | string {
  const data = layerPixels(doc, layer);
  if (typeof data === "string") return data;
  return toCanvas(makeSeamlessTile(data.data, doc.width, doc.height), doc.width, doc.height);
}

/** The picture as Decompose sees it: every visible layer on the background, without the selection outline. */
export function flatDoc(doc: Doc): HTMLCanvasElement {
  const flat = blankCanvas(doc.width, doc.height);
  renderDoc(flat.getContext("2d")!, { ...doc, selection: null }, { background: true });
  return flat;
}

/** Split the flattened picture into Clean plate, Foreground cutout and, when it has any, Text / graphics. `sourceId`
 *  is that picture already stored (asked ahead, decompose-ahead.ts). */
export async function decomposeDoc(doc: Doc, assetUrl: (assetId: string) => string, runner: Omit<DecomposeRunner, "loadRgba">, sourceId?: string): Promise<DecomposedLayers> {
  return decomposeImageToCanvases(flatDoc(doc), {
    ...runner,
    loadRgba: async (assetId, width, height) => {
      const { bitmap } = await loadBitmap(assetUrl(assetId));
      const context = blankCanvas(width, height).getContext("2d")!;
      context.drawImage(bitmap, 0, 0, width, height);
      return new Uint8ClampedArray(context.getImageData(0, 0, width, height).data);
    },
  }, sourceId ? { sourceId } : {});
}
