/** Fills a masked hole from its surroundings without any model (push-pull, after Gortler et al., "The Lumigraph",
 *  SIGGRAPH 1996): the known pixels are averaged down a pyramid until every cell has colour, then pulled back up with
 *  smooth (bilinear) blending. The result is a soft wash of the nearby colours with no edge and no shape in it.
 *  Decompose into layers uses it before the edit model redraws a removed area (src/image/layer-decompose-dom.ts): a flat
 *  grey patch in the outline of a person reads as "a person stands here" and the model draws one again. */

type Level = { w: number; h: number; c: Float32Array };

/** Fills `rgba` (RGBA, `w`×`h`) where `mask` (RGBA, value in R) is above 127; other pixels are left as they are. */
export function fillFromSurroundings(rgba: Uint8ClampedArray, mask: Uint8ClampedArray, w: number, h: number): void {
  const base: Level = { w, h, c: new Float32Array(w * h * 4) };
  for (let p = 0, i = 0; p < w * h; p++, i += 4) {
    if (mask[i] > 127) continue;
    base.c[i] = rgba[i]; base.c[i + 1] = rgba[i + 1]; base.c[i + 2] = rgba[i + 2]; base.c[i + 3] = 1;
  }
  /* Push: average down (colour by weight; weight capped at 1) until one cell is left. */
  const levels = [base];
  while (levels[levels.length - 1].w > 1 || levels[levels.length - 1].h > 1) {
    const fine = levels[levels.length - 1], nw = Math.ceil(fine.w / 2), nh = Math.ceil(fine.h / 2);
    const coarse: Level = { w: nw, h: nh, c: new Float32Array(nw * nh * 4) };
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      let r = 0, g = 0, b = 0, wt = 0;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const fx = 2 * x + dx, fy = 2 * y + dy;
        if (fx >= fine.w || fy >= fine.h) continue;
        const j = (fy * fine.w + fx) * 4, a = fine.c[j + 3];
        r += fine.c[j] * a; g += fine.c[j + 1] * a; b += fine.c[j + 2] * a; wt += a;
      }
      const k = (y * nw + x) * 4;
      if (wt > 0) { coarse.c[k] = r / wt; coarse.c[k + 1] = g / wt; coarse.c[k + 2] = b / wt; coarse.c[k + 3] = Math.min(1, wt); }
    }
    levels.push(coarse);
  }
  /* Pull: each finer cell keeps what it knows and takes the rest from the coarser level, sampled smoothly. */
  for (let l = levels.length - 2; l >= 0; l--) {
    const fine = levels[l], coarse = levels[l + 1];
    for (let y = 0; y < fine.h; y++) for (let x = 0; x < fine.w; x++) {
      const k = (y * fine.w + x) * 4, a = fine.c[k + 3];
      if (a >= 1) continue;
      const cx = Math.min(coarse.w - 1, Math.max(0, (x + 0.5) / 2 - 0.5)), cy = Math.min(coarse.h - 1, Math.max(0, (y + 0.5) / 2 - 0.5));
      const x0 = Math.floor(cx), y0 = Math.floor(cy), x1 = Math.min(coarse.w - 1, x0 + 1), y1 = Math.min(coarse.h - 1, y0 + 1), tx = cx - x0, ty = cy - y0;
      for (let ch = 0; ch < 3; ch++) {
        const at = (xx: number, yy: number) => coarse.c[(yy * coarse.w + xx) * 4 + ch];
        const value = (at(x0, y0) * (1 - tx) + at(x1, y0) * tx) * (1 - ty) + (at(x0, y1) * (1 - tx) + at(x1, y1) * tx) * ty;
        fine.c[k + ch] = a * fine.c[k + ch] + (1 - a) * value;
      }
      fine.c[k + 3] = 1;
    }
  }
  for (let i = 0; i < rgba.length; i += 4) if (mask[i] > 127) { rgba[i] = base.c[i]; rgba[i + 1] = base.c[i + 1]; rgba[i + 2] = base.c[i + 2]; }
}

/** Box blur of the colour channels (alpha kept), radius `r`, two separable passes. */
function blurColour(rgba: Uint8ClampedArray, w: number, h: number, r: number): void {
  const line = new Float32Array(Math.max(w, h) * 3);
  const pass = (count: number, length: number, at: (a: number, b: number) => number) => {
    for (let a = 0; a < count; a++) {
      for (let b = 0; b < length; b++) { const i = at(a, b); line[b * 3] = rgba[i]; line[b * 3 + 1] = rgba[i + 1]; line[b * 3 + 2] = rgba[i + 2]; }
      for (let b = 0; b < length; b++) {
        let s0 = 0, s1 = 0, s2 = 0, n = 0;
        for (let k = Math.max(0, b - r); k <= Math.min(length - 1, b + r); k++) { s0 += line[k * 3]; s1 += line[k * 3 + 1]; s2 += line[k * 3 + 2]; n++; }
        const i = at(a, b); rgba[i] = s0 / n; rgba[i + 1] = s1 / n; rgba[i + 2] = s2 / n;
      }
    }
  };
  pass(h, w, (y, x) => (y * w + x) * 4);
  pass(w, h, (x, y) => (y * w + x) * 4);
}

/** A redrawn area brought to the tone of its surroundings: an edit model often hands the area back a little lighter
 *  or darker (a hazy strip where a pole was, tram picture 2026-12-10). Along the inner edge of the area the redraw is
 *  compared with the picture's own colours carried in (a soft wash); that offset is spread over the area and added, so
 *  the redraw keeps its detail and meets the picture without a seam. */
export function matchToneAround(redrawn: Uint8ClampedArray, picture: Uint8ClampedArray, mask: Uint8ClampedArray, w: number, h: number, smooth = 6): Uint8ClampedArray {
  const wash = new Uint8ClampedArray(picture);
  fillFromSurroundings(wash, mask, w, h);
  const soft = new Uint8ClampedArray(redrawn);
  blurColour(soft, w, h, smooth);
  /* The inner edge: inside the area, within `smooth` pixels of the outside. */
  const outside = new Uint8ClampedArray(mask.length);
  for (let i = 0; i < mask.length; i += 4) outside[i] = mask[i] > 127 ? 0 : 255;
  blurColour(outside, w, h, smooth);
  const offset = new Uint8ClampedArray(redrawn.length), unknown = new Uint8ClampedArray(mask.length);
  for (let i = 0; i < mask.length; i += 4) {
    offset[i + 3] = 255;
    const edge = mask[i] > 127 && outside[i] > 0;
    if (!edge) { unknown[i] = 255; continue; }
    /* At most 40 levels: a tone shift, never a new colour. */
    for (let c = 0; c < 3; c++) offset[i + c] = 128 + Math.max(-20, Math.min(20, (wash[i + c] - soft[i + c]) / 2));
  }
  fillFromSurroundings(offset, unknown, w, h);
  blurColour(offset, w, h, smooth * 2);
  const out = new Uint8ClampedArray(redrawn);
  for (let i = 0; i < out.length; i += 4) if (mask[i] > 127) for (let c = 0; c < 3; c++) out[i + c] = redrawn[i + c] + (offset[i + c] - 128) * 2;
  return out;
}

/** How far the deepest point of a hole (mask white) lies from the nearest kept pixel, in pixels (a chamfer distance:
 *  straight steps 1, diagonal 1.4). A fill from the surroundings (LaMa) is believable while this stays short: a pole
 *  or lettering is a few pixels deep, a person standing in the picture a hundred and more, and there LaMa leaves a
 *  smeared column (shop picture, 2026-12-10). */
export function holeDepth(mask: Uint8ClampedArray, w: number, h: number): number {
  const far = 1e9, d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = mask[i * 4] > 127 ? far : 0;
  /* Beyond the edge is nothing to fill from: a hole along the edge (a person cut off at the bottom) is filled from its sides. */
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? far : d[y * w + x]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (d[i]) d[i] = Math.min(d[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.4, at(x + 1, y - 1) + 1.4);
  }
  let deepest = 0;
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x;
    if (d[i]) { d[i] = Math.min(d[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.4, at(x - 1, y + 1) + 1.4); deepest = Math.max(deepest, d[i]); }
  }
  return deepest;
}
