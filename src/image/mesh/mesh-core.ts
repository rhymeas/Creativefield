/** Shared mesh types, spatial clustering, integer edge tables and face normals for the clean-mesh pipeline. */


export interface IndexedMesh {
  positions: Float32Array;
  indices: Uint32Array;
  uvs?: Float32Array;
  normals?: Float32Array;
}

export interface MeshMetrics {
  vertices: number;
  triangles: number;
  openEdges: number;
  nonManifoldEdges: number;
  degenerateTriangles: number;
  duplicateVertices: number;
  islands: number;
  hasUvs: boolean;
  uvOutOfBounds: number;
  uvOverlapRate: number;
  uvCoverage: number;
}

export interface WeldRepairOptions {
  /** Positional snap tolerance. Defaults to `max(1e-6, bboxDiagonal * 1e-5)`. */
  tolerance?: number;
  /** Drop isolated islands smaller than this fraction of the largest island (default `0.005`). */
  minIslandTriangleFraction?: number;
  /** Preserve existing UV seams when true (splits welded verts whose UVs differ > 1e-4). */
  preserveUvs?: boolean;
}

export interface DecimateOptions {
  targetFaces: number;
  /** Dihedral angle (degrees) above which an edge is treated as a sharp CAD crease (default `35`). */
  featureCreaseDeg?: number;
  /** Weight multiplier for sharp crease planes (default `12`). */
  featureWeight?: number;
  /** Weight multiplier for open boundary planes (default `24`). */
  boundaryWeight?: number;
}

export interface CleanUvOptions {
  /** Texel padding around each UV island in pixels at `atlasSize` (default `4`). */
  gutterPx?: number;
  /** Target texture size used to convert `gutterPx` into normalized UV margin (default `1024`). */
  atlasSize?: number;
  /** Maximum angular deviation inside a single chart (degrees, default `42`). */
  chartAngleDeg?: number;
  /** `"lscm"` (default): wide charts flattened conformally, planar fallback; `"planar"`: planar charts only. */
  flatten?: "lscm" | "planar";
}

export interface QuadMesh {
  positions: Float32Array;
  uvs?: Float32Array;
  normals?: Float32Array;
  faces: Uint32Array[];
  quadCount: number;
  triCount: number;
  quadRatio: number;
}

export const EPS = 1e-12;

export function nextPow2(v: number): number {
  let p = 1;
  while (p < v) p <<= 1;
  return p;
}

export function bboxDiagonal(positions: Float32Array): number {
  const n = Math.floor(positions.length / 3);
  if (n === 0) return 0;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const dx = maxX - minX, dy = maxY - minY, dz = maxZ - minZ;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Zero-allocation open-addressed spatial hash clustering across 27 neighbor cells.
 * When `uvs` is provided, vertices are merged only if their UVs also match within `1e-4`.
 */
export function buildPositionClusters(
  positions: Float32Array,
  tol?: number,
  uvs?: Float32Array,
): [Int32Array, number] {
  const n = Math.floor(positions.length / 3);
  const canonical = new Int32Array(n);
  if (n === 0) return [canonical, 0];

  const diag = bboxDiagonal(positions);
  const actualTol = tol ?? Math.max(1e-6, diag * 1e-5);
  const cell = Math.max(actualTol * 2, 1e-7);
  const invCell = 1 / cell;
  const tolSq = actualTol * actualTol;

  const pow2 = nextPow2(Math.max(32, n * 2));
  const mask = pow2 - 1;
  const cellHead = new Int32Array(pow2).fill(-1);
  const repNext = new Int32Array(n).fill(-1);
  const repX = new Float64Array(n);
  const repY = new Float64Array(n);
  const repZ = new Float64Array(n);
  const repU = uvs ? new Float32Array(n) : null;
  const repV = uvs ? new Float32Array(n) : null;
  let repCount = 0;

  for (let i = 0; i < n; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    const u = repU ? uvs![i * 2] : 0;
    const v = repV ? uvs![i * 2 + 1] : 0;
    const cx = Math.floor(x * invCell);
    const cy = Math.floor(y * invCell);
    const cz = Math.floor(z * invCell);

    let found = -1;
    let bestDistSq = tolSq;
    for (let dx = -1; dx <= 1; dx++) {
      const h1 = Math.imul(cx + dx, 73856093);
      for (let dy = -1; dy <= 1; dy++) {
        const h2 = h1 ^ Math.imul(cy + dy, 19349663);
        for (let dz = -1; dz <= 1; dz++) {
          const slot = (h2 ^ Math.imul(cz + dz, 83492791)) & mask;
          let r = cellHead[slot];
          while (r !== -1) {
            const ddx = x - repX[r];
            const ddy = y - repY[r];
            const ddz = z - repZ[r];
            const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
            if (d2 <= bestDistSq) {
              if (!repU || (Math.abs(u - repU[r]) <= 1e-4 && Math.abs(v - repV![r]) <= 1e-4)) {
                bestDistSq = d2;
                found = r;
              }
            }
            r = repNext[r];
          }
        }
      }
    }

    if (found === -1) {
      found = repCount++;
      repX[found] = x;
      repY[found] = y;
      repZ[found] = z;
      if (repU) {
        repU[found] = u;
        repV![found] = v;
      }
      const slot =
        (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ Math.imul(cz, 83492791)) & mask;
      repNext[found] = cellHead[slot];
      cellHead[slot] = found;
    }
    canonical[i] = found;
  }

  return [canonical, repCount];
}

/**
 * Zero-string open-addressed edge table storing `(u < v)` endpoints plus up to 2 incident
 * triangles inline (with a sparse overflow Map only for rare `count > 2` non-manifold edges).
 */
export class IntEdgeTable {
  readonly mask: number;
  readonly buckets: Int32Array;
  readonly u: Int32Array;
  readonly v: Int32Array;
  readonly f0: Int32Array;
  readonly f1: Int32Array;
  readonly c0: Uint8Array;
  readonly c1: Uint8Array;
  readonly count: Uint16Array;
  readonly overflow = new Map<number, number[]>();
  size = 0;

  constructor(maxEdgesEstimate: number) {
    const cap = Math.max(16, maxEdgesEstimate);
    const pow2 = nextPow2(cap * 2);
    this.mask = pow2 - 1;
    this.buckets = new Int32Array(pow2).fill(-1);
    this.u = new Int32Array(cap);
    this.v = new Int32Array(cap);
    this.f0 = new Int32Array(cap).fill(-1);
    this.f1 = new Int32Array(cap).fill(-1);
    this.c0 = new Uint8Array(cap);
    this.c1 = new Uint8Array(cap);
    this.count = new Uint16Array(cap);
  }

  add(a: number, b: number, face: number, cornerCode = 0): number {
    const min = a < b ? a : b;
    const max = a < b ? b : a;
    let slot = (Math.imul(min, 73856093) ^ Math.imul(max, 83492791)) & this.mask;
    while (true) {
      const idx = this.buckets[slot];
      if (idx === -1) {
        const eid = this.size++;
        this.buckets[slot] = eid;
        this.u[eid] = min;
        this.v[eid] = max;
        this.f0[eid] = face;
        this.c0[eid] = cornerCode;
        this.count[eid] = 1;
        return eid;
      }
      if (this.u[idx] === min && this.v[idx] === max) {
        const cnt = this.count[idx];
        if (cnt === 1) {
          this.f1[idx] = face;
          this.c1[idx] = cornerCode;
        } else if (cnt === 2) {
          this.overflow.set(idx, [this.f0[idx], this.f1[idx], face]);
        } else {
          this.overflow.get(idx)!.push(face);
        }
        if (cnt < 65535) this.count[idx] = cnt + 1;
        return idx;
      }
      slot = (slot + 1) & this.mask;
    }
  }
}

export class UnionFind {
  readonly parent: Int32Array;
  constructor(size: number) {
    this.parent = new Int32Array(size);
    for (let i = 0; i < size; i++) this.parent[i] = i;
  }
  find(x: number): number {
    let r = x;
    while (this.parent[r] !== r) r = this.parent[r];
    while (this.parent[x] !== r) {
      const next = this.parent[x];
      this.parent[x] = r;
      x = next;
    }
    return r;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[rb] = ra;
  }
}

export function triangleArea2Sq(
  positions: Float32Array,
  i0: number,
  i1: number,
  i2: number,
): number {
  const ax = positions[i0 * 3];
  const ay = positions[i0 * 3 + 1];
  const az = positions[i0 * 3 + 2];
  const bx = positions[i1 * 3] - ax;
  const by = positions[i1 * 3 + 1] - ay;
  const bz = positions[i1 * 3 + 2] - az;
  const cx = positions[i2 * 3] - ax;
  const cy = positions[i2 * 3 + 1] - ay;
  const cz = positions[i2 * 3 + 2] - az;
  const nx = by * cz - bz * cy;
  const ny = bz * cx - bx * cz;
  const nz = bx * cy - by * cx;
  return nx * nx + ny * ny + nz * nz;
}

export function computeFaceNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const faceCount = Math.floor(indices.length / 3);
  const out = new Float32Array(faceCount * 3);
  for (let f = 0; f < faceCount; f++) {
    const i0 = indices[f * 3];
    const i1 = indices[f * 3 + 1];
    const i2 = indices[f * 3 + 2];
    const ax = positions[i0 * 3];
    const ay = positions[i0 * 3 + 1];
    const az = positions[i0 * 3 + 2];
    const bx = positions[i1 * 3] - ax;
    const by = positions[i1 * 3 + 1] - ay;
    const bz = positions[i1 * 3 + 2] - az;
    const cx = positions[i2 * 3] - ax;
    const cy = positions[i2 * 3 + 1] - ay;
    const cz = positions[i2 * 3 + 2] - az;
    const nx = by * cz - bz * cy;
    const ny = bz * cx - bx * cz;
    const nz = bx * cy - by * cx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len > EPS) {
      const inv = 1 / len;
      out[f * 3] = nx * inv;
      out[f * 3 + 1] = ny * inv;
      out[f * 3 + 2] = nz * inv;
    } else {
      out[f * 3 + 1] = 1;
    }
  }
  return out;
}
