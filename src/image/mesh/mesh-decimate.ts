/** Scale-invariant Link-Condition QEM decimation that keeps sharp creases and open boundaries. */
import type {IndexedMesh, DecimateOptions} from "./mesh-core";
import {EPS, IntEdgeTable, computeFaceNormals} from "./mesh-core";

function addPlaneQuadric(q: Float64Array, offset: number, a: number, b: number, c: number, d: number, weight: number): void {
  q[offset + 0] += weight * a * a;
  q[offset + 1] += weight * a * b;
  q[offset + 2] += weight * a * c;
  q[offset + 3] += weight * a * d;
  q[offset + 4] += weight * b * b;
  q[offset + 5] += weight * b * c;
  q[offset + 6] += weight * b * d;
  q[offset + 7] += weight * c * c;
  q[offset + 8] += weight * c * d;
  q[offset + 9] += weight * d * d;
}

function evalQuadricError(q: Float64Array, x: number, y: number, z: number): number {
  const err =
    q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x +
    q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y +
    q[7] * z * z + 2 * q[8] * z +
    q[9];
  return err > 0 ? err : 0;
}

let optX = 0, optY = 0, optZ = 0, optCost = 0;

function solveQuadricOptimal(
  q: Float64Array,
  p0x: number, p0y: number, p0z: number,
  p1x: number, p1y: number, p1z: number,
): void {
  const a00 = q[0], a01 = q[1], a02 = q[2];
  const a11 = q[4], a12 = q[5], a22 = q[7];
  const b0 = -q[3], b1 = -q[6], b2 = -q[8];

  const det =
    a00 * (a11 * a22 - a12 * a12) -
    a01 * (a01 * a22 - a12 * a02) +
    a02 * (a01 * a12 - a11 * a02);

  let bestX = (p0x + p1x) * 0.5;
  let bestY = (p0y + p1y) * 0.5;
  let bestZ = (p0z + p1z) * 0.5;
  let bestErr = evalQuadricError(q, bestX, bestY, bestZ);

  const trace = a00 + a11 + a22;
  const detScale = trace * trace * trace;
  if (detScale > 1e-36 && Math.abs(det) > 1e-7 * detScale) {
    const inv = 1 / det;
    const ox =
      (b0 * (a11 * a22 - a12 * a12) - a01 * (b1 * a22 - a12 * b2) + a02 * (b1 * a12 - a11 * b2)) * inv;
    const oy =
      (a00 * (b1 * a22 - a12 * b2) - b0 * (a01 * a22 - a12 * a02) + a02 * (a01 * b2 - b1 * a02)) * inv;
    const oz =
      (a00 * (a11 * b2 - b1 * a12) - a01 * (a01 * b2 - b1 * a02) + b0 * (a01 * a12 - a11 * a02)) * inv;
    const ex = p1x - p0x, ey = p1y - p0y, ez = p1z - p0z;
    const dx = ox - bestX, dy = oy - bestY, dz = oz - bestZ;
    if (
      Number.isFinite(ox) && Number.isFinite(oy) && Number.isFinite(oz) &&
      (dx * dx + dy * dy + dz * dz) <= (ex * ex + ey * ey + ez * ez) * 6.25
    ) {
      const oErr = evalQuadricError(q, ox, oy, oz);
      if (oErr <= bestErr) {
        optX = ox; optY = oy; optZ = oz; optCost = oErr;
        return;
      }
    }
  }

  const e0 = evalQuadricError(q, p0x, p0y, p0z);
  if (e0 < bestErr) { bestErr = e0; bestX = p0x; bestY = p0y; bestZ = p0z; }
  const e1 = evalQuadricError(q, p1x, p1y, p1z);
  if (e1 < bestErr) { bestErr = e1; bestX = p1x; bestY = p1y; bestZ = p1z; }
  optX = bestX; optY = bestY; optZ = bestZ; optCost = bestErr;
}

/** Flat typed-array binary min-heap with hole-filling sift and zero per-operation heap allocations. */
class TypedEdgeHeap {
  private cap: number;
  size = 0;
  private costs: Float64Array;
  private u: Int32Array;
  private v: Int32Array;
  private verU: Int32Array;
  private verV: Int32Array;
  private x: Float64Array;
  private y: Float64Array;
  private z: Float64Array;

  popCost = 0;
  popU = 0;
  popV = 0;
  popVerU = 0;
  popVerV = 0;
  popX = 0;
  popY = 0;
  popZ = 0;

  constructor(initialCapacity: number) {
    this.cap = Math.max(64, initialCapacity);
    this.costs = new Float64Array(this.cap);
    this.u = new Int32Array(this.cap);
    this.v = new Int32Array(this.cap);
    this.verU = new Int32Array(this.cap);
    this.verV = new Int32Array(this.cap);
    this.x = new Float64Array(this.cap);
    this.y = new Float64Array(this.cap);
    this.z = new Float64Array(this.cap);
  }

  private grow(): void {
    const nc = this.cap * 2;
    const growF64 = (a: Float64Array) => { const n = new Float64Array(nc); n.set(a); return n; };
    const growI32 = (a: Int32Array) => { const n = new Int32Array(nc); n.set(a); return n; };
    this.cap = nc;
    this.costs = growF64(this.costs);
    this.u = growI32(this.u);
    this.v = growI32(this.v);
    this.verU = growI32(this.verU);
    this.verV = growI32(this.verV);
    this.x = growF64(this.x);
    this.y = growF64(this.y);
    this.z = growF64(this.z);
  }

  push(cost: number, u: number, v: number, vu: number, vv: number, x: number, y: number, z: number): void {
    if (this.size >= this.cap) this.grow();
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (cost >= this.costs[p]) break;
      this.costs[i] = this.costs[p];
      this.u[i] = this.u[p];
      this.v[i] = this.v[p];
      this.verU[i] = this.verU[p];
      this.verV[i] = this.verV[p];
      this.x[i] = this.x[p];
      this.y[i] = this.y[p];
      this.z[i] = this.z[p];
      i = p;
    }
    this.costs[i] = cost;
    this.u[i] = u;
    this.v[i] = v;
    this.verU[i] = vu;
    this.verV[i] = vv;
    this.x[i] = x;
    this.y[i] = y;
    this.z[i] = z;
  }

  popInto(): boolean {
    const n = this.size;
    if (n === 0) return false;
    this.popCost = this.costs[0];
    this.popU = this.u[0];
    this.popV = this.v[0];
    this.popVerU = this.verU[0];
    this.popVerV = this.verV[0];
    this.popX = this.x[0];
    this.popY = this.y[0];
    this.popZ = this.z[0];

    const last = --this.size;
    if (last > 0) {
      const tc = this.costs[last], tu = this.u[last], tv = this.v[last];
      const tvu = this.verU[last], tvv = this.verV[last];
      const tx = this.x[last], ty = this.y[last], tz = this.z[last];
      let i = 0;
      const half = last >> 1;
      while (i < half) {
        let min = (i << 1) + 1;
        const r = min + 1;
        if (r < last && this.costs[r] < this.costs[min]) min = r;
        if (tc <= this.costs[min]) break;
        this.costs[i] = this.costs[min];
        this.u[i] = this.u[min];
        this.v[i] = this.v[min];
        this.verU[i] = this.verU[min];
        this.verV[i] = this.verV[min];
        this.x[i] = this.x[min];
        this.y[i] = this.y[min];
        this.z[i] = this.z[min];
        i = min;
      }
      this.costs[i] = tc;
      this.u[i] = tu;
      this.v[i] = tv;
      this.verU[i] = tvu;
      this.verV[i] = tvv;
      this.x[i] = tx;
      this.y[i] = ty;
      this.z[i] = tz;
    }
    return true;
  }
}

/**
 * Scale-invariant Garland-Heckbert QEM decimation using intrusive corner lists, Link Condition
 * topology preservation, symmetric crease walls, and endpoint fallbacks for safe reduction.
 */
export function decimateQemFeaturePreserving(mesh: IndexedMesh, options: DecimateOptions): IndexedMesh {
  const startFaces = Math.floor(mesh.indices.length / 3);
  const vertCount = Math.floor(mesh.positions.length / 3);
  const targetFaces = Math.max(4, Math.floor(options.targetFaces));

  if (vertCount === 0 || startFaces <= targetFaces) {
    return {
      positions: new Float32Array(mesh.positions),
      indices: new Uint32Array(mesh.indices),
    };
  }

  const featureCreaseDeg = options.featureCreaseDeg ?? 35;
  const featureWeight = options.featureWeight ?? 12;
  const boundaryWeight = options.boundaryWeight ?? 24;
  const cosCrease = Math.cos((featureCreaseDeg * Math.PI) / 180);

  const pos = new Float64Array(vertCount * 3);
  for (let i = 0; i < pos.length; i++) pos[i] = mesh.positions[i];

  const triVerts = new Int32Array(mesh.indices);
  const triAlive = new Uint8Array(startFaces).fill(1);
  const vertAlive = new Uint8Array(vertCount).fill(1);
  const vertVer = new Int32Array(vertCount);
  const quadrics = new Float64Array(vertCount * 10);
  const qSum = new Float64Array(10);

  // Intrusive doubly-linked corner lists for O(1) 1-ring traversal and collapse updates
  const cornerCount = startFaces * 3;
  const vertHead = new Int32Array(vertCount).fill(-1);
  const nextC = new Int32Array(cornerCount).fill(-1);
  const prevC = new Int32Array(cornerCount).fill(-1);

  const linkCorner = (v: number, c: number) => {
    const h = vertHead[v];
    nextC[c] = h;
    prevC[c] = -1;
    if (h !== -1) prevC[h] = c;
    vertHead[v] = c;
  };
  const unlinkCorner = (v: number, c: number) => {
    const p = prevC[c];
    const n = nextC[c];
    if (p !== -1) nextC[p] = n; else vertHead[v] = n;
    if (n !== -1) prevC[n] = p;
    prevC[c] = -1;
    nextC[c] = -1;
  };

  const edgeTable = new IntEdgeTable(startFaces * 3);

  for (let f = 0; f < startFaces; f++) {
    const b = f * 3;
    const i0 = triVerts[b], i1 = triVerts[b + 1], i2 = triVerts[b + 2];
    if (i0 === i1 || i1 === i2 || i2 === i0) {
      triAlive[f] = 0;
      continue;
    }
    linkCorner(i0, b);
    linkCorner(i1, b + 1);
    linkCorner(i2, b + 2);

    const ax = pos[i0 * 3], ay = pos[i0 * 3 + 1], az = pos[i0 * 3 + 2];
    const bx = pos[i1 * 3] - ax, by = pos[i1 * 3 + 1] - ay, bz = pos[i1 * 3 + 2] - az;
    const cx = pos[i2 * 3] - ax, cy = pos[i2 * 3 + 1] - ay, cz = pos[i2 * 3 + 2] - az;
    const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx;
    const area2 = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (area2 > EPS) {
      const invA2 = 1 / area2;
      const a = nx * invA2, bN = ny * invA2, cN = nz * invA2;
      const d = -(a * ax + bN * ay + cN * az);
      const area = area2 * 0.5;
      addPlaneQuadric(quadrics, i0 * 10, a, bN, cN, d, area);
      addPlaneQuadric(quadrics, i1 * 10, a, bN, cN, d, area);
      addPlaneQuadric(quadrics, i2 * 10, a, bN, cN, d, area);
    }

    edgeTable.add(i0, i1, f);
    edgeTable.add(i1, i2, f);
    edgeTable.add(i2, i0, f);
  }

  const faceNormals = computeFaceNormals(mesh.positions, mesh.indices);

  const addPerpWall = (u: number, v: number, faceIdx: number, weight: number, elenSq: number) => {
    const ex = pos[v * 3] - pos[u * 3], ey = pos[v * 3 + 1] - pos[u * 3 + 1], ez = pos[v * 3 + 2] - pos[u * 3 + 2];
    const fnx = faceNormals[faceIdx * 3], fny = faceNormals[faceIdx * 3 + 1], fnz = faceNormals[faceIdx * 3 + 2];
    let px = ey * fnz - ez * fny, py = ez * fnx - ex * fnz, pz = ex * fny - ey * fnx;
    const plen = Math.sqrt(px * px + py * py + pz * pz);
    if (plen < EPS) return;
    const invP = 1 / plen;
    px *= invP; py *= invP; pz *= invP;
    const pd = -(px * pos[u * 3] + py * pos[u * 3 + 1] + pz * pos[u * 3 + 2]);
    const scaled = weight * elenSq;
    addPlaneQuadric(quadrics, u * 10, px, py, pz, pd, scaled);
    addPlaneQuadric(quadrics, v * 10, px, py, pz, pd, scaled);
  };

  for (let e = 0; e < edgeTable.size; e++) {
    const cnt = edgeTable.count[e];
    const u = edgeTable.u[e], v = edgeTable.v[e];
    const ex = pos[v * 3] - pos[u * 3], ey = pos[v * 3 + 1] - pos[u * 3 + 1], ez = pos[v * 3 + 2] - pos[u * 3 + 2];
    const elenSq = ex * ex + ey * ey + ez * ez;
    if (elenSq < EPS * EPS) continue;

    if (cnt === 1) {
      addPerpWall(u, v, edgeTable.f0[e], boundaryWeight, elenSq);
    } else if (cnt === 2) {
      const f0 = edgeTable.f0[e], f1 = edgeTable.f1[e];
      const dot =
        faceNormals[f0 * 3] * faceNormals[f1 * 3] +
        faceNormals[f0 * 3 + 1] * faceNormals[f1 * 3 + 1] +
        faceNormals[f0 * 3 + 2] * faceNormals[f1 * 3 + 2];
      if (dot < cosCrease) {
        const w = featureWeight * (1 - dot) * 0.5;
        addPerpWall(u, v, f0, w, elenSq);
        addPerpWall(u, v, f1, w, elenSq);
      }
    }
  }

  const heap = new TypedEdgeHeap(Math.max(edgeTable.size + 1024, Math.floor(edgeTable.size * 1.3)));
  const pushEdge = (u: number, v: number) => {
    const a = u < v ? u : v;
    const b = u < v ? v : u;
    for (let k = 0; k < 10; k++) qSum[k] = quadrics[a * 10 + k] + quadrics[b * 10 + k];
    solveQuadricOptimal(
      qSum,
      pos[a * 3], pos[a * 3 + 1], pos[a * 3 + 2],
      pos[b * 3], pos[b * 3 + 1], pos[b * 3 + 2],
    );
    heap.push(optCost, a, b, vertVer[a], vertVer[b], optX, optY, optZ);
  };

  for (let e = 0; e < edgeTable.size; e++) {
    pushEdge(edgeTable.u[e], edgeTable.v[e]);
  }

  const stampMark = new Int32Array(vertCount);
  const stampVMark = new Int32Array(vertCount);
  let stampId = 1;

  // Topology Link Condition: |commonNeighbors(u, v)| === |incidentFaces(u, v)|
  const passesLinkCondition = (u: number, v: number): boolean => {
    const uTag = stampId++;
    let c = vertHead[u];
    while (c !== -1) {
      const f = Math.floor(c / 3);
      if (triAlive[f]) {
        const b = f * 3;
        for (let k = 0; k < 3; k++) {
          const w = triVerts[b + k];
          if (w !== u && w !== v) stampMark[w] = uTag;
        }
      }
      c = nextC[c];
    }

    const commonTag = stampId++;
    let commonVerts = 0;
    let sharedFaces = 0;
    c = vertHead[v];
    while (c !== -1) {
      const f = Math.floor(c / 3);
      if (triAlive[f]) {
        const b = f * 3;
        const i0 = triVerts[b], i1 = triVerts[b + 1], i2 = triVerts[b + 2];
        if (i0 === u || i1 === u || i2 === u) sharedFaces++;
        for (let k = 0; k < 3; k++) {
          const w = triVerts[b + k];
          if (w !== u && w !== v && stampMark[w] === uTag && stampVMark[w] !== commonTag) {
            stampVMark[w] = commonTag;
            commonVerts++;
          }
        }
      }
      c = nextC[c];
    }
    return sharedFaces > 0 && commonVerts === sharedFaces;
  };

  const causesFoldover = (keep: number, drop: number, nx: number, ny: number, nz: number): boolean => {
    for (let pass = 0; pass < 2; pass++) {
      const checkVert = pass === 0 ? keep : drop;
      let c = vertHead[checkVert];
      while (c !== -1) {
        const f = Math.floor(c / 3);
        c = nextC[c];
        if (!triAlive[f]) continue;
        const base = f * 3;
        const i0 = triVerts[base], i1 = triVerts[base + 1], i2 = triVerts[base + 2];
        const hasKeep = i0 === keep || i1 === keep || i2 === keep;
        const hasDrop = i0 === drop || i1 === drop || i2 === drop;
        if (hasKeep && hasDrop) continue;

        const ox0 = pos[i0 * 3], oy0 = pos[i0 * 3 + 1], oz0 = pos[i0 * 3 + 2];
        const obx = pos[i1 * 3] - ox0, oby = pos[i1 * 3 + 1] - oy0, obz = pos[i1 * 3 + 2] - oz0;
        const ocx = pos[i2 * 3] - ox0, ocy = pos[i2 * 3 + 1] - oy0, ocz = pos[i2 * 3 + 2] - oz0;
        const onx = oby * ocz - obz * ocy;
        const ony = obz * ocx - obx * ocz;
        const onz = obx * ocy - oby * ocx;

        const m0x = i0 === keep || i0 === drop ? nx : pos[i0 * 3];
        const m0y = i0 === keep || i0 === drop ? ny : pos[i0 * 3 + 1];
        const m0z = i0 === keep || i0 === drop ? nz : pos[i0 * 3 + 2];
        const m1x = i1 === keep || i1 === drop ? nx : pos[i1 * 3];
        const m1y = i1 === keep || i1 === drop ? ny : pos[i1 * 3 + 1];
        const m1z = i1 === keep || i1 === drop ? nz : pos[i1 * 3 + 2];
        const m2x = i2 === keep || i2 === drop ? nx : pos[i2 * 3];
        const m2y = i2 === keep || i2 === drop ? ny : pos[i2 * 3 + 1];
        const m2z = i2 === keep || i2 === drop ? nz : pos[i2 * 3 + 2];

        const mbx = m1x - m0x, mby = m1y - m0y, mbz = m1z - m0z;
        const mcx = m2x - m0x, mcy = m2y - m0y, mcz = m2z - m0z;
        const nnx = mby * mcz - mbz * mcy;
        const nny = mbz * mcx - mbx * mcz;
        const nnz = mbx * mcy - mby * mcx;

        const dot = onx * nnx + ony * nny + onz * nnz;
        if (dot <= 0) return true;
        const oSq = onx * onx + ony * ony + onz * onz;
        const nSq = nnx * nnx + nny * nny + nnz * nnz;
        const denomSq = oSq * nSq;
        if (denomSq <= 1e-32 || dot * dot <= denomSq * 0.0625) return true;
      }
    }
    return false;
  };

  let aliveFaces = startFaces;
  while (aliveFaces > targetFaces && heap.popInto()) {
    const u = heap.popU, v = heap.popV;
    if (!vertAlive[u] || !vertAlive[v]) continue;
    if (vertVer[u] !== heap.popVerU || vertVer[v] !== heap.popVerV) continue;

    if (!passesLinkCondition(u, v)) continue;

    let nx = heap.popX, ny = heap.popY, nz = heap.popZ;
    if (causesFoldover(u, v, nx, ny, nz)) {
      if (!causesFoldover(u, v, pos[u * 3], pos[u * 3 + 1], pos[u * 3 + 2])) {
        nx = pos[u * 3]; ny = pos[u * 3 + 1]; nz = pos[u * 3 + 2];
      } else if (!causesFoldover(u, v, pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2])) {
        nx = pos[v * 3]; ny = pos[v * 3 + 1]; nz = pos[v * 3 + 2];
      } else {
        continue;
      }
    }

    // Collapse v -> u
    pos[u * 3] = nx; pos[u * 3 + 1] = ny; pos[u * 3 + 2] = nz;
    for (let k = 0; k < 10; k++) quadrics[u * 10 + k] += quadrics[v * 10 + k];
    vertAlive[v] = 0;
    vertVer[u]++;

    let c = vertHead[v];
    while (c !== -1) {
      const next = nextC[c];
      const f = Math.floor(c / 3);
      if (!triAlive[f]) {
        unlinkCorner(v, c);
        c = next;
        continue;
      }
      const base = f * 3;
      const hasU = triVerts[base] === u || triVerts[base + 1] === u || triVerts[base + 2] === u;
      if (hasU) {
        triAlive[f] = 0;
        aliveFaces--;
        unlinkCorner(triVerts[base], base);
        unlinkCorner(triVerts[base + 1], base + 1);
        unlinkCorner(triVerts[base + 2], base + 2);
      } else {
        unlinkCorner(v, c);
        triVerts[c] = u;
        linkCorner(u, c);
      }
      c = next;
    }

    // Push updated 1-ring incident edges of u using timestamp deduplication
    const ringTag = stampId++;
    c = vertHead[u];
    while (c !== -1) {
      const f = Math.floor(c / 3);
      if (triAlive[f]) {
        const base = f * 3;
        for (let k = 0; k < 3; k++) {
          const w = triVerts[base + k];
          if (w !== u && vertAlive[w] && stampMark[w] !== ringTag) {
            stampMark[w] = ringTag;
            pushEdge(u, w);
          }
        }
      }
      c = nextC[c];
    }
  }

  const remap = new Int32Array(vertCount).fill(-1);
  const outPositions = new Float32Array(vertCount * 3);
  const outIndices = new Uint32Array(startFaces * 3);
  let nextVert = 0;
  let nextIdx = 0;

  for (let f = 0; f < startFaces; f++) {
    if (!triAlive[f]) continue;
    const base = f * 3;
    const a = triVerts[base], b = triVerts[base + 1], c = triVerts[base + 2];
    if (a === b || b === c || c === a) continue;
    for (let k = 0; k < 3; k++) {
      const v = triVerts[base + k];
      let idx = remap[v];
      if (idx === -1) {
        idx = nextVert++;
        remap[v] = idx;
        outPositions[idx * 3] = pos[v * 3];
        outPositions[idx * 3 + 1] = pos[v * 3 + 1];
        outPositions[idx * 3 + 2] = pos[v * 3 + 2];
      }
      outIndices[nextIdx++] = idx;
    }
  }

  return {
    positions: outPositions.subarray(0, nextVert * 3),
    indices: outIndices.subarray(0, nextIdx),
  };
}
