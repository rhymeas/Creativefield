/**
 * Conformal chart flattening for the clean UV unwrapper: least squares conformal maps
 * (LSCM, Lévy, Petitjean, Ray and Maillot, SIGGRAPH 2002), solved per chart with a
 * matrix-free Jacobi-preconditioned conjugate gradient. A planar projection can only keep a
 * chart flat while its normals stay within a narrow cone, so curved surfaces end up as many
 * small islands; LSCM unrolls a curved chart with little angle distortion, which lets charts
 * grow several times larger. Every result is checked (no flipped triangle, no self-overlap,
 * bounded area stretch); a chart that fails returns `null` and the caller falls back to the
 * strict planar charts.
 */

/** Exact 2D Separating Axis Theorem overlap check between triangles `A` and `B` (returns true only if interiors strictly intersect). */
export function trianglesOverlap2D(
  ax0: number, ay0: number, ax1: number, ay1: number, ax2: number, ay2: number,
  bx0: number, by0: number, bx1: number, by1: number, bx2: number, by2: number,
): boolean {
  const axesX = [-(ay1 - ay0), -(ay2 - ay1), -(ay0 - ay2), -(by1 - by0), -(by2 - by1), -(by0 - by2)];
  const axesY = [ax1 - ax0, ax2 - ax1, ax0 - ax2, bx1 - bx0, bx2 - bx1, bx0 - bx2];
  for (let k = 0; k < 6; k++) {
    const nx = axesX[k], ny = axesY[k];
    const len2 = nx * nx + ny * ny;
    if (len2 < 1e-18) continue;
    const a0 = ax0 * nx + ay0 * ny, a1 = ax1 * nx + ay1 * ny, a2 = ax2 * nx + ay2 * ny;
    const b0 = bx0 * nx + by0 * ny, b1 = bx1 * nx + by1 * ny, b2 = bx2 * nx + by2 * ny;
    const aMin = Math.min(a0, a1, a2), aMax = Math.max(a0, a1, a2);
    const bMin = Math.min(b0, b1, b2), bMax = Math.max(b0, b1, b2);
    const tol = 1e-7 * Math.sqrt(len2);
    if (aMax <= bMin + tol || bMax <= aMin + tol) return false;
  }
  return true;
}

/** A flattened chart: `local` maps a mesh vertex id to its slot; `uv` holds `(u, v)` per slot in 3D-area units. */
export interface FlatChart {
  local: Map<number, number>;
  uv: Float64Array;
}

export interface FlattenLimits {
  /** Area-weighted mean of max(r, 1/r) for r = 2D area / 3D area (default `1.35`). */
  maxMeanStretch?: number;
  /** Largest single-triangle area ratio either way (default `6`). */
  maxTriangleStretch?: number;
}

/**
 * Flattens `faces` of a mesh with LSCM. `initU`/`initV` give a starting layout per mesh vertex
 * (the chart's planar projection): it picks the two pinned vertices and warm-starts the solver.
 */
export function flattenChartLscm(
  positions: Float32Array,
  indices: Uint32Array,
  faces: number[],
  initU: (vertex: number) => number,
  initV: (vertex: number) => number,
  limits: FlattenLimits = {},
): FlatChart | null {
  const fCount = faces.length;
  if (fCount < 2) return null;
  const local = new Map<number, number>();
  const verts: number[] = [];
  const tri = new Int32Array(fCount * 3);
  for (let k = 0; k < fCount; k++) {
    for (let c = 0; c < 3; c++) {
      const vi = indices[faces[k] * 3 + c];
      let slot = local.get(vi);
      if (slot === undefined) { slot = verts.length; local.set(vi, slot); verts.push(vi); }
      tri[k * 3 + c] = slot;
    }
  }
  const n = verts.length;

  // Per triangle: LSCM coefficients W_j = (x_{j+2} - x_{j+1}) + i (y_{j+2} - y_{j+1}) in the
  // triangle's own orthonormal frame, scaled by 1 / sqrt(2 A). Residual: sum_j W_j (u_j + i v_j).
  const wr = new Float64Array(fCount * 3), wi = new Float64Array(fCount * 3), area3 = new Float64Array(fCount);
  for (let k = 0; k < fCount; k++) {
    const a = verts[tri[k * 3]] * 3, b = verts[tri[k * 3 + 1]] * 3, c = verts[tri[k * 3 + 2]] * 3;
    const e1x = positions[b] - positions[a], e1y = positions[b + 1] - positions[a + 1], e1z = positions[b + 2] - positions[a + 2];
    const e2x = positions[c] - positions[a], e2y = positions[c + 1] - positions[a + 1], e2z = positions[c + 2] - positions[a + 2];
    const l1 = Math.hypot(e1x, e1y, e1z);
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const twoA = Math.hypot(nx, ny, nz);
    area3[k] = twoA / 2;
    if (l1 < 1e-12 || twoA < 1e-14) continue; // zero weight for degenerate triangles
    const x2 = (e2x * e1x + e2y * e1y + e2z * e1z) / l1, y2 = twoA / l1;
    const xs = [0, l1, x2], ys = [0, 0, y2];
    const s = 1 / Math.sqrt(twoA);
    for (let j = 0; j < 3; j++) {
      const p = (j + 1) % 3, q = (j + 2) % 3;
      wr[k * 3 + j] = (xs[q] - xs[p]) * s;
      wi[k * 3 + j] = (ys[q] - ys[p]) * s;
    }
  }

  // Unknowns x = [u_0..u_{n-1}, v_0..v_{n-1}]; two pinned vertices fix translation, rotation and scale.
  const x = new Float64Array(2 * n);
  let pinA = 0, pinB = 0, minU = Infinity, maxU = -Infinity;
  for (let i = 0; i < n; i++) {
    x[i] = initU(verts[i]); x[n + i] = initV(verts[i]);
    if (x[i] < minU) { minU = x[i]; pinA = i; }
    if (x[i] > maxU) { maxU = x[i]; pinB = i; }
  }
  if (pinA === pinB) return null;
  const free = new Uint8Array(2 * n).fill(1);
  free[pinA] = free[n + pinA] = free[pinB] = free[n + pinB] = 0;

  /** out = Aᵀ A v (normal-equation product), zeroed at pinned unknowns. */
  const applyNormal = (v: Float64Array, out: Float64Array) => {
    out.fill(0);
    for (let k = 0; k < fCount; k++) {
      let r1 = 0, r2 = 0;
      for (let j = 0; j < 3; j++) {
        const s = tri[k * 3 + j], a = wr[k * 3 + j], b = wi[k * 3 + j];
        r1 += a * v[s] - b * v[n + s];
        r2 += b * v[s] + a * v[n + s];
      }
      for (let j = 0; j < 3; j++) {
        const s = tri[k * 3 + j], a = wr[k * 3 + j], b = wi[k * 3 + j];
        out[s] += a * r1 + b * r2;
        out[n + s] += -b * r1 + a * r2;
      }
    }
    for (let i = 0; i < 2 * n; i++) if (!free[i]) out[i] = 0;
  };

  const diag = new Float64Array(2 * n);
  for (let k = 0; k < fCount; k++) {
    for (let j = 0; j < 3; j++) {
      const s = tri[k * 3 + j], w2 = wr[k * 3 + j] ** 2 + wi[k * 3 + j] ** 2;
      diag[s] += w2; diag[n + s] += w2;
    }
  }
  for (let i = 0; i < 2 * n; i++) diag[i] = free[i] && diag[i] > 1e-30 ? 1 / diag[i] : 0;

  const r = new Float64Array(2 * n), z = new Float64Array(2 * n), p = new Float64Array(2 * n), ap = new Float64Array(2 * n);
  applyNormal(x, r);
  for (let i = 0; i < 2 * n; i++) { r[i] = -r[i]; z[i] = r[i] * diag[i]; p[i] = z[i]; }
  let rz = 0, r0 = 0;
  for (let i = 0; i < 2 * n; i++) { rz += r[i] * z[i]; r0 += r[i] * r[i]; }
  const maxIter = Math.min(4000, 6 * n + 100);
  for (let it = 0; it < maxIter && rz > 0; it++) {
    applyNormal(p, ap);
    let pap = 0;
    for (let i = 0; i < 2 * n; i++) pap += p[i] * ap[i];
    if (pap <= 1e-300) break;
    const alpha = rz / pap;
    let rr = 0;
    for (let i = 0; i < 2 * n; i++) { x[i] += alpha * p[i]; r[i] -= alpha * ap[i]; rr += r[i] * r[i]; }
    if (rr <= 1e-20 * r0 || rr < 1e-30) break;
    let rzNext = 0;
    for (let i = 0; i < 2 * n; i++) { z[i] = r[i] * diag[i]; rzNext += r[i] * z[i]; }
    const beta = rzNext / rz;
    rz = rzNext;
    for (let i = 0; i < 2 * n; i++) p[i] = z[i] + beta * p[i];
  }

  // Orientation: mirror when most of the area came out flipped, then reject any remaining flip.
  const signed = (k: number) => {
    const a = tri[k * 3], b = tri[k * 3 + 1], c = tri[k * 3 + 2];
    return ((x[b] - x[a]) * (x[n + c] - x[n + a]) - (x[c] - x[a]) * (x[n + b] - x[n + a])) / 2;
  };
  let pos = 0, neg = 0;
  for (let k = 0; k < fCount; k++) { const s = signed(k); if (s > 0) pos += s; else neg -= s; }
  if (neg > pos) for (let i = 0; i < n; i++) x[i] = -x[i];
  let total2 = 0, total3 = 0;
  const area2 = new Float64Array(fCount);
  for (let k = 0; k < fCount; k++) {
    area2[k] = signed(k);
    if (!(area2[k] > 0) && area3[k] > 1e-14) return null;
    total2 += area2[k]; total3 += area3[k];
  }
  if (!(total2 > 0) || !(total3 > 0)) return null;

  // Scale to 3D area so texel density matches the planar charts, then bound the stretch.
  const scale = Math.sqrt(total3 / total2);
  for (let i = 0; i < 2 * n; i++) x[i] *= scale;
  const maxMean = limits.maxMeanStretch ?? 1.35, maxTri = limits.maxTriangleStretch ?? 6;
  let stretch = 0;
  for (let k = 0; k < fCount; k++) {
    if (area3[k] <= 1e-14) continue;
    const ratio = (area2[k] * scale * scale) / area3[k];
    const s = Math.max(ratio, 1 / ratio);
    if (s > maxTri) return null;
    stretch += s * area3[k];
  }
  if (stretch / total3 > maxMean) return null;

  const uv = new Float64Array(2 * n);
  for (let i = 0; i < n; i++) { uv[i * 2] = x[i]; uv[i * 2 + 1] = x[n + i]; }
  return chartOverlapsItself(tri, uv, fCount) ? null : { local, uv };
}

/** True when two non-adjacent triangles of the chart overlap in UV (uniform grid + exact SAT). */
function chartOverlapsItself(tri: Int32Array, uv: Float64Array, fCount: number): boolean {
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (let i = 0; i < uv.length; i += 2) {
    if (uv[i] < minU) minU = uv[i]; if (uv[i] > maxU) maxU = uv[i];
    if (uv[i + 1] < minV) minV = uv[i + 1]; if (uv[i + 1] > maxV) maxV = uv[i + 1];
  }
  const G = Math.min(96, Math.max(4, Math.ceil(Math.sqrt(fCount))));
  const iu = G / Math.max(maxU - minU, 1e-12), iv = G / Math.max(maxV - minV, 1e-12);
  const cell = (v: number) => Math.max(0, Math.min(G - 1, Math.floor(v)));
  const buckets: number[][] = Array.from({ length: G * G }, () => []);
  const stamp = new Int32Array(fCount);
  for (let k = 0; k < fCount; k++) {
    const a = tri[k * 3], b = tri[k * 3 + 1], c = tri[k * 3 + 2];
    const au = uv[a * 2], av = uv[a * 2 + 1], bu = uv[b * 2], bv = uv[b * 2 + 1], cu = uv[c * 2], cv = uv[c * 2 + 1];
    const x0 = cell((Math.min(au, bu, cu) - minU) * iu), x1 = cell((Math.max(au, bu, cu) - minU) * iu);
    const y0 = cell((Math.min(av, bv, cv) - minV) * iv), y1 = cell((Math.max(av, bv, cv) - minV) * iv);
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const list = buckets[gy * G + gx];
        for (const j of list) {
          if (stamp[j] === k + 1) continue;
          stamp[j] = k + 1;
          const d = tri[j * 3], e = tri[j * 3 + 1], f = tri[j * 3 + 2];
          if (d === a || d === b || d === c || e === a || e === b || e === c || f === a || f === b || f === c) continue;
          if (trianglesOverlap2D(au, av, bu, bv, cu, cv, uv[d * 2], uv[d * 2 + 1], uv[e * 2], uv[e * 2 + 1], uv[f * 2], uv[f * 2 + 1])) return true;
        }
        list.push(k);
      }
    }
  }
  return false;
}
