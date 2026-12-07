/* Perspective and Warp for FotoField layers. Both bend the layer's own pixels onto a new shape in the document:
   Perspective through four corner pins (a projective map), Warp through a 4 x 4 grid of control points
   (a bicubic Bezier patch, the classic warp grid). One renderer draws either: the shape is cut into small
   triangles and each is drawn with its own affine map, so the full-resolution picture is resampled once. */
import type {Layer} from "./doc";
import {blankCanvas,sizeOf,type Bitmap} from "./bitmaps";

export type Pt = {x: number; y: number};
export type Quad = [Pt, Pt, Pt, Pt]; // top-left, top-right, bottom-right, bottom-left
/** 16 control points, row by row from the top-left, in document pixels. */
export type WarpMesh = Pt[];
/** Where (u, v) of the layer's picture (0..1 on each axis) lands in the document. */
export type Mapper = (u: number, v: number) => Pt;

/** The document point of the layer's picture at (u, v), with its scale, stretch, rotation and flip. */
export function layerPoint(layer: Layer, u: number, v: number): Pt {
  const s = layer.scale || 1, a = layer.rotation * Math.PI / 180;
  const lx = (layer.flipX ? 0.5 - u : u - 0.5) * layer.w * s, ly = (v - 0.5) * layer.h * s;
  return {x: layer.x + lx * Math.cos(a) - ly * Math.sin(a), y: layer.y + lx * Math.sin(a) + ly * Math.cos(a)};
}

export const layerQuad = (layer: Layer): Quad => [layerPoint(layer, 0, 0), layerPoint(layer, 1, 0), layerPoint(layer, 1, 1), layerPoint(layer, 0, 1)];

/** Evenly spaced control points reproduce the layer exactly: starting a warp changes nothing until a point moves. */
export function layerMesh(layer: Layer): WarpMesh {
  const mesh: WarpMesh = [];
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) mesh.push(layerPoint(layer, i / 3, j / 3));
  return mesh;
}

const bernstein = (t: number) => { const m = 1 - t; return [m * m * m, 3 * m * m * t, 3 * m * t * t, t * t * t]; };

export function meshPoint(mesh: WarpMesh, u: number, v: number): Pt {
  const bu = bernstein(u), bv = bernstein(v);
  let x = 0, y = 0;
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const k = bv[j] * bu[i], p = mesh[j * 4 + i]; x += k * p.x; y += k * p.y; }
  return {x, y};
}

/** The grid lines a user sees while warping: the picture's edges and thirds, following the bend. */
export function meshLines(mesh: WarpMesh, steps = 16): Pt[][] {
  const lines: Pt[][] = [];
  for (const t of [0, 1 / 3, 2 / 3, 1]) {
    const row: Pt[] = [], col: Pt[] = [];
    for (let k = 0; k <= steps; k++) { row.push(meshPoint(mesh, k / steps, t)); col.push(meshPoint(mesh, t, k / steps)); }
    lines.push(row, col);
  }
  return lines;
}

/** Projective map from the unit square onto `quad` (Heckbert's square-to-quad). Null for a corner arrangement it cannot show. */
export function quadMapper(quad: Quad): Mapper | null {
  const [p0, p1, p2, p3] = quad;
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dx3 = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, dy3 = p0.y - p1.y + p2.y - p3.y;
  let g = 0, h = 0;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
    const det = dx1 * dy2 - dx2 * dy1;
    if (Math.abs(det) < 1e-9) return null;
    g = (dx3 * dy2 - dx2 * dy3) / det;
    h = (dx1 * dy3 - dx3 * dy1) / det;
  }
  const a = p1.x - p0.x + g * p1.x, b = p3.x - p0.x + h * p3.x, d = p1.y - p0.y + g * p1.y, e = p3.y - p0.y + h * p3.y;
  /* The corners must stay in front of the viewer: w > 0 at all four. */
  if ([1, 1 + g, 1 + g + h, 1 + h].some(w => w <= 1e-6)) return null;
  return (u, v) => { const w = g * u + h * v + 1; return {x: (a * u + b * v + p0.x) / w, y: (d * u + e * v + p0.y) / w}; };
}

/** Largest bent picture we draw: beyond this a stray point would ask the browser for a canvas it cannot make. */
const MAX_SIDE = 16384, MAX_AREA = 80e6;

/**
 * Draws `source` bent by `map` onto a new canvas that just holds the result. `x`, `y` is its top-left corner in
 * the document. Null when the shape is empty or too large.
 */
export function renderMapped(source: Bitmap, map: Mapper, cells = 24): {canvas: HTMLCanvasElement; x: number; y: number; w: number; h: number} | null {
  const {w: sw, h: sh} = sizeOf(source);
  if (!sw || !sh) return null;
  const n = cells + 1, grid: Pt[] = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const p = map(i / cells, j / cells);
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    grid.push(p); x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  const x = Math.floor(x0), y = Math.floor(y0), w = Math.ceil(x1) - x, h = Math.ceil(y1) - y;
  if (w < 1 || h < 1 || w > MAX_SIDE || h > MAX_SIDE || w * h > MAX_AREA) return null;
  const canvas = blankCanvas(w, h), ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  const at = (i: number, j: number) => { const p = grid[j * n + i]; return {x: p.x - x, y: p.y - y}; };
  const src = (i: number, j: number) => ({x: i / cells * sw, y: j / cells * sh});
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
    drawTriangle(ctx, source, [src(i, j), src(i + 1, j), src(i + 1, j + 1)], [at(i, j), at(i + 1, j), at(i + 1, j + 1)]);
    drawTriangle(ctx, source, [src(i, j), src(i + 1, j + 1), src(i, j + 1)], [at(i, j), at(i + 1, j + 1), at(i, j + 1)]);
  }
  return {canvas, x, y, w, h};
}

/** One triangle of the picture, drawn with the affine map that carries its source corners to `d`. The clip grows by
 *  half a pixel so neighbouring triangles meet without hairline gaps. */
function drawTriangle(ctx: CanvasRenderingContext2D, image: Bitmap, s: [Pt, Pt, Pt], d: [Pt, Pt, Pt]) {
  const e1x = s[1].x - s[0].x, e1y = s[1].y - s[0].y, e2x = s[2].x - s[0].x, e2y = s[2].y - s[0].y;
  const det = e1x * e2y - e2x * e1y;
  if (!det) return;
  const f1x = d[1].x - d[0].x, f1y = d[1].y - d[0].y, f2x = d[2].x - d[0].x, f2y = d[2].y - d[0].y;
  const a = (f1x * e2y - f2x * e1y) / det, c = (f2x * e1x - f1x * e2x) / det;
  const b = (f1y * e2y - f2y * e1y) / det, dd = (f2y * e1x - f1y * e2x) / det;
  const cx = (d[0].x + d[1].x + d[2].x) / 3, cy = (d[0].y + d[1].y + d[2].y) / 3;
  ctx.save();
  ctx.beginPath();
  d.forEach((p, k) => {
    const len = Math.hypot(p.x - cx, p.y - cy) || 1, px = p.x + (p.x - cx) / len * 0.5, py = p.y + (p.y - cy) / len * 0.5;
    if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py);
  });
  ctx.closePath();
  ctx.clip();
  ctx.setTransform(a, b, c, dd, d[0].x - a * s[0].x - c * s[0].y, d[0].y - b * s[0].x - dd * s[0].y);
  ctx.drawImage(image, 0, 0);
  ctx.restore();
}
