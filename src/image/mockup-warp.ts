/** Live projective 4-corner mockup & surface-displacement warp engine (shared math for FotoField).
 *  Uses closed-form 8-DOF homography inversion + O(n) separable surface gradient lighting. */

export type MockupCorner = { x: number; y: number };
export type MockupQuad = [MockupCorner, MockupCorner, MockupCorner, MockupCorner]; // TL, TR, BR, BL

export type MockupWarp = {
  quad: MockupQuad;
  /** Displacement magnitude in document pixels (0..40) driven by underlying surface slope. */
  displacement: number;
  /** Surface shading transfer [0..1]: darkens valleys / lifts highlights from underlying luminance. */
  shade: number;
};

/** 2D orientation cross product magnitude: >0 if (b-a) -> (c-b) turns consistently in Y-down screen space. */
function cross2(a: MockupCorner, b: MockupCorner, c: MockupCorner): number {
  return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
}

/** Strict convexity check ensuring non-degenerate, non-bowtie quads. */
export function isConvexQuad(quad: MockupQuad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const c = cross2(quad[i], quad[(i + 1) % 4], quad[(i + 2) % 4]);
    if (Math.abs(c) < 1e-4) return false;
    const s = c > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/** Initialize 4 mockup corners directly onto a layer's transformed bounding corners (TL, TR, BR, BL). */
export function defaultMockupQuad(layer: {
  x: number;
  y: number;
  w: number;
  h: number;
  scale: number;
  rotation: number;
  flipX?: boolean;
}): MockupQuad {
  const hw = (layer.w * layer.scale) / 2;
  const hh = (layer.h * layer.scale) / 2;
  const rad = (layer.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const corner = (sx: number, sy: number): MockupCorner => {
    const lx = (layer.flipX ? -sx : sx) * hw;
    const ly = sy * hh;
    return {
      x: Math.round((layer.x + lx * cos - ly * sin) * 100) / 100,
      y: Math.round((layer.y + lx * sin + ly * cos) * 100) / 100,
    };
  };
  return [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
}

/** Solve 8x8 projective system mapping unit square [0..1]^2 -> quad and return 3x3 inverse matrix H^-1.
 *  Returns null if the quad is degenerate or singular. */
export function solveInverseHomography(quad: MockupQuad): Float64Array | null {
  const src: Array<[number, number]> = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  // Augmented 8x9 matrix [A | b]
  const A = Array.from({ length: 8 }, () => new Float64Array(9));
  for (let i = 0; i < 4; i++) {
    const [u, v] = src[i];
    const { x, y } = quad[i];
    const r0 = A[2 * i];
    r0[0] = u;
    r0[1] = v;
    r0[2] = 1;
    r0[6] = -u * x;
    r0[7] = -v * x;
    r0[8] = x;

    const r1 = A[2 * i + 1];
    r1[3] = u;
    r1[4] = v;
    r1[5] = 1;
    r1[6] = -u * y;
    r1[7] = -v * y;
    r1[8] = y;
  }

  // Gaussian elimination with partial pivoting
  for (let col = 0; col < 8; col++) {
    let pivot = col;
    let best = Math.abs(A[col][col]);
    for (let row = col + 1; row < 8; row++) {
      const mag = Math.abs(A[row][col]);
      if (mag > best) {
        best = mag;
        pivot = row;
      }
    }
    if (best < 1e-10) return null;
    if (pivot !== col) {
      const tmp = A[col];
      A[col] = A[pivot];
      A[pivot] = tmp;
    }
    const diag = A[col][col];
    for (let k = col; k < 9; k++) A[col][k] /= diag;
    for (let row = 0; row < 8; row++) {
      if (row === col) continue;
      const factor = A[row][col];
      if (factor === 0) continue;
      for (let k = col; k < 9; k++) A[row][k] -= factor * A[col][k];
    }
  }

  const a = A[0][8],
    b = A[1][8],
    c = A[2][8];
  const d = A[3][8],
    e = A[4][8],
    f = A[5][8];
  const g = A[6][8],
    h = A[7][8];

  // Invert 3x3 forward matrix via exact adjugate / determinant
  const c00 = e - f * h;
  const c01 = c * h - b;
  const c02 = b * f - c * e;
  const c10 = f * g - d;
  const c11 = a - c * g;
  const c12 = c * d - a * f;
  const c20 = d * h - e * g;
  const c21 = b * g - a * h;
  const c22 = a * e - b * d;

  const det = a * c00 + b * c10 + c * c20;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-10) return null;
  const invDet = 1 / det;

  return new Float64Array([
    c00 * invDet,
    c01 * invDet,
    c02 * invDet,
    c10 * invDet,
    c11 * invDet,
    c12 * invDet,
    c20 * invDet,
    c21 * invDet,
    c22 * invDet,
  ]);
}

export function projectWithInverse(Hinv: Float64Array, x: number, y: number): { u: number; v: number } | null {
  const denom = Hinv[6] * x + Hinv[7] * y + Hinv[8];
  if (Math.abs(denom) < 1e-9) return null;
  return {
    u: (Hinv[0] * x + Hinv[1] * y + Hinv[2]) / denom,
    v: (Hinv[3] * x + Hinv[4] * y + Hinv[5]) / denom,
  };
}

/** O(w*h) separable 1D box-smoothed Rec.709 luminance + central-difference surface gradients. */
export function computeSurfaceField(
  surfaceRgba: Uint8ClampedArray,
  w: number,
  h: number,
  blurRadius = 2,
): { lum: Float32Array; gx: Float32Array; gy: Float32Array; meanLum: number } {
  const n = w * h;
  const raw = new Float32Array(n);
  let sumAll = 0;
  let opaqueCount = 0;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const l = 0.2126 * surfaceRgba[p] + 0.7152 * surfaceRgba[p + 1] + 0.0722 * surfaceRgba[p + 2];
    raw[i] = l;
    if (surfaceRgba[p + 3] > 16) {
      sumAll += l;
      opaqueCount++;
    }
  }
  const meanLum = opaqueCount > 0 ? Math.max(12, sumAll / opaqueCount) : 128;

  const r = Math.max(0, Math.round(blurRadius));
  let lum: Float32Array;
  if (r === 0) {
    lum = raw;
  } else {
    const tmp = new Float32Array(n);
    lum = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = 0;
      let cnt = 0;
      for (let x = 0; x <= Math.min(r, w - 1); x++) {
        sum += raw[row + x];
        cnt++;
      }
      for (let x = 0; x < w; x++) {
        tmp[row + x] = sum / cnt;
        if (x - r >= 0) {
          sum -= raw[row + x - r];
          cnt--;
        }
        if (x + r + 1 < w) {
          sum += raw[row + x + r + 1];
          cnt++;
        }
      }
    }
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let cnt = 0;
      for (let y = 0; y <= Math.min(r, h - 1); y++) {
        sum += tmp[y * w + x];
        cnt++;
      }
      for (let y = 0; y < h; y++) {
        lum[y * w + x] = sum / cnt;
        if (y - r >= 0) {
          sum -= tmp[(y - r) * w + x];
          cnt--;
        }
        if (y + r + 1 < h) {
          sum += tmp[(y + r + 1) * w + x];
          cnt++;
        }
      }
    }
  }

  const gx = new Float32Array(n);
  const gy = new Float32Array(n);
  const scale = 1 / 255;
  for (let y = 0; y < h; y++) {
    const ym = Math.max(0, y - 1) * w;
    const y0 = y * w;
    const yp = Math.min(h - 1, y + 1) * w;
    for (let x = 0; x < w; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(w - 1, x + 1);
      gx[y0 + x] = (lum[y0 + xp] - lum[y0 + xm]) * 0.5 * scale;
      gy[y0 + x] = (lum[yp + x] - lum[ym + x]) * 0.5 * scale;
    }
  }
  return { lum, gx, gy, meanLum };
}

export function quadBounds(quad: MockupQuad, docW: number, docH: number): { x: number; y: number; w: number; h: number } | null {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const pt of quad) {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return null;
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  const x = Math.max(0, Math.floor(minX) - 2);
  const y = Math.max(0, Math.floor(minY) - 2);
  const x2 = Math.min(docW, Math.ceil(maxX) + 2);
  const y2 = Math.min(docH, Math.ceil(maxY) + 2);
  const w = x2 - x;
  const h = y2 - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** Render projective + surface-displaced + shaded mockup pixels inside the tight quad AABB.
 *  `surfacePatch` must match `bounds` size (`bounds.w * bounds.h * 4`) when provided. */
export function warpMockupPixels(
  source: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  surfacePatch: Uint8ClampedArray | null,
  docW: number,
  docH: number,
  warp: MockupWarp,
): { data: Uint8ClampedArray; bounds: { x: number; y: number; w: number; h: number } } | null {
  if (srcW < 1 || srcH < 1 || !isConvexQuad(warp.quad)) return null;
  const Hinv = solveInverseHomography(warp.quad);
  const bounds = quadBounds(warp.quad, docW, docH);
  if (!Hinv || !bounds) return null;

  const bw = bounds.w;
  const bh = bounds.h;
  const out = new Uint8ClampedArray(bw * bh * 4);
  const dispPx = Math.max(0, Math.min(40, warp.displacement));
  const shadeAmt = Math.max(0, Math.min(1, warp.shade));
  const field = surfacePatch && surfacePatch.length >= bw * bh * 4 ? computeSurfaceField(surfacePatch, bw, bh, 2) : null;

  // Characteristic UV step per screen pixel to map pixel displacement accurately into UV
  const spanU = Math.max(8, Math.hypot(warp.quad[1].x - warp.quad[0].x, warp.quad[1].y - warp.quad[0].y));
  const spanV = Math.max(8, Math.hypot(warp.quad[3].x - warp.quad[0].x, warp.quad[3].y - warp.quad[0].y));
  const dispScaleU = (dispPx * 6) / spanU;
  const dispScaleV = (dispPx * 6) / spanV;
  const aaU = 1 / spanU;
  const aaV = 1 / spanV;

  for (let ly = 0; ly < bh; ly++) {
    const wy = bounds.y + ly + 0.5;
    const row = ly * bw;
    for (let lx = 0; lx < bw; lx++) {
      const wx = bounds.x + lx + 0.5;
      const denom = Hinv[6] * wx + Hinv[7] * wy + Hinv[8];
      if (Math.abs(denom) < 1e-9) continue;
      let u = (Hinv[0] * wx + Hinv[1] * wy + Hinv[2]) / denom;
      let v = (Hinv[3] * wx + Hinv[4] * wy + Hinv[5]) / denom;

      const idx = row + lx;
      if (field && dispPx > 0) {
        u += field.gx[idx] * dispScaleU;
        v += field.gy[idx] * dispScaleV;
      }

      if (u < -aaU || u > 1 + aaU || v < -aaV || v > 1 + aaV) continue;

      const edgeX = u < 0 ? 1 + u / aaU : u > 1 ? 1 - (u - 1) / aaU : 1;
      const edgeY = v < 0 ? 1 + v / aaV : v > 1 ? 1 - (v - 1) / aaV : 1;
      const edgeAlpha = Math.max(0, Math.min(1, edgeX)) * Math.max(0, Math.min(1, edgeY));
      if (edgeAlpha <= 0) continue;

      const uc = Math.max(0, Math.min(1, u));
      const vc = Math.max(0, Math.min(1, v));
      const fx = uc * (srcW - 1);
      const fy = vc * (srcH - 1);
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const y1 = Math.min(srcH - 1, y0 + 1);
      const tx = fx - x0;
      const ty = fy - y0;

      const p00 = (y0 * srcW + x0) * 4;
      const p10 = (y0 * srcW + x1) * 4;
      const p01 = (y1 * srcW + x0) * 4;
      const p11 = (y1 * srcW + x1) * 4;

      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;

      const a = source[p00 + 3] * w00 + source[p10 + 3] * w10 + source[p01 + 3] * w01 + source[p11 + 3] * w11;
      if (a <= 0.5) continue;

      let r = source[p00] * w00 + source[p10] * w10 + source[p01] * w01 + source[p11] * w11;
      let g = source[p00 + 1] * w00 + source[p10 + 1] * w10 + source[p01 + 1] * w01 + source[p11 + 1] * w11;
      let b = source[p00 + 2] * w00 + source[p10 + 2] * w10 + source[p01 + 2] * w01 + source[p11 + 2] * w11;

      if (field && shadeAmt > 0) {
        const ratio = Math.max(0.35, Math.min(1.35, field.lum[idx] / field.meanLum));
        const light = 1 - shadeAmt + shadeAmt * ratio;
        r = Math.min(255, r * light);
        g = Math.min(255, g * light);
        b = Math.min(255, b * light);
      }

      const dp = idx * 4;
      out[dp] = Math.round(r);
      out[dp + 1] = Math.round(g);
      out[dp + 2] = Math.round(b);
      out[dp + 3] = Math.round(a * edgeAlpha);
    }
  }

  return { data: out, bounds };
}
