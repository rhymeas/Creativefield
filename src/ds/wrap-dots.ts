/** The working-on-a-part glitter wraps around the part (user brief 2026-12-02): any object, any picture, no model.
 *  The part's mask is inflated into a surface: each pixel's distance to the outline, over the part's local thickness
 *  (the largest disc of the part that covers it), makes a round tube, so a mug's body and its thin handle both turn
 *  away at their own edges. A little of the picture's own blurred brightness bends it over rims and creases. The dot
 *  lattice lives on that surface (arc length along rows and columns), so dots crowd and flatten where it turns away and
 *  stay round where it faces the viewer; `face` (the normal's view component) fades them toward the outline. */
import {edt2d} from "../image/seamless-composite";

export type WrapField = {
  width: number; height: number;
  /** Indices of the pixels inside the part, the only ones drawn. */inside: Uint32Array;
  /** Surface coordinates in pixels (arc length from the part's centre). */u: Float32Array; v: Float32Array;
  /** How much the surface faces the viewer, 0..1. */face: Float32Array;
  /** Per inside pixel (same order as `inside`), read once: the surface-to-screen map's inverse (4 numbers: a surface
   *  offset to a screen offset) and how far the surface stretches per screen pixel. 0 stretch: the map folds, no dot. */
  screen: Float32Array; stretch: Float32Array;
};

const SLOPE_MAX = 5;
const RIDGE_SIDE = 96;

/** Local thickness: for every pixel, the radius of the largest disc inside the part that covers it. Read on a small
 *  copy from the distance map's ridge (its local maxima) and spread back, so it costs a few milliseconds at any size. */
export function localThickness(dist: Float32Array, width: number, height: number): Float32Array {
  const scale = Math.min(1, RIDGE_SIDE / Math.max(width, height)), sw = Math.max(1, Math.round(width * scale)), sh = Math.max(1, Math.round(height * scale));
  const small = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const sx = Math.min(width - 1, Math.floor((x + 0.5) / scale)), sy = Math.min(height - 1, Math.floor((y + 0.5) / scale));
    small[y * sw + x] = dist[sy * width + sx] * scale;
  }
  const radius = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const d = small[y * sw + x];
    if (d <= 0) continue;
    let ridge = true;
    for (let dy = -1; dy <= 1 && ridge; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if ((dx || dy) && xx >= 0 && yy >= 0 && xx < sw && yy < sh && small[yy * sw + xx] > d) { ridge = false; break; }
    }
    if (!ridge) continue;
    const r = Math.ceil(d), r2 = d * d;
    for (let yy = Math.max(0, y - r); yy <= Math.min(sh - 1, y + r); yy++) for (let xx = Math.max(0, x - r); xx <= Math.min(sw - 1, x + r); xx++) {
      if ((xx - x) ** 2 + (yy - y) ** 2 <= r2 && radius[yy * sw + xx] < d) radius[yy * sw + xx] = d;
    }
  }
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (dist[i] <= 0) continue;
    const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) * scale - 0.5)), fy = Math.min(sh - 1, Math.max(0, (y + 0.5) * scale - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1), ax = fx - x0, ay = fy - y0;
    const value = (radius[y0 * sw + x0] * (1 - ax) + radius[y0 * sw + x1] * ax) * (1 - ay) + (radius[y1 * sw + x0] * (1 - ax) + radius[y1 * sw + x1] * ax) * ay;
    out[i] = Math.max(dist[i], value / scale);
  }
  return out;
}

/** A box blur along one axis (`stride` 1: rows, `width`: columns), radius r, in place; `keep` limits it to the part. */
function boxAlong(values: Float32Array, width: number, height: number, r: number, vertical: boolean): void {
  const n = vertical ? height : width, lines = vertical ? width : height, line = new Float32Array(n);
  for (let l = 0; l < lines; l++) {
    const at = (k: number) => (vertical ? k * width + l : l * width + k);
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += values[at(Math.min(n - 1, Math.max(0, k)))];
    for (let k = 0; k < n; k++) {
      line[k] = sum / (2 * r + 1);
      sum += values[at(Math.min(n - 1, k + r + 1))] - values[at(Math.max(0, k - r))];
    }
    for (let k = 0; k < n; k++) values[at(k)] = line[k];
  }
}

/** The surface a part's mask (0..255 per pixel, a picture's size) wraps the dots on. `shade` (0..1 brightness of the
 *  picture, same size) bends it a little over the picture's own rims and creases. */
export function wrapField(mask: ArrayLike<number>, width: number, height: number, shade?: ArrayLike<number>): WrapField {
  const total = width * height, outside = new Uint8Array(total);
  let count = 0, cx = 0, cy = 0;
  for (let i = 0; i < total; i++) {
    const x = i % width, y = (i - x) / width;
    const isIn = mask[i] >= 128;
    /* The picture's border counts as outside too, so a part filling the picture still turns away at its edges. */
    outside[i] = !isIn || x === 0 || y === 0 || x === width - 1 || y === height - 1 ? 1 : 0;
    if (isIn) { count++; cx += x; cy += y; }
  }
  const dist = edt2d(outside, width, height);
  for (let i = 0; i < total; i++) if (!Number.isFinite(dist[i])) dist[i] = 0;
  const thick = localThickness(dist, width, height);
  const z = new Float32Array(total);
  let maxThick = 0;
  for (let i = 0; i < total; i++) if (thick[i] > maxThick) maxThick = thick[i];
  for (let i = 0; i < total; i++) {
    if (dist[i] <= 0) continue;
    const t = Math.min(1, dist[i] / Math.max(1, thick[i]));
    z[i] = thick[i] * Math.sqrt(1 - (1 - t) * (1 - t));
  }
  if (shade) {
    let mean = 0;
    for (let i = 0; i < total; i++) if (dist[i] > 0) mean += shade[i];
    mean /= Math.max(1, count);
    const amount = 0.12 * maxThick;
    for (let i = 0; i < total; i++) if (dist[i] > 0) z[i] += amount * (shade[i] - mean) * Math.min(1, dist[i] / 3);
  }
  /* A soft surface: the photo's grain and the mask's steps do not become slopes of their own. */
  const smoothR = Math.max(1, Math.round(Math.min(width, height) / 160)), raw = z.slice();
  for (let pass = 0; pass < 2; pass++) { boxAlong(z, width, height, smoothR, false); boxAlong(z, width, height, smoothR, true); }
  /* A thin part (a handle, a strap) keeps its own tube: the smoothing only counts where the part is several radii thick. */
  for (let i = 0; i < total; i++) if (dist[i] > 0) { const keep = Math.min(1, thick[i] / (6 * smoothR)); z[i] = raw[i] + (z[i] - raw[i]) * keep * keep; }
  const gx = new Float32Array(total), gy = new Float32Array(total), face = new Float32Array(total);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (dist[i] <= 0) continue;
    const l = x > 0 ? z[i - 1] : z[i], r = x < width - 1 ? z[i + 1] : z[i], u = y > 0 ? z[i - width] : z[i], d = y < height - 1 ? z[i + width] : z[i];
    gx[i] = Math.max(-SLOPE_MAX, Math.min(SLOPE_MAX, (r - l) / 2));
    gy[i] = Math.max(-SLOPE_MAX, Math.min(SLOPE_MAX, (d - u) / 2));
    face[i] = 1 / Math.sqrt(1 + gx[i] * gx[i] + gy[i] * gy[i]);
  }
  /* Arc length from the part's centre, so a round part maps symmetrically and the lattice is not skewed to one side. */
  const ox = count ? Math.round(cx / count) : width >> 1, oy = count ? Math.round(cy / count) : height >> 1;
  const u = new Float32Array(total), v = new Float32Array(total), step = (g: number) => Math.sqrt(1 + g * g);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    u[row + ox] = ox;
    for (let x = ox + 1; x < width; x++) u[row + x] = u[row + x - 1] + step(gx[row + x]);
    for (let x = ox - 1; x >= 0; x--) u[row + x] = u[row + x + 1] - step(gx[row + x]);
  }
  for (let x = 0; x < width; x++) {
    v[oy * width + x] = oy;
    for (let y = oy + 1; y < height; y++) v[y * width + x] = v[(y - 1) * width + x] + step(gy[y * width + x]);
    for (let y = oy - 1; y >= 0; y--) v[y * width + x] = v[(y + 1) * width + x] - step(gy[y * width + x]);
  }
  /* Each row and column is measured on its own; smoothing across them keeps the lattice from shearing into streaks. */
  const shearR = Math.max(2, Math.round(Math.min(width, height) / 80));
  boxAlong(u, width, height, shearR, true);
  boxAlong(v, width, height, shearR, false);
  const all = new Uint32Array(count);
  let n = 0;
  for (let i = 0; i < total; i++) if (dist[i] > 0 && n < count) all[n++] = i;
  const inside = all.subarray(0, n), screen = new Float32Array(n * 4), stretch = new Float32Array(n);
  /* The map's Jacobian, once: every frame only moves the lattice, the surface stays. */
  for (let k = 0; k < n; k++) {
    const i = inside[k], r = Math.min(total - 1, i + 1), l = Math.max(0, i - 1), d = Math.min(total - 1, i + width), t = Math.max(0, i - width);
    const ux = (u[r] - u[l]) / 2, uy = (u[d] - u[t]) / 2, vx = (v[r] - v[l]) / 2, vy = (v[d] - v[t]) / 2, det = ux * vy - uy * vx;
    if (Math.abs(det) < 1e-3) continue;
    screen[k * 4] = vy / det; screen[k * 4 + 1] = -uy / det; screen[k * 4 + 2] = -vx / det; screen[k * 4 + 3] = ux / det;
    stretch[k] = Math.max(Math.hypot(ux, uy), Math.hypot(vx, vy));
  }
  return {width, height, inside, u, v, face, screen, stretch};
}

const hash = (a: number, b: number) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };

/** One frame of the dots: `rgba` (the field's size) gets the colour `ink` where a dot sits. `rise` (pixels of surface)
 *  moves the lattice up; `time` (seconds) lets each dot twinkle on its own. `spacing` and `radius` are surface pixels. */
export function drawWrapDots(field: WrapField, rgba: Uint8ClampedArray, ink: [number, number, number], spacing: number, radius: number, rise: number, time: number): void {
  rgba.fill(0);
  const {inside, u, v, face, screen, stretch} = field, inv = 1 / spacing;
  for (let k = 0; k < inside.length; k++) {
    const st = stretch[k];
    if (!st) continue;
    /* Where the lattice is squeezed under about four pixels it fades out. */
    const g = Math.min(1, Math.max(0, (spacing / st - 3) / 4)), fade = g * g * (3 - 2 * g);
    if (fade <= 0) continue;
    const i = inside[k], fu = u[i] * inv, fv = (v[i] + rise) * inv;
    const cu = Math.floor(fu), cv = Math.floor(fv), du = (fu - cu - 0.5) * spacing, dv = (fv - cv - 0.5) * spacing;
    /* The nearest dot's offset on screen, through the map's inverse: the dot is drawn round on screen, so a map that
       shears near a corner leaves a gap, never a smeared dash. */
    const sx = screen[k * 4] * du + screen[k * 4 + 1] * dv, sy = screen[k * 4 + 2] * du + screen[k * 4 + 3] * dv, dist = Math.sqrt(sx * sx + sy * sy);
    const f = face[i], rs = radius * (0.55 + 0.45 * f);
    if (dist >= rs + 0.7) continue;
    const edge = dist <= rs - 0.7 ? 1 : (rs + 0.7 - dist) / 1.4;
    const twinkle = 0.55 + 0.45 * Math.sin(time * 3 + hash(cu, cv) * 6.283);
    const a = edge * twinkle * (0.3 + 0.7 * f) * fade;
    const p = i * 4;
    rgba[p] = ink[0]; rgba[p + 1] = ink[1]; rgba[p + 2] = ink[2]; rgba[p + 3] = Math.round(255 * Math.min(1, a));
  }
}
