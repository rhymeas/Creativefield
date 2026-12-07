import { BLEND_OPERATION, filterOf, isVisible, groupAncestors, isGroupDescendant, type Doc, type Layer } from "./doc";
import { blankCanvas, getBitmap, sizeOf, type Bitmap } from "./bitmaps";
import {defringeOnePixel} from "./matting";
import {backgroundFill} from "./background-layer";
import {effectiveLayerMask} from "./layer-mask";
import {quadBounds,warpMockupPixels} from "../mockup-warp";

export type Channels = { r: boolean; g: boolean; b: boolean; a: boolean };

/** Draw the whole document, bottom layer first. Missing bitmaps (still loading) are skipped. */
export function renderDoc(ctx: CanvasRenderingContext2D, doc: Doc, options: { background?: boolean|"layer";backdrop?:HTMLCanvasElement;clipContext?:Doc } = {}) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, doc.width, doc.height);
  const fill = backgroundFill(doc, options.background);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, doc.width, doc.height);
  }
  if(options.backdrop)ctx.drawImage(options.backdrop,0,0);
  const clipDoc=options.clipContext??doc;
  doc.layers.forEach((layer, index) => {
    const chain=groupAncestors(doc,layer.group).reverse();
    const groupId=chain.find(gid=>{const group=doc.groups?.[gid];return !!group&&((group.opacity??1)!==1||(group.blend??"pass-through")!=="pass-through");});
    const group=groupId?doc.groups?.[groupId]:undefined;
    if(groupId&&group){
      const last=doc.layers.reduce((found,l,i)=>isGroupDescendant(doc,groupId,l.group)?i:found,-1);
      if(index!==last||!groupAncestors(doc,groupId).every(id=>doc.groups?.[id]?.visible!==false)||(group.opacity??1)===0)return;
      const descendants=doc.layers.filter(l=>isGroupDescendant(doc,groupId,l.group));
      const childGroups=Object.fromEntries(Object.entries(doc.groups??{}).filter(([id])=>id!==groupId&&isGroupDescendant(doc,groupId,doc.groups?.[id]?.parent)).map(([id,g])=>[id,{...g,parent:g.parent===groupId?undefined:g.parent}]));
      const children={...doc,background:undefined,layers:descendants.map(l=>l.group===groupId?{...l,group:undefined}:l),groups:childGroups};
      const result=blankCanvas(doc.width,doc.height),opacity=group.opacity??1;
      if((group.blend??"pass-through")==="pass-through"){
        const before=blankCanvas(doc.width,doc.height);before.getContext("2d")!.drawImage(ctx.canvas,0,0);
        renderDoc(result.getContext("2d")!,children,{backdrop:before,clipContext:clipDoc});
        ctx.save();ctx.globalCompositeOperation="copy";ctx.globalAlpha=1-opacity;ctx.drawImage(before,0,0);
        ctx.globalCompositeOperation="lighter";ctx.globalAlpha=opacity;ctx.drawImage(result,0,0);ctx.restore();
      }else{
        renderDoc(result.getContext("2d")!,children,{clipContext:clipDoc});
        ctx.save();ctx.globalAlpha=opacity;ctx.globalCompositeOperation=BLEND_OPERATION[group.blend! as keyof typeof BLEND_OPERATION];ctx.drawImage(result,0,0);ctx.restore();
      }
      return;
    }
    if (!isVisible(doc, layer)) return;
    if (layer.kind === "adjust") {
      if (layer.clip) {
        /* Clipped: only the layer directly below gets the adjustment. */
        const below = clipBase(clipDoc,clipDoc.layers.findIndex(l=>l.id===layer.id));
        const pixels = below && layerCanvas(clipDoc, below);
        if (!pixels) return;
        const adjusted = blankCanvas(doc.width, doc.height);
        const a = adjusted.getContext("2d")!;
        a.filter = filterOf(layer);
        a.drawImage(pixels, 0, 0);
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = layer.opacity * below.opacity;
        ctx.drawImage(adjusted, 0, 0);
        ctx.restore();
        return;
      }
      /* An adjustment layer re-renders everything below it through its filter. */
      const under = blankCanvas(doc.width, doc.height);
      under.getContext("2d")!.drawImage(ctx.canvas, 0, 0);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, doc.width, doc.height);
      ctx.drawImage(under, 0, 0);
      ctx.globalAlpha = layer.opacity;
      ctx.filter = filterOf(layer);
      ctx.drawImage(under, 0, 0);
      ctx.restore();
      return;
    }
    if (layer.clip) {
      /* Clipping mask: the layer shows only where the base layer below has pixels. */
      const base = clipBase(clipDoc,clipDoc.layers.findIndex(l=>l.id===layer.id));
      const pixels = layerCanvas(doc, layer);
      const shape = base && layerCanvas(clipDoc, base);
      if (!pixels || !shape) return;
      const pc = pixels.getContext("2d")!;
      pc.globalCompositeOperation = "destination-in";
      pc.drawImage(shape, 0, 0);
      ctx.save();
      ctx.globalAlpha = layer.opacity;
      ctx.globalCompositeOperation = BLEND_OPERATION[layer.blend];
      ctx.drawImage(pixels, 0, 0);
      ctx.restore();
      return;
    }
    if (layer.mask && !layer.maskOff) {
      const pixels = layerCanvas(doc, layer);
      if (!pixels) return;
      ctx.save();
      ctx.globalAlpha = layer.opacity;
      ctx.globalCompositeOperation = BLEND_OPERATION[layer.blend];
      ctx.drawImage(pixels, 0, 0);
      ctx.restore();
      return;
    }
    const bitmap = getBitmap(layer.src);
    if (!bitmap) return;
    ctx.save();
    ctx.globalAlpha = layer.opacity;
    ctx.globalCompositeOperation = BLEND_OPERATION[layer.blend];
    if (layer.mockup) drawMockupPixels(ctx, doc.width, doc.height, layer, bitmap);
    else drawPixels(ctx, layer, bitmap);
    ctx.restore();
  });
  ctx.restore();
}

const MAX_MOCKUP_CACHE = 12;
const mockupCache = new Map<string, { canvas: HTMLCanvasElement; x: number; y: number }>();

function readBitmapRgba(bitmap: Bitmap, targetW: number, targetH: number): { data: Uint8ClampedArray; w: number; h: number } {
  const cap = 1024;
  const k = Math.min(1, cap / Math.max(1, targetW, targetH));
  const w = Math.max(1, Math.round(targetW * k));
  const h = Math.max(1, Math.round(targetH * k));
  const c = blankCanvas(w, h);
  c.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
  return { data: new Uint8ClampedArray(c.getContext("2d")!.getImageData(0, 0, w, h).data), w, h };
}

function surfaceDigest(patch: Uint8ClampedArray): number {
  let h = 2166136261;
  const step = Math.max(4, Math.floor(patch.length / 64) & ~3);
  for (let i = 0; i < patch.length; i += step) {
    h = Math.imul(h ^ patch[i] ^ (patch[i + 1] << 8) ^ (patch[i + 2] << 16), 16777619);
  }
  return h >>> 0;
}

function drawMockupPixels(ctx: CanvasRenderingContext2D, docW: number, docH: number, layer: Layer, bitmap: Bitmap, readSurface = true) {
  const warp = layer.mockup;
  if (!warp) { drawPixels(ctx, layer, bitmap); return; }
  const bounds = quadBounds(warp.quad, docW, docH);
  if (!bounds) return;

  let surfacePatch: Uint8ClampedArray | null = null;
  if (readSurface && (warp.displacement > 0 || warp.shade > 0)) {
    try {
      surfacePatch = new Uint8ClampedArray(ctx.getImageData(bounds.x, bounds.y, bounds.w, bounds.h).data);
    } catch {
      surfacePatch = null;
    }
  }

  const qKey = warp.quad.map(p => `${Math.round(p.x * 4)},${Math.round(p.y * 4)}`).join(";");
  const sHash = surfacePatch ? surfaceDigest(surfacePatch) : 0;
  const cacheKey = `${layer.src}|${docW}x${docH}|${qKey}|${warp.displacement.toFixed(1)}|${warp.shade.toFixed(2)}|${sHash}`;
  let hit = mockupCache.get(cacheKey);
  if (!hit) {
    const nat = sizeOf(bitmap);
    const src = readBitmapRgba(bitmap, nat.w || layer.w, nat.h || layer.h);
    const warped = warpMockupPixels(src.data, src.w, src.h, surfacePatch, docW, docH, warp);
    if (!warped) { drawPixels(ctx, layer, bitmap); return; }
    const out = blankCanvas(warped.bounds.w, warped.bounds.h);
    out.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(warped.data), warped.bounds.w, warped.bounds.h), 0, 0);
    hit = { canvas: out, x: warped.bounds.x, y: warped.bounds.y };
    if (mockupCache.size >= MAX_MOCKUP_CACHE) {
      const oldest = mockupCache.keys().next().value;
      if (oldest !== undefined) mockupCache.delete(oldest);
    }
    mockupCache.set(cacheKey, hit);
  }

  ctx.save();
  ctx.filter = filterOf(layer);
  if (layer.shadow) {
    ctx.shadowColor = layer.shadow.color;
    ctx.shadowBlur = layer.shadow.blur;
    ctx.shadowOffsetX = layer.shadow.dx;
    ctx.shadowOffsetY = layer.shadow.dy;
  }
  ctx.drawImage(hit.canvas, hit.x, hit.y);
  ctx.restore();
}

/** A hidden base hides its clipping stack; it must not retarget a lower layer. */
export function clipBase(doc: Doc, index: number): Layer | undefined {
  const base = doc.layers.slice(0, index).reverse().find((layer) => layer.kind !== "adjust" && !layer.clip);
  return base && isVisible(doc, base) ? base : undefined;
}

/** Draw one layer's pixels with its transform, tone filter and shadow (not opacity or blend). */
function drawPixels(ctx: CanvasRenderingContext2D, layer: Layer, bitmap: CanvasImageSource) {
  ctx.save();
  ctx.filter = filterOf(layer);
  if (layer.shadow) {
    /* Shadow offsets are in document pixels, so they stay put when the layer is scaled or rotated. */
    ctx.shadowColor = layer.shadow.color;
    ctx.shadowBlur = layer.shadow.blur;
    ctx.shadowOffsetX = layer.shadow.dx;
    ctx.shadowOffsetY = layer.shadow.dy;
  }
  ctx.translate(layer.x, layer.y);
  ctx.rotate((layer.rotation * Math.PI) / 180);
  ctx.scale(layer.flipX ? -layer.scale : layer.scale, layer.scale);
  ctx.drawImage(bitmap, -layer.w / 2, -layer.h / 2, layer.w, layer.h);
  ctx.restore();
}

/** One layer alone on a document-sized canvas, with its mask applied. */
export function layerCanvas(doc: Doc, layer: Layer): HTMLCanvasElement | null {
  const bitmap = getBitmap(layer.src);
  if (!bitmap) return null;
  const c = blankCanvas(doc.width, doc.height);
  const x = c.getContext("2d")!;
  if (layer.mockup) drawMockupPixels(x, doc.width, doc.height, layer, bitmap, false);
  else drawPixels(x, layer, bitmap);
  const mask = layer.mask && !layer.maskOff ? effectiveLayerMask(doc,layer) : undefined;
  if (mask) {
    x.globalCompositeOperation = "destination-in";
    x.drawImage(mask, 0, 0);
    if(layer.defringe===1){const pixels=x.getImageData(0,0,doc.width,doc.height);pixels.data.set(defringeOnePixel(pixels.data,doc.width,doc.height));x.putImageData(pixels,0,0);}
  }
  return c;
}

/** Show only some channels, as Photoshop's channel eyes do. Alpha alone is shown as grayscale. */
export function filterChannels(ctx: CanvasRenderingContext2D, w: number, h: number, ch: Channels) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const alphaOnly = ch.a && !ch.r && !ch.g && !ch.b;
  for (let i = 0; i < d.length; i += 4) {
    if (alphaOnly) {
      const a = d[i + 3];
      d[i] = d[i + 1] = d[i + 2] = a;
      d[i + 3] = 255;
      continue;
    }
    if (!ch.r) d[i] = 0;
    if (!ch.g) d[i + 1] = 0;
    if (!ch.b) d[i + 2] = 0;
    if (!ch.a) d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}
