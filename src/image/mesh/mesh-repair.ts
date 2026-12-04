/** Mesh metrics, weld + repair and crease-aware Taubin smoothing. */
import type {IndexedMesh, MeshMetrics, WeldRepairOptions} from "./mesh-core";
import {nextPow2, buildPositionClusters, IntEdgeTable, UnionFind, triangleArea2Sq, computeFaceNormals} from "./mesh-core";

/**
 * Inspects geometry topology and UV layout quality using zero-string integer edge tables
 * and a `512×512` pixel-center grid so `4px @ 1024` chart gutters never report false overlaps.
 */
export function inspectMeshMetrics(
  mesh: IndexedMesh,
  precomputed?: [Int32Array, number],
): MeshMetrics {
  const vertices = Math.floor(mesh.positions.length / 3);
  const triangles = Math.floor(mesh.indices.length / 3);
  const [clusters, uniqueVerts] = precomputed ?? buildPositionClusters(mesh.positions);
  const duplicateVertices = Math.max(0, vertices - uniqueVerts);

  const edgeTable = new IntEdgeTable(triangles * 3);
  const uf = new UnionFind(uniqueVerts);
  const seenVert = new Uint8Array(uniqueVerts);
  let degenerateTriangles = 0;

  for (let f = 0; f < triangles; f++) {
    const i0 = mesh.indices[f * 3];
    const i1 = mesh.indices[f * 3 + 1];
    const i2 = mesh.indices[f * 3 + 2];
    const c0 = clusters[i0];
    const c1 = clusters[i1];
    const c2 = clusters[i2];
    seenVert[c0] = 1;
    seenVert[c1] = 1;
    seenVert[c2] = 1;
    uf.union(c0, c1);
    uf.union(c1, c2);

    if (c0 === c1 || c1 === c2 || c2 === c0 || triangleArea2Sq(mesh.positions, i0, i1, i2) < 1e-18) {
      degenerateTriangles++;
      continue;
    }
    edgeTable.add(c0, c1, f);
    edgeTable.add(c1, c2, f);
    edgeTable.add(c2, c0, f);
  }

  let openEdges = 0;
  let nonManifoldEdges = 0;
  for (let e = 0; e < edgeTable.size; e++) {
    const cnt = edgeTable.count[e];
    if (cnt === 1) openEdges++;
    else if (cnt > 2) nonManifoldEdges++;
  }

  const rootSeen = new Uint8Array(uniqueVerts);
  let islands = 0;
  for (let i = 0; i < uniqueVerts; i++) {
    if (seenVert[i]) {
      const r = uf.find(i);
      if (!rootSeen[r]) {
        rootSeen[r] = 1;
        islands++;
      }
    }
  }

  const hasUvs = Boolean(mesh.uvs && mesh.uvs.length >= vertices * 2);
  let uvOutOfBounds = 0;
  let uvOverlapRate = 0;
  let uvCoverage = 0;

  if (hasUvs && mesh.uvs && triangles > 0) {
    for (let i = 0; i < vertices; i++) {
      const u = mesh.uvs[i * 2];
      const v = mesh.uvs[i * 2 + 1];
      if (!Number.isFinite(u) || !Number.isFinite(v) || u < -1e-4 || u > 1 + 1e-4 || v < -1e-4 || v > 1 + 1e-4) {
        uvOutOfBounds++;
      }
    }

    const N = 512;
    const grid = new Uint8Array(N * N);
    for (let f = 0; f < triangles; f++) {
      const i0 = mesh.indices[f * 3];
      const i1 = mesh.indices[f * 3 + 1];
      const i2 = mesh.indices[f * 3 + 2];
      const u0 = mesh.uvs[i0 * 2], v0 = mesh.uvs[i0 * 2 + 1];
      const u1 = mesh.uvs[i1 * 2], v1 = mesh.uvs[i1 * 2 + 1];
      const u2 = mesh.uvs[i2 * 2], v2 = mesh.uvs[i2 * 2 + 1];

      const area2 = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0);
      if (Math.abs(area2) < 1e-10 || !Number.isFinite(area2)) continue;

      const minPx = Math.max(0, Math.floor(Math.min(u0, u1, u2) * N));
      const maxPx = Math.min(N - 1, Math.floor(Math.max(u0, u1, u2) * N));
      const minPy = Math.max(0, Math.floor(Math.min(v0, v1, v2) * N));
      const maxPy = Math.min(N - 1, Math.floor(Math.max(v0, v1, v2) * N));

      const invArea2 = 1 / area2;
      let hitAny = false;
      for (let py = minPy; py <= maxPy; py++) {
        const pv = (py + 0.5) / N;
        const rowOff = py * N;
        for (let px = minPx; px <= maxPx; px++) {
          const pu = (px + 0.5) / N;
          const w0 = ((u1 - pu) * (v2 - pv) - (u2 - pu) * (v1 - pv)) * invArea2;
          const w1 = ((u2 - pu) * (v0 - pv) - (u0 - pu) * (v2 - pv)) * invArea2;
          const w2 = 1 - w0 - w1;
          if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
            const idx = rowOff + px;
            if (grid[idx] < 255) grid[idx]++;
            hitAny = true;
          }
        }
      }
      if (!hitAny) {
        const cu = Math.floor(((u0 + u1 + u2) / 3) * N);
        const cv = Math.floor(((v0 + v1 + v2) / 3) * N);
        if (cu >= 0 && cu < N && cv >= 0 && cv < N && grid[cv * N + cu] === 0) {
          grid[cv * N + cu] = 1;
        }
      }
    }

    let covered = 0;
    let overlapped = 0;
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] >= 1) {
        covered++;
        if (grid[i] >= 2) overlapped++;
      }
    }
    uvCoverage = covered / grid.length;
    uvOverlapRate = covered > 0 ? overlapped / covered : 0;
  }

  return {
    vertices,
    triangles,
    openEdges,
    nonManifoldEdges,
    degenerateTriangles,
    duplicateVertices,
    islands,
    hasUvs,
    uvOutOfBounds,
    uvOverlapRate,
    uvCoverage,
  };
}

/**
 * Welds duplicate/crack vertices spatially without heap strings, removes degenerate & duplicate
 * faces via register-sorted integer triple hashing, and filters tiny noise islands.
 */
export function weldAndRepairMesh(mesh: IndexedMesh, options: WeldRepairOptions = {}): IndexedMesh {
  const faceCount = Math.floor(mesh.indices.length / 3);
  if (mesh.positions.length === 0 || faceCount === 0) {
    return {
      positions: new Float32Array(0),
      indices: new Uint32Array(0),
      ...(options.preserveUvs && mesh.uvs ? { uvs: new Float32Array(0) } : {}),
    };
  }

  const preserveUvs = Boolean(options.preserveUvs && mesh.uvs && mesh.uvs.length > 0);
  const minIslandFrac = options.minIslandTriangleFraction ?? 0.005;
  const [clusters, uniqueCount] = buildPositionClusters(
    mesh.positions,
    options.tolerance,
    preserveUvs ? mesh.uvs : undefined,
  );

  const sumPos = new Float64Array(uniqueCount * 3);
  const counts = new Uint32Array(uniqueCount);
  const clusterUv = preserveUvs ? new Float32Array(uniqueCount * 2) : null;
  const vertCount = Math.floor(mesh.positions.length / 3);

  for (let i = 0; i < vertCount; i++) {
    const c = clusters[i];
    sumPos[c * 3] += mesh.positions[i * 3];
    sumPos[c * 3 + 1] += mesh.positions[i * 3 + 1];
    sumPos[c * 3 + 2] += mesh.positions[i * 3 + 2];
    if (clusterUv && counts[c] === 0) {
      clusterUv[c * 2] = mesh.uvs![i * 2];
      clusterUv[c * 2 + 1] = mesh.uvs![i * 2 + 1];
    }
    counts[c]++;
  }

  const clusterPos = new Float32Array(uniqueCount * 3);
  for (let c = 0; c < uniqueCount; c++) {
    const inv = counts[c] > 0 ? 1 / counts[c] : 1;
    clusterPos[c * 3] = sumPos[c * 3] * inv;
    clusterPos[c * 3 + 1] = sumPos[c * 3 + 1] * inv;
    clusterPos[c * 3 + 2] = sumPos[c * 3 + 2] * inv;
  }

  // Open-addressed deduplication of undirected vertex triples (zero strings)
  const triPow2 = nextPow2(Math.max(32, faceCount * 2));
  const slotMask = triPow2 - 1;
  const triBuckets = new Int32Array(triPow2).fill(-1);
  const seenA = new Int32Array(faceCount);
  const seenB = new Int32Array(faceCount);
  const seenC = new Int32Array(faceCount);
  let seenCount = 0;

  const keptTris = new Int32Array(faceCount * 3);
  let keptFaceCount = 0;
  const uf = new UnionFind(uniqueCount);

  for (let f = 0; f < faceCount; f++) {
    const c0 = clusters[mesh.indices[f * 3]];
    const c1 = clusters[mesh.indices[f * 3 + 1]];
    const c2 = clusters[mesh.indices[f * 3 + 2]];
    if (c0 === c1 || c1 === c2 || c2 === c0) continue;
    if (triangleArea2Sq(clusterPos, c0, c1, c2) < 1e-18) continue;

    let a = c0, b = c1, c = c2;
    if (a > b) { const t = a; a = b; b = t; }
    if (b > c) { const t = b; b = c; c = t; }
    if (a > b) { const t = a; a = b; b = t; }

    let slot = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & slotMask;
    let dup = false;
    while (true) {
      const idx = triBuckets[slot];
      if (idx === -1) {
        const sid = seenCount++;
        triBuckets[slot] = sid;
        seenA[sid] = a;
        seenB[sid] = b;
        seenC[sid] = c;
        break;
      }
      if (seenA[idx] === a && seenB[idx] === b && seenC[idx] === c) {
        dup = true;
        break;
      }
      slot = (slot + 1) & slotMask;
    }
    if (dup) continue;

    keptTris[keptFaceCount * 3] = c0;
    keptTris[keptFaceCount * 3 + 1] = c1;
    keptTris[keptFaceCount * 3 + 2] = c2;
    keptFaceCount++;
    uf.union(c0, c1);
    uf.union(c1, c2);
  }

  const rootTriCounts = new Int32Array(uniqueCount);
  let numIslands = 0;
  let maxIslandTris = 0;
  for (let f = 0; f < keptFaceCount; f++) {
    const r = uf.find(keptTris[f * 3]);
    if (rootTriCounts[r] === 0) numIslands++;
    const nextCnt = ++rootTriCounts[r];
    if (nextCnt > maxIslandTris) maxIslandTris = nextCnt;
  }
  const minKeepTris = Math.max(1, Math.floor(maxIslandTris * minIslandFrac));

  const compactMap = new Int32Array(uniqueCount).fill(-1);
  const outPositions = new Float32Array(uniqueCount * 3);
  const outUvs = clusterUv ? new Float32Array(uniqueCount * 2) : null;
  const outIndices = new Uint32Array(keptFaceCount * 3);
  let nextVert = 0;
  let nextIdx = 0;

  for (let f = 0; f < keptFaceCount; f++) {
    const c0 = keptTris[f * 3];
    if (numIslands > 1 && rootTriCounts[uf.find(c0)] < minKeepTris) continue;

    for (let k = 0; k < 3; k++) {
      const c = keptTris[f * 3 + k];
      let idx = compactMap[c];
      if (idx === -1) {
        idx = nextVert++;
        compactMap[c] = idx;
        outPositions[idx * 3] = clusterPos[c * 3];
        outPositions[idx * 3 + 1] = clusterPos[c * 3 + 1];
        outPositions[idx * 3 + 2] = clusterPos[c * 3 + 2];
        if (outUvs && clusterUv) {
          outUvs[idx * 2] = clusterUv[c * 2];
          outUvs[idx * 2 + 1] = clusterUv[c * 2 + 1];
        }
      }
      outIndices[nextIdx++] = idx;
    }
  }

  return {
    positions: outPositions.subarray(0, nextVert * 3),
    indices: outIndices.subarray(0, nextIdx),
    ...(outUvs ? { uvs: outUvs.subarray(0, nextVert * 2) } : {}),
  };
}

/**
 * Volume-preserving Taubin smoothing (`lambda` / `mu`) built on flat CSR neighbor arrays.
 * Preserves sharp CAD creases and open boundaries while removing surface staircase jitter.
 */
export function taubinSmoothCreaseAware(
  mesh: IndexedMesh,
  iterations = 4,
  lambda = 0.45,
  mu = -0.47,
  creaseDeg = 55,
): IndexedMesh {
  const vertCount = Math.floor(mesh.positions.length / 3);
  const faceCount = Math.floor(mesh.indices.length / 3);
  const pos = new Float32Array(mesh.positions);
  if (vertCount === 0 || faceCount === 0 || iterations <= 0) {
    return { ...mesh, positions: pos, indices: new Uint32Array(mesh.indices) };
  }

  const faceNormals = computeFaceNormals(pos, mesh.indices);
  const edgeTable = new IntEdgeTable(faceCount * 3);
  for (let f = 0; f < faceCount; f++) {
    const i0 = mesh.indices[f * 3];
    const i1 = mesh.indices[f * 3 + 1];
    const i2 = mesh.indices[f * 3 + 2];
    edgeTable.add(i0, i1, f);
    edgeTable.add(i1, i2, f);
    edgeTable.add(i2, i0, f);
  }

  const cosCrease = Math.cos((creaseDeg * Math.PI) / 180);
  const pinnedBoundary = new Uint8Array(vertCount);
  const totalNbrDeg = new Int32Array(vertCount);
  const creaseNbrDeg = new Int32Array(vertCount);
  const isCreaseEdge = new Uint8Array(edgeTable.size);

  for (let e = 0; e < edgeTable.size; e++) {
    const a = edgeTable.u[e];
    const b = edgeTable.v[e];
    const cnt = edgeTable.count[e];
    totalNbrDeg[a]++;
    totalNbrDeg[b]++;
    if (cnt === 1 || cnt > 2) {
      pinnedBoundary[a] = 1;
      pinnedBoundary[b] = 1;
    } else if (cnt === 2) {
      const f0 = edgeTable.f0[e];
      const f1 = edgeTable.f1[e];
      const dot =
        faceNormals[f0 * 3] * faceNormals[f1 * 3] +
        faceNormals[f0 * 3 + 1] * faceNormals[f1 * 3 + 1] +
        faceNormals[f0 * 3 + 2] * faceNormals[f1 * 3 + 2];
      if (dot < cosCrease) {
        isCreaseEdge[e] = 1;
        creaseNbrDeg[a]++;
        creaseNbrDeg[b]++;
      }
    }
  }

  // Pack all-neighbor CSR offsets and sparse 2-crease pairs inline
  const nbrStart = new Int32Array(vertCount + 1);
  for (let v = 0; v < vertCount; v++) {
    nbrStart[v + 1] = nbrStart[v] + totalNbrDeg[v];
  }
  const nbrWrite = new Int32Array(nbrStart.subarray(0, vertCount));
  const allNbrs = new Int32Array(nbrStart[vertCount]);
  const c0 = new Int32Array(vertCount).fill(-1);
  const c1 = new Int32Array(vertCount).fill(-1);

  for (let e = 0; e < edgeTable.size; e++) {
    const a = edgeTable.u[e];
    const b = edgeTable.v[e];
    allNbrs[nbrWrite[a]++] = b;
    allNbrs[nbrWrite[b]++] = a;
    if (isCreaseEdge[e]) {
      if (c0[a] === -1) c0[a] = b; else if (c1[a] === -1) c1[a] = b;
      if (c0[b] === -1) c0[b] = a; else if (c1[b] === -1) c1[b] = a;
    }
  }

  const next = new Float32Array(pos.length);
  const stepPass = (weight: number) => {
    for (let v = 0; v < vertCount; v++) {
      const vx = pos[v * 3];
      const vy = pos[v * 3 + 1];
      const vz = pos[v * 3 + 2];

      if (pinnedBoundary[v] || (creaseNbrDeg[v] > 0 && creaseNbrDeg[v] !== 2)) {
        next[v * 3] = vx;
        next[v * 3 + 1] = vy;
        next[v * 3 + 2] = vz;
        continue;
      }

      if (creaseNbrDeg[v] === 2) {
        const na = c0[v], nb = c1[v];
        const sx = (pos[na * 3] - vx) + (pos[nb * 3] - vx);
        const sy = (pos[na * 3 + 1] - vy) + (pos[nb * 3 + 1] - vy);
        const sz = (pos[na * 3 + 2] - vz) + (pos[nb * 3 + 2] - vz);
        const scale = weight * 0.5;
        next[v * 3] = vx + sx * scale;
        next[v * 3 + 1] = vy + sy * scale;
        next[v * 3 + 2] = vz + sz * scale;
        continue;
      }

      const start = nbrStart[v];
      const end = nbrStart[v + 1];
      const deg = end - start;
      if (deg === 0) {
        next[v * 3] = vx;
        next[v * 3 + 1] = vy;
        next[v * 3 + 2] = vz;
        continue;
      }

      let sx = 0, sy = 0, sz = 0;
      for (let k = start; k < end; k++) {
        const u = allNbrs[k];
        sx += pos[u * 3] - vx;
        sy += pos[u * 3 + 1] - vy;
        sz += pos[u * 3 + 2] - vz;
      }
      const scale = weight / deg;
      next[v * 3] = vx + sx * scale;
      next[v * 3 + 1] = vy + sy * scale;
      next[v * 3 + 2] = vz + sz * scale;
    }
    pos.set(next);
  };

  for (let it = 0; it < iterations; it++) {
    stepPass(lambda);
    stepPass(mu);
  }

  return {
    positions: pos,
    indices: new Uint32Array(mesh.indices),
    ...(mesh.uvs ? { uvs: new Float32Array(mesh.uvs) } : {}),
    ...(mesh.normals ? { normals: new Float32Array(mesh.normals) } : {}),
  };
}
