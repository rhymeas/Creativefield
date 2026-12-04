/* The FotoField stage overlay: one canvas over the picture for screen-only marks (quick-upscale tiles, quick select,
   annotation frames). Never part of the image. */
import type {ImageAnnotation} from "../annotations";

/** Sizes the overlay to the stage at the device pixel ratio, clears it, and says where the picture sits on it. */
export function prepareOverlay(overlay: HTMLCanvasElement, stage: HTMLElement, canvas: HTMLElement) {
  const stageRect = stage.getBoundingClientRect(), canvasRect = canvas.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
  const width = Math.max(1, Math.round(stageRect.width * dpr)), height = Math.max(1, Math.round(stageRect.height * dpr));
  if (overlay.width !== width || overlay.height !== height) { overlay.width = width; overlay.height = height; }
  const ctx = overlay.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, stageRect.width, stageRect.height);
  return {ctx, canvasRect, left: canvasRect.left - stageRect.left, top: canvasRect.top - stageRect.top};
}

/** Marked regions (annotations): numbered dashed frames in the accent colour that follow zoom and pan. */
export function drawAnnotationFrames(overlay: HTMLCanvasElement, stage: HTMLElement, canvas: HTMLElement, annotations: ImageAnnotation[]) {
  const {ctx, canvasRect, left, top} = prepareOverlay(overlay, stage, canvas);
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#2fa8ff";
  ctx.font = `600 11px ${getComputedStyle(document.body).fontFamily}`;
  annotations.forEach((box, index) => {
    const x = left + box.x * canvasRect.width, y = top + box.y * canvasRect.height, w = box.w * canvasRect.width, h = box.h * canvasRect.height;
    ctx.strokeStyle = accent; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]); ctx.globalAlpha = .95;
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
    ctx.fillStyle = accent; ctx.fillRect(x, y - 18, 18, 18);
    ctx.fillStyle = "#0b1520"; ctx.fillText(String(index + 1), x + 5.5, y - 5);
  });
  ctx.globalAlpha = 1;
}
