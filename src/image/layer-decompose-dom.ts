import { blankCanvas } from "./editor/bitmaps";

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error("Could not encode PNG."))), "image/png");
  });
}
import { prefillRemoval } from "./editor/remove-prefill";
import {
  cleanPlatePrompt,
  compositeCleanPlate,
  DECOMPOSE_FG_PROMPT,
  DECOMPOSE_MIN_COVERAGE,
  DECOMPOSE_TEXT_PROMPT,
  dilateMask,
  extractMaskedPixels,
  maskCoverage,
  subtractMask,
  unionMasks,
} from "./layer-decompose";

export type DecomposeRunner = {
  uploadPng: (canvas: HTMLCanvasElement, kind: "image" | "mask", name: string) => Promise<{ id: string }>;
  runSegment: (sourceAssetId: string, prompt: string) => Promise<string | null>;
  runCleanPlate: (prefilledAssetId: string, prompt: string) => Promise<string | null>;
  loadRgba: (assetId: string, width: number, height: number) => Promise<Uint8ClampedArray>;
};

export type DecomposedLayers = {
  cleanPlate: HTMLCanvasElement;
  foreground: HTMLCanvasElement;
  text: HTMLCanvasElement | null;
};

function canvasFromRgba(rgba: Uint8ClampedArray, w: number, h: number): HTMLCanvasElement {
  const out = blankCanvas(w, h);
  const ctx = out.getContext("2d")!;
  const img = new ImageData(new Uint8ClampedArray(rgba), w, h);
  ctx.putImageData(img, 0, 0);
  return out;
}

/** Shared DOM orchestrator for flat-image decomposition across FotoField and Canvas. */
export async function decomposeImageToCanvases(
  flatCanvas: HTMLCanvasElement,
  runner: DecomposeRunner,
): Promise<DecomposedLayers> {
  const w = flatCanvas.width;
  const h = flatCanvas.height;
  if (w <= 0 || h <= 0) throw new Error("Source picture is empty.");

  const srcCtx = flatCanvas.getContext("2d", { willReadFrequently: true })!;
  const origRgba = new Uint8ClampedArray(srcCtx.getImageData(0, 0, w, h).data);

  const srcAsset = await runner.uploadPng(flatCanvas, "image", `decompose-src-${Date.now()}.png`);
  const fgMaskId = await runner.runSegment(srcAsset.id, DECOMPOSE_FG_PROMPT);
  if (!fgMaskId) throw new Error("Foreground segmentation did not finish.");

  const mFg = await runner.loadRgba(fgMaskId, w, h);
  if (maskCoverage(mFg) < DECOMPOSE_MIN_COVERAGE) {
    throw new Error("No clear foreground subject was detected to separate.");
  }

  let mText: Uint8ClampedArray | null = null;
  let hasText = false;
  try {
    const textMaskId = await runner.runSegment(srcAsset.id, DECOMPOSE_TEXT_PROMPT);
    if (textMaskId) {
      const candidate = await runner.loadRgba(textMaskId, w, h);
      if (maskCoverage(candidate) >= DECOMPOSE_MIN_COVERAGE) {
        mText = candidate;
        hasText = true;
      }
    }
  } catch {
    // Text/logo detection is optional enhancement; foreground + clean plate proceed cleanly.
  }

  const fgOnlyMask = hasText && mText ? subtractMask(mFg, mText) : mFg;
  const combinedMask = hasText && mText ? unionMasks(mFg, mText) : mFg;
  const dilated = dilateMask(combinedMask, w, h, 6);

  const prefilled = blankCanvas(w, h);
  const pCtx = prefilled.getContext("2d", { willReadFrequently: true })!;
  pCtx.drawImage(flatCanvas, 0, 0);
  const prefillImg = pCtx.getImageData(0, 0, w, h);
  const maskData = new ImageData(new Uint8ClampedArray(dilated), w, h);
  prefillRemoval(prefillImg, maskData);
  pCtx.putImageData(prefillImg, 0, 0);

  const prefillAsset = await runner.uploadPng(prefilled, "image", `decompose-prefill-${Date.now()}.png`);
  const cleanId = await runner.runCleanPlate(prefillAsset.id, cleanPlatePrompt());
  if (!cleanId) throw new Error("Clean-plate background reconstruction did not finish.");
  const rawCleanRgba = await runner.loadRgba(cleanId, w, h);

  const cleanPlateRgba = compositeCleanPlate(origRgba, rawCleanRgba, dilated, w, h, 4);
  const fgRgba = extractMaskedPixels(origRgba, fgOnlyMask, w, h);
  const textRgba = hasText && mText ? extractMaskedPixels(origRgba, mText, w, h) : null;

  return {
    cleanPlate: canvasFromRgba(cleanPlateRgba, w, h),
    foreground: canvasFromRgba(fgRgba, w, h),
    text: textRgba ? canvasFromRgba(textRgba, w, h) : null,
  };
}

export async function canvasToPngFile(canvas: HTMLCanvasElement, filename: string): Promise<File> {
  return new File([await canvasToPngBlob(canvas)], filename, { type: "image/png" });
}
