/** Crease-split normals, triangle-to-quad pairing and the clean quad OBJ writer. */
import type {IndexedMesh, QuadMesh} from "./mesh-core";
import {EPS, buildPositionClusters, IntEdgeTable, UnionFind, computeFaceNormals} from "./mesh-core";

/**
 * Splits vertices along crease edges (`> creaseDeg`) and UV chart seams while smoothing vertex normals
 * seamlessly across UV chart borders using spatial edge unioning and tip-angle weighting.
 */
export function computeCreaseSplitNormals(mesh: IndexedMesh, creaseDeg = 45): IndexedMesh {
  const faceCount = Math.floor(mesh.indices.length / 3);
  if (faceCount === 0 || mesh.positions.length === 0) {
    return {
      positions: new Float32Array(0),
      indices: new Uint32Array(0),
      normals: new Float32Array(0),
      ...(mesh.uvs ? { uvs: new Float32Array(0) } : {}),
    };
  }

  const cosCrease = Math.cos((creaseDeg * Math.PI) / 180);
  const faceNormals = computeFaceNormals(mesh.positions, mesh.indices);
  const [clusters] = buildPositionClusters(mesh.positions);

  // Union corners across shared spatial edges with dihedral <= creaseDeg so UV seams stay smooth!
  const cornerCount = faceCount * 3;
  const smoothUf = new UnionFind(cornerCount);
  const edgeTable = new IntEdgeTable(cornerCount);

  for (let f = 0; f < faceCount; f++) {
    const b = f * 3;
    edgeTable.add(clusters[mesh.indices[b]], clusters[mesh.indices[b + 1]], f, 0);
    edgeTable.add(clusters[mesh.indices[b + 1]], clusters[mesh.indices[b + 2]], f, 1);
    edgeTable.add(clusters[mesh.indices[b + 2]], clusters[mesh.indices[b]], f, 2);
  }

  for (let e = 0; e < edgeTable.size; e++) {
    if (edgeTable.count[e] !== 2) continue;
    const f0 = edgeTable.f0[e], f1 = edgeTable.f1[e];
    const dot =
      faceNormals[f0 * 3] * faceNormals[f1 * 3] +
      faceNormals[f0 * 3 + 1] * faceNormals[f1 * 3 + 1] +
      faceNormals[f0 * 3 + 2] * faceNormals[f1 * 3 + 2];
    if (dot < cosCrease) continue;

    const b0 = f0 * 3, c0Start = edgeTable.c0[e];
    const f0A = b0 + c0Start, f0B = b0 + ((c0Start + 1) % 3);
    const v0A = clusters[mesh.indices[f0A]], v0B = clusters[mesh.indices[f0B]];

    const b1 = f1 * 3, c1Start = edgeTable.c1[e];
    const f1A = b1 + c1Start, f1B = b1 + ((c1Start + 1) % 3);
    const v1A = clusters[mesh.indices[f1A]], v1B = clusters[mesh.indices[f1B]];

    if (v0A === v1A && v0B === v1B) {
      smoothUf.union(f0A, f1A);
      smoothUf.union(f0B, f1B);
    } else if (v0A === v1B && v0B === v1A) {
      smoothUf.union(f0A, f1B);
      smoothUf.union(f0B, f1A);
    }
  }

  // Accumulate tip-angle weighted normals per smooth group root
  const accX = new Float64Array(cornerCount);
  const accY = new Float64Array(cornerCount);
  const accZ = new Float64Array(cornerCount);

  for (let f = 0; f < faceCount; f++) {
    const b = f * 3;
    const i0 = mesh.indices[b], i1 = mesh.indices[b + 1], i2 = mesh.indices[b + 2];
    const fnx = faceNormals[f * 3], fny = faceNormals[f * 3 + 1], fnz = faceNormals[f * 3 + 2];

    const px = [mesh.positions[i0 * 3], mesh.positions[i1 * 3], mesh.positions[i2 * 3]];
    const py = [mesh.positions[i0 * 3 + 1], mesh.positions[i1 * 3 + 1], mesh.positions[i2 * 3 + 1]];
    const pz = [mesh.positions[i0 * 3 + 2], mesh.positions[i1 * 3 + 2], mesh.positions[i2 * 3 + 2]];

    for (let c = 0; c < 3; c++) {
      const cNext = (c + 1) % 3, cPrev = (c + 2) % 3;
      const e1x = px[cNext] - px[c], e1y = py[cNext] - py[c], e1z = pz[cNext] - pz[c];
      const e2x = px[cPrev] - px[c], e2y = py[cPrev] - py[c], e2z = pz[cPrev] - pz[c];
      const l1 = Math.sqrt(e1x * e1x + e1y * e1y + e1z * e1z);
      const l2 = Math.sqrt(e2x * e2x + e2y * e2y + e2z * e2z);
      let angle = 1;
      if (l1 > EPS && l2 > EPS) {
        const cosA = Math.min(1, Math.max(-1, (e1x * e2x + e1y * e2y + e1z * e2z) / (l1 * l2)));
        angle = Math.acos(cosA);
      }
      const root = smoothUf.find(b + c);
      accX[root] += fnx * angle;
      accY[root] += fny * angle;
      accZ[root] += fnz * angle;
    }
  }

  // Output vertex key must include both smooth group AND quantized UV (if present)
  const hasUvs = Boolean(mesh.uvs && mesh.uvs.length > 0);
  const outKeyMap = new Map<string, number>();
  const outPositions: number[] = [];
  const outNormals: number[] = [];
  const outUvs: number[] = [];
  const outIndices = new Uint32Array(cornerCount);

  for (let c = 0; c < cornerCount; c++) {
    const origV = mesh.indices[c];
    const root = smoothUf.find(c);
    const uq = hasUvs ? Math.round(mesh.uvs![origV * 2] * 100_000) : 0;
    const vq = hasUvs ? Math.round(mesh.uvs![origV * 2 + 1] * 100_000) : 0;
    const key = hasUvs ? `${root}:${uq}:${vq}` : `${root}`;

    let outIdx = outKeyMap.get(key);
    if (outIdx === undefined) {
      outIdx = Math.floor(outPositions.length / 3);
      outKeyMap.set(key, outIdx);
      outPositions.push(mesh.positions[origV * 3], mesh.positions[origV * 3 + 1], mesh.positions[origV * 3 + 2]);
      const nx = accX[root], ny = accY[root], nz = accZ[root];
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      outNormals.push(nx / len, ny / len, nz / len);
      if (hasUvs) outUvs.push(mesh.uvs![origV * 2], mesh.uvs![origV * 2 + 1]);
    }
    outIndices[c] = outIdx;
  }

  return {
    positions: new Float32Array(outPositions),
    indices: outIndices,
    normals: new Float32Array(outNormals),
    ...(hasUvs ? { uvs: new Float32Array(outUvs) } : {}),
  };
}

function pairCleanQuadsInternal(
  mesh: IndexedMesh,
  maxPlanarDeg: number,
  buildFaces: boolean,
): QuadMesh {
  const faceCount = Math.floor(mesh.indices.length / 3);
  if (faceCount === 0) {
    return {
      positions: new Float32Array(mesh.positions),
      faces: [],
      quadCount: 0,
      triCount: 0,
      quadRatio: 0,
      ...(mesh.uvs ? { uvs: new Float32Array(mesh.uvs) } : {}),
      ...(mesh.normals ? { normals: new Float32Array(mesh.normals) } : {}),
    };
  }

  const faceNormals = computeFaceNormals(mesh.positions, mesh.indices);
  const [clusters] = buildPositionClusters(mesh.positions);
  const cosPlanar = Math.cos((maxPlanarDeg * Math.PI) / 180);
  const edgeTable = new IntEdgeTable(faceCount * 3);

  for (let f = 0; f < faceCount; f++) {
    const b = f * 3;
    edgeTable.add(clusters[mesh.indices[b]], clusters[mesh.indices[b + 1]], f, 0);
    edgeTable.add(clusters[mesh.indices[b + 1]], clusters[mesh.indices[b + 2]], f, 1);
    edgeTable.add(clusters[mesh.indices[b + 2]], clusters[mesh.indices[b]], f, 2);
  }

  const candF0 = new Int32Array(edgeTable.size);
  const candF1 = new Int32Array(edgeTable.size);
  const candQ0 = new Int32Array(edgeTable.size);
  const candQ1 = new Int32Array(edgeTable.size);
  const candQ2 = new Int32Array(edgeTable.size);
  const candQ3 = new Int32Array(edgeTable.size);
  const candScore = new Float32Array(edgeTable.size);
  let candCount = 0;

  for (let e = 0; e < edgeTable.size; e++) {
    if (edgeTable.count[e] !== 2) continue;
    const f0 = edgeTable.f0[e], f1 = edgeTable.f1[e];
    const nDot =
      faceNormals[f0 * 3] * faceNormals[f1 * 3] +
      faceNormals[f0 * 3 + 1] * faceNormals[f1 * 3 + 1] +
      faceNormals[f0 * 3 + 2] * faceNormals[f1 * 3 + 2];
    if (nDot < cosPlanar) continue;

    const k0 = edgeTable.c0[e], k1 = edgeTable.c1[e];
    const q0 = mesh.indices[f0 * 3 + k0];
    const q2 = mesh.indices[f0 * 3 + ((k0 + 1) % 3)];
    const q3 = mesh.indices[f0 * 3 + ((k0 + 2) % 3)];
    const q1 = mesh.indices[f1 * 3 + ((k1 + 2) % 3)];
    const c0 = clusters[q0], c1 = clusters[q1], c2 = clusters[q2], c3 = clusters[q3];
    if (c0 === c1 || c1 === c2 || c2 === c3 || c3 === c0 || c0 === c2 || c1 === c3) continue;

    const avgNx = faceNormals[f0 * 3] + faceNormals[f1 * 3];
    const avgNy = faceNormals[f0 * 3 + 1] + faceNormals[f1 * 3 + 1];
    const avgNz = faceNormals[f0 * 3 + 2] + faceNormals[f1 * 3 + 2];
    const r0 = q0, r1 = q1, r2 = q2, r3 = q3;

    const ring = [r0, r1, r2, r3];
    let convex = true;
    let orthoScore = 0;
    let perim = 0;
    for (let k = 0; k < 4; k++) {
      const prev = ring[(k + 3) % 4], curr = ring[k], next = ring[(k + 1) % 4];
      const ix = mesh.positions[curr * 3] - mesh.positions[prev * 3];
      const iy = mesh.positions[curr * 3 + 1] - mesh.positions[prev * 3 + 1];
      const iz = mesh.positions[curr * 3 + 2] - mesh.positions[prev * 3 + 2];
      const ox = mesh.positions[next * 3] - mesh.positions[curr * 3];
      const oy = mesh.positions[next * 3 + 1] - mesh.positions[curr * 3 + 1];
      const oz = mesh.positions[next * 3 + 2] - mesh.positions[curr * 3 + 2];
      const lIn = Math.sqrt(ix * ix + iy * iy + iz * iz);
      const lOut = Math.sqrt(ox * ox + oy * oy + oz * oz);
      perim += lOut;
      if (lIn < EPS || lOut < EPS) { convex = false; break; }
      const turn = (iy * oz - iz * oy) * avgNx + (iz * ox - ix * oz) * avgNy + (ix * oy - iy * ox) * avgNz;
      if (turn <= lIn * lOut * 0.08) { convex = false; break; }
      orthoScore += 1 - Math.abs((ix * ox + iy * oy + iz * oz) / (lIn * lOut));
    }
    if (!convex) continue;

    const dx = mesh.positions[q2 * 3] - mesh.positions[q0 * 3];
    const dy = mesh.positions[q2 * 3 + 1] - mesh.positions[q0 * 3 + 1];
    const dz = mesh.positions[q2 * 3 + 2] - mesh.positions[q0 * 3 + 2];
    const diagLen = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const diagBonus = Math.min(1.6, diagLen / Math.max(perim * 0.25, EPS));

    const cid = candCount++;
    candF0[cid] = f0; candF1[cid] = f1;
    candQ0[cid] = r0; candQ1[cid] = r1; candQ2[cid] = r2; candQ3[cid] = r3;
    candScore[cid] = nDot * (0.25 + orthoScore * 0.25) * diagBonus;
  }

  const order = new Int32Array(candCount);
  for (let i = 0; i < candCount; i++) order[i] = i;
  order.sort((a, b) => candScore[b] - candScore[a]);

  const paired = new Uint8Array(faceCount);
  const faces: Uint32Array[] = [];
  let quadCount = 0;

  for (let i = 0; i < candCount; i++) {
    const cid = order[i];
    const f0 = candF0[cid], f1 = candF1[cid];
    if (paired[f0] || paired[f1]) continue;
    paired[f0] = 1;
    paired[f1] = 1;
    quadCount++;
    if (buildFaces) faces.push(new Uint32Array([candQ0[cid], candQ1[cid], candQ2[cid], candQ3[cid]]));
  }

  let triCount = 0;
  for (let f = 0; f < faceCount; f++) {
    if (paired[f]) continue;
    triCount++;
    if (buildFaces) faces.push(new Uint32Array([mesh.indices[f * 3], mesh.indices[f * 3 + 1], mesh.indices[f * 3 + 2]]));
  }

  const totalOut = quadCount + triCount;
  return {
    positions: buildFaces ? new Float32Array(mesh.positions) : mesh.positions,
    ...(buildFaces && mesh.uvs ? { uvs: new Float32Array(mesh.uvs) } : {}),
    ...(buildFaces && mesh.normals ? { normals: new Float32Array(mesh.normals) } : {}),
    faces,
    quadCount,
    triCount,
    quadRatio: totalOut > 0 ? quadCount / totalOut : 0,
  };
}

/** Fast non-allocating quad count summary used by metrics & UI without allocating OBJ face buffers. */
export function countCleanQuads(
  mesh: IndexedMesh,
  maxPlanarDeg = 38,
): { quadCount: number; triCount: number; quadRatio: number } {
  const res = pairCleanQuadsInternal(mesh, maxPlanarDeg, false);
  return { quadCount: res.quadCount, triCount: res.triCount, quadRatio: res.quadRatio };
}

/**
 * Pairs adjacent coplanar triangles into clean convex quads across spatial diagonal edges
 * (works seamlessly across UV and crease-normal splits).
 */
export function pairTrianglesToQuads(mesh: IndexedMesh, maxPlanarDeg = 38): QuadMesh {
  return pairCleanQuadsInternal(mesh, maxPlanarDeg, true);
}

/**
 * Formats a `QuadMesh` into a standard Wavefront `.obj` string supporting both 4-vertex quads
 * and remaining 3-vertex triangles, including `vt` and `vn` attributes when present.
 */
export function formatCleanQuadObj(quadMesh: QuadMesh, objectName = "ComfyFieldMesh"): string {
  const lines: string[] = [
    "# CreativeField Clean Quad OBJ",
    `# quads=${quadMesh.quadCount} tris=${quadMesh.triCount}`,
    `o ${objectName.replace(/\s+/g, "_")}`,
  ];
  const vertCount = Math.floor(quadMesh.positions.length / 3);
  const hasUvs = Boolean(quadMesh.uvs && quadMesh.uvs.length >= vertCount * 2);
  const hasNormals = Boolean(quadMesh.normals && quadMesh.normals.length >= vertCount * 3);

  for (let i = 0; i < vertCount; i++) {
    lines.push(
      `v ${quadMesh.positions[i * 3].toFixed(6)} ${quadMesh.positions[i * 3 + 1].toFixed(6)} ${quadMesh.positions[i * 3 + 2].toFixed(6)}`,
    );
  }
  if (hasUvs && quadMesh.uvs) {
    for (let i = 0; i < vertCount; i++) {
      lines.push(`vt ${quadMesh.uvs[i * 2].toFixed(6)} ${quadMesh.uvs[i * 2 + 1].toFixed(6)}`);
    }
  }
  if (hasNormals && quadMesh.normals) {
    for (let i = 0; i < vertCount; i++) {
      lines.push(`vn ${quadMesh.normals[i * 3].toFixed(6)} ${quadMesh.normals[i * 3 + 1].toFixed(6)} ${quadMesh.normals[i * 3 + 2].toFixed(6)}`);
    }
  }

  for (let fi = 0; fi < quadMesh.faces.length; fi++) {
    const f = quadMesh.faces[fi];
    const parts: string[] = [];
    for (let k = 0; k < f.length; k++) {
      const idx = f[k] + 1;
      if (hasUvs && hasNormals) parts.push(`${idx}/${idx}/${idx}`);
      else if (hasUvs) parts.push(`${idx}/${idx}`);
      else if (hasNormals) parts.push(`${idx}//${idx}`);
      else parts.push(`${idx}`);
    }
    lines.push(`f ${parts.join(" ")}`);
  }

  return lines.join("\n") + "\n";
}
