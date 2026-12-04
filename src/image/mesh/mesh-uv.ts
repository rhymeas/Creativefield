/** Clean UV charts: dihedral chart growing, exact 2D-SAT overlap pruning, small-chart merging and atlas packing. */
import type {IndexedMesh, CleanUvOptions} from "./mesh-core";
import {IntEdgeTable, computeFaceNormals} from "./mesh-core";
import {flattenChartLscm, trianglesOverlap2D, type FlatChart} from "./uv-flatten";

/**
 * Generates clean non-overlapping UV islands via dihedral-ordered chart growing,
 * exact 2D SAT triangle-triangle overlap pruning, small-chart merging, and adaptive
 * padded packing that guarantees near-0% UV overlap. With `flatten: "lscm"` (default) each seed first
 * tries a wide chart flattened conformally (uv-flatten.ts); only when that fails does it fall back to the
 * strict planar chart, so curved surfaces get a few large islands instead of many small ones.
 */
export function unwrapCleanUvs(mesh: IndexedMesh, options: CleanUvOptions = {}): IndexedMesh {
  const faceCount = Math.floor(mesh.indices.length / 3);
  if (faceCount === 0 || mesh.positions.length === 0) {
    return {
      positions: new Float32Array(0),
      indices: new Uint32Array(0),
      uvs: new Float32Array(0),
    };
  }

  const gutterPx = options.gutterPx ?? 4;
  const atlasSize = options.atlasSize ?? 1024;
  const chartAngleDeg = options.chartAngleDeg ?? 42;
  const cosChart = Math.cos((chartAngleDeg * Math.PI) / 180);
  const flattenLscm = (options.flatten ?? "lscm") === "lscm";

  const faceNormals = computeFaceNormals(mesh.positions, mesh.indices);
  const edgeTable = new IntEdgeTable(faceCount * 3);
  const triAdj = new Int32Array(faceCount * 3).fill(-1);

  for (let f = 0; f < faceCount; f++) {
    const i0 = mesh.indices[f * 3], i1 = mesh.indices[f * 3 + 1], i2 = mesh.indices[f * 3 + 2];
    edgeTable.add(i0, i1, f, 0);
    edgeTable.add(i1, i2, f, 1);
    edgeTable.add(i2, i0, f, 2);
  }
  for (let e = 0; e < edgeTable.size; e++) {
    if (edgeTable.count[e] === 2) {
      const f0 = edgeTable.f0[e], f1 = edgeTable.f1[e];
      triAdj[f0 * 3 + edgeTable.c0[e]] = f1;
      triAdj[f1 * 3 + edgeTable.c1[e]] = f0;
    }
  }

  const orthoBasis = (nx: number, ny: number, nz: number): [number, number, number, number, number, number] => {
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    let rx = 0, ry = 1, rz = 0;
    if (ay > 0.9 || (ax < 0.1 && az < 0.1)) { rx = 1; ry = 0; rz = 0; }
    let tx = ry * nz - rz * ny, ty = rz * nx - rx * nz, tz = rx * ny - ry * nx;
    const tlen = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
    tx /= tlen; ty /= tlen; tz /= tlen;
    return [tx, ty, tz, ny * tz - nz * ty, nz * tx - nx * tz, nx * ty - ny * tx];
  };

  const sharesVertex = (fa: number, fb: number): boolean => {
    const a0 = mesh.indices[fa * 3], a1 = mesh.indices[fa * 3 + 1], a2 = mesh.indices[fa * 3 + 2];
    const b0 = mesh.indices[fb * 3], b1 = mesh.indices[fb * 3 + 1], b2 = mesh.indices[fb * 3 + 2];
    return (
      a0 === b0 || a0 === b1 || a0 === b2 ||
      a1 === b0 || a1 === b1 || a1 === b2 ||
      a2 === b0 || a2 === b1 || a2 === b2
    );
  };

  /** Returns the non-overlapping subset of `faces` in tangent frame `(tx, bx)`, or filters collided faces cleanly. */
  const filterNonOverlappingFaces = (
    faces: number[],
    tx: number, ty: number, tz: number,
    bx: number, by: number, bz: number,
  ): { kept: number[]; rejected: number[] } => {
    if (faces.length <= 1) return { kept: faces, rejected: [] };
    const n = faces.length;
    const u0a = new Float64Array(n), v0a = new Float64Array(n);
    const u1a = new Float64Array(n), v1a = new Float64Array(n);
    const u2a = new Float64Array(n), v2a = new Float64Array(n);
    let gMinU = Infinity, gMaxU = -Infinity, gMinV = Infinity, gMaxV = -Infinity;

    for (let i = 0; i < n; i++) {
      const f = faces[i];
      const j0 = mesh.indices[f * 3], j1 = mesh.indices[f * 3 + 1], j2 = mesh.indices[f * 3 + 2];
      const x0 = mesh.positions[j0 * 3] * tx + mesh.positions[j0 * 3 + 1] * ty + mesh.positions[j0 * 3 + 2] * tz;
      const y0 = mesh.positions[j0 * 3] * bx + mesh.positions[j0 * 3 + 1] * by + mesh.positions[j0 * 3 + 2] * bz;
      const x1 = mesh.positions[j1 * 3] * tx + mesh.positions[j1 * 3 + 1] * ty + mesh.positions[j1 * 3 + 2] * tz;
      const y1 = mesh.positions[j1 * 3] * bx + mesh.positions[j1 * 3 + 1] * by + mesh.positions[j1 * 3 + 2] * bz;
      const x2 = mesh.positions[j2 * 3] * tx + mesh.positions[j2 * 3 + 1] * ty + mesh.positions[j2 * 3 + 2] * tz;
      const y2 = mesh.positions[j2 * 3] * bx + mesh.positions[j2 * 3 + 1] * by + mesh.positions[j2 * 3 + 2] * bz;
      u0a[i] = x0; v0a[i] = y0; u1a[i] = x1; v1a[i] = y1; u2a[i] = x2; v2a[i] = y2;
      gMinU = Math.min(gMinU, x0, x1, x2); gMaxU = Math.max(gMaxU, x0, x1, x2);
      gMinV = Math.min(gMinV, y0, y1, y2); gMaxV = Math.max(gMaxV, y0, y1, y2);
    }

    const G = Math.min(32, Math.max(4, Math.ceil(Math.sqrt(n))));
    const invU = G / Math.max(gMaxU - gMinU, 1e-6);
    const invV = G / Math.max(gMaxV - gMinV, 1e-6);
    const clampG = (v: number) => Math.max(0, Math.min(G - 1, v));
    const gridBuckets: number[][] = Array.from({ length: G * G }, () => []);
    const testStamp = new Int32Array(n);
    let stamp = 1;

    const kept: number[] = [];
    const rejected: number[] = [];

    for (let i = 0; i < n; i++) {
      const f = faces[i];
      const ax0 = u0a[i], ay0 = v0a[i], ax1 = u1a[i], ay1 = v1a[i], ax2 = u2a[i], ay2 = v2a[i];
      const area2 = (ax1 - ax0) * (ay2 - ay0) - (ax2 - ax0) * (ay1 - ay0);
      if (i > 0 && area2 <= 1e-10) {
        rejected.push(f);
        continue;
      }

      const cx0 = clampG(Math.floor((Math.min(ax0, ax1, ax2) - gMinU) * invU));
      const cx1 = clampG(Math.floor((Math.max(ax0, ax1, ax2) - gMinU) * invU));
      const cy0 = clampG(Math.floor((Math.min(ay0, ay1, ay2) - gMinV) * invV));
      const cy1 = clampG(Math.floor((Math.max(ay0, ay1, ay2) - gMinV) * invV));

      let collides = false;
      if (i > 0) {
        const s = stamp++;
        for (let cy = cy0; cy <= cy1 && !collides; cy++) {
          for (let cx = cx0; cx <= cx1 && !collides; cx++) {
            const list = gridBuckets[cy * G + cx];
            for (let k = 0; k < list.length; k++) {
              const j = list[k];
              if (testStamp[j] === s) continue;
              testStamp[j] = s;
              if (sharesVertex(f, faces[j])) continue;
              if (trianglesOverlap2D(ax0, ay0, ax1, ay1, ax2, ay2, u0a[j], v0a[j], u1a[j], v1a[j], u2a[j], v2a[j])) {
                collides = true;
                break;
              }
            }
          }
        }
      }

      if (collides) {
        rejected.push(f);
      } else {
        kept.push(f);
        for (let cy = cy0; cy <= cy1; cy++) {
          for (let cx = cx0; cx <= cx1; cx++) {
            gridBuckets[cy * G + cx].push(i);
          }
        }
      }
    }
    return { kept, rejected };
  };

  interface Chart {
    id: number;
    faces: number[];
    tx: number; ty: number; tz: number;
    bx: number; by: number; bz: number;
    avgNx: number; avgNy: number; avgNz: number;
    minU: number; minV: number; maxU: number; maxV: number;
    w: number; h: number;
    packX: number; packY: number;
    alive: boolean;
    /** Conformal layout from uv-flatten.ts; when absent the chart uses its planar basis. */
    flat?: FlatChart;
  }

  const assigned = new Uint8Array(faceCount);
  const faceChart = new Int32Array(faceCount).fill(-1);
  const charts: Chart[] = [];

  /** LSCM layout of `faces`, warm-started from the planar projection along normal `(nx, ny, nz)`. */
  const flattenFaces = (faces: number[], nx: number, ny: number, nz: number) => {
    const [tx, ty, tz, bx, by, bz] = orthoBasis(nx, ny, nz);
    const P = mesh.positions;
    const flat = flattenChartLscm(
      P, mesh.indices, faces,
      (v) => P[v * 3] * tx + P[v * 3 + 1] * ty + P[v * 3 + 2] * tz,
      (v) => P[v * 3] * bx + P[v * 3 + 1] * by + P[v * 3 + 2] * bz,
    );
    return flat ? { flat, tx, ty, tz, bx, by, bz } : null;
  };

  /** Wide chart from `seed` (normals within `coneDeg` of its running average), flattened with LSCM. */
  const tryConformalChart = (seed: number, coneDeg: number): boolean => {
    const cosCone = Math.cos((coneDeg * Math.PI) / 180);
    const snx = faceNormals[seed * 3], sny = faceNormals[seed * 3 + 1], snz = faceNormals[seed * 3 + 2];
    const faces: number[] = [];
    const frontier: Array<{ face: number; dot: number }> = [{ face: seed, dot: 1 }];
    let sumNx = 0, sumNy = 0, sumNz = 0;
    assigned[seed] = 1;
    while (frontier.length > 0 && faces.length < 20000) {
      let bestIdx = 0;
      for (let i = 1; i < frontier.length; i++) if (frontier[i].dot > frontier[bestIdx].dot) bestIdx = i;
      const picked = frontier[bestIdx].face;
      frontier[bestIdx] = frontier[frontier.length - 1];
      frontier.pop();
      faces.push(picked);
      sumNx += faceNormals[picked * 3]; sumNy += faceNormals[picked * 3 + 1]; sumNz += faceNormals[picked * 3 + 2];
      const len = Math.hypot(sumNx, sumNy, sumNz) || 1;
      for (let e = 0; e < 3; e++) {
        const nf = triAdj[picked * 3 + e];
        if (nf === -1 || assigned[nf]) continue;
        const fnx = faceNormals[nf * 3], fny = faceNormals[nf * 3 + 1], fnz = faceNormals[nf * 3 + 2];
        const avgDot = (fnx * sumNx + fny * sumNy + fnz * sumNz) / len;
        if (fnx * snx + fny * sny + fnz * snz < 0.2 || avgDot < cosCone) continue;
        assigned[nf] = 1;
        frontier.push({ face: nf, dot: avgDot });
      }
    }
    for (const c of frontier) assigned[c.face] = 0;
    const release = () => {
      for (const f of faces) assigned[f] = 0;
      return false;
    };
    if (faces.length < 8) return release();
    const len = Math.hypot(sumNx, sumNy, sumNz) || 1;
    const laid = flattenFaces(faces, sumNx / len, sumNy / len, sumNz / len);
    if (!laid) return release();
    const cid = charts.length;
    for (const f of faces) faceChart[f] = cid;
    charts.push({
      id: cid, faces, ...laid,
      avgNx: sumNx / len, avgNy: sumNy / len, avgNz: sumNz / len,
      minU: 0, minV: 0, maxU: 0, maxV: 0, w: 0, h: 0, packX: 0, packY: 0, alive: true,
    });
    return true;
  };

  for (let seed = 0; seed < faceCount; seed++) {
    if (assigned[seed]) continue;
    if (flattenLscm && (tryConformalChart(seed, 70) || tryConformalChart(seed, 55) || tryConformalChart(seed, 40))) continue;
    const snx = faceNormals[seed * 3], sny = faceNormals[seed * 3 + 1], snz = faceNormals[seed * 3 + 2];
    const [tx, ty, tz, bx, by, bz] = orthoBasis(snx, sny, snz);

    assigned[seed] = 1;
    // Grow greedily favoring sharpest alignment with chart average normal first
    const frontier: Array<{ face: number; dot: number }> = [{ face: seed, dot: 1 }];
    const faces: number[] = [];
    let sumNx = snx, sumNy = sny, sumNz = snz;

    while (frontier.length > 0) {
      // Pick highest dot candidate
      let bestIdx = 0;
      for (let i = 1; i < frontier.length; i++) {
        if (frontier[i].dot > frontier[bestIdx].dot) bestIdx = i;
      }
      const picked = frontier[bestIdx].face;
      frontier[bestIdx] = frontier[frontier.length - 1];
      frontier.pop();
      faces.push(picked);

      const avgLen = Math.sqrt(sumNx * sumNx + sumNy * sumNy + sumNz * sumNz) || 1;
      const anx = sumNx / avgLen, any = sumNy / avgLen, anz = sumNz / avgLen;

      for (let e = 0; e < 3; e++) {
        const nf = triAdj[picked * 3 + e];
        if (nf === -1 || assigned[nf]) continue;
        const fnx = faceNormals[nf * 3], fny = faceNormals[nf * 3 + 1], fnz = faceNormals[nf * 3 + 2];
        const seedDot = fnx * snx + fny * sny + fnz * snz;
        const avgDot = fnx * anx + fny * any + fnz * anz;
        if (seedDot < 0.45 || avgDot < cosChart) continue;

        const j0 = mesh.indices[nf * 3], j1 = mesh.indices[nf * 3 + 1], j2 = mesh.indices[nf * 3 + 2];
        const p0u = mesh.positions[j0 * 3] * tx + mesh.positions[j0 * 3 + 1] * ty + mesh.positions[j0 * 3 + 2] * tz;
        const p0v = mesh.positions[j0 * 3] * bx + mesh.positions[j0 * 3 + 1] * by + mesh.positions[j0 * 3 + 2] * bz;
        const p1u = mesh.positions[j1 * 3] * tx + mesh.positions[j1 * 3 + 1] * ty + mesh.positions[j1 * 3 + 2] * tz;
        const p1v = mesh.positions[j1 * 3] * bx + mesh.positions[j1 * 3 + 1] * by + mesh.positions[j1 * 3 + 2] * bz;
        const p2u = mesh.positions[j2 * 3] * tx + mesh.positions[j2 * 3 + 1] * ty + mesh.positions[j2 * 3 + 2] * tz;
        const p2v = mesh.positions[j2 * 3] * bx + mesh.positions[j2 * 3 + 1] * by + mesh.positions[j2 * 3 + 2] * bz;
        if ((p1u - p0u) * (p2v - p0v) - (p2u - p0u) * (p1v - p0v) <= 1e-10) continue;

        assigned[nf] = 1;
        sumNx += fnx; sumNy += fny; sumNz += fnz;
        frontier.push({ face: nf, dot: avgDot });
      }
    }

    const avgLen = Math.sqrt(sumNx * sumNx + sumNy * sumNy + sumNz * sumNz) || 1;
    const [ntx, nty, ntz, nbx, nby, nbz] = orthoBasis(sumNx / avgLen, sumNy / avgLen, sumNz / avgLen);
    let keepNewBasis = true;
    for (let k = 0; k < faces.length; k++) {
      const f = faces[k];
      const j0 = mesh.indices[f * 3], j1 = mesh.indices[f * 3 + 1], j2 = mesh.indices[f * 3 + 2];
      const p0u = mesh.positions[j0 * 3] * ntx + mesh.positions[j0 * 3 + 1] * nty + mesh.positions[j0 * 3 + 2] * ntz;
      const p0v = mesh.positions[j0 * 3] * nbx + mesh.positions[j0 * 3 + 1] * nby + mesh.positions[j0 * 3 + 2] * nbz;
      const p1u = mesh.positions[j1 * 3] * ntx + mesh.positions[j1 * 3 + 1] * nty + mesh.positions[j1 * 3 + 2] * ntz;
      const p1v = mesh.positions[j1 * 3] * nbx + mesh.positions[j1 * 3 + 1] * nby + mesh.positions[j1 * 3 + 2] * nbz;
      const p2u = mesh.positions[j2 * 3] * ntx + mesh.positions[j2 * 3 + 1] * nty + mesh.positions[j2 * 3 + 2] * ntz;
      const p2v = mesh.positions[j2 * 3] * nbx + mesh.positions[j2 * 3 + 1] * nby + mesh.positions[j2 * 3 + 2] * nbz;
      if ((p1u - p0u) * (p2v - p0v) - (p2u - p0u) * (p1v - p0v) <= 1e-10) {
        keepNewBasis = false;
        break;
      }
    }

    const ftx = keepNewBasis ? ntx : tx, fty = keepNewBasis ? nty : ty, ftz = keepNewBasis ? ntz : tz;
    const fbx = keepNewBasis ? nbx : bx, fby = keepNewBasis ? nby : by, fbz = keepNewBasis ? nbz : bz;

    const { kept, rejected } = filterNonOverlappingFaces(faces, ftx, fty, ftz, fbx, fby, fbz);
    for (let r = 0; r < rejected.length; r++) assigned[rejected[r]] = 0;

    const cid = charts.length;
    for (let k = 0; k < kept.length; k++) faceChart[kept[k]] = cid;

    charts.push({
      id: cid,
      faces: kept,
      tx: ftx, ty: fty, tz: ftz,
      bx: fbx, by: fby, bz: fbz,
      avgNx: sumNx / avgLen, avgNy: sumNy / avgLen, avgNz: sumNz / avgLen,
      minU: 0, minV: 0, maxU: 0, maxV: 0, w: 0, h: 0,
      packX: 0, packY: 0, alive: true,
    });
  }

  // Merge tiny 1..3 face orphan charts into an adjacent chart if 2D projection remains overlap-free
  for (let cid = 0; cid < charts.length; cid++) {
    const ch = charts[cid];
    if (!ch.alive || ch.faces.length > 3 || ch.flat) continue;

    const candidateIds: Array<{ target: number; dot: number }> = [];
    for (let k = 0; k < ch.faces.length; k++) {
      const f = ch.faces[k];
      for (let e = 0; e < 3; e++) {
        const nf = triAdj[f * 3 + e];
        if (nf === -1) continue;
        const nCid = faceChart[nf];
        if (nCid === -1 || nCid === cid || !charts[nCid].alive) continue;
        const target = charts[nCid];
        const dot = ch.avgNx * target.avgNx + ch.avgNy * target.avgNy + ch.avgNz * target.avgNz;
        if (dot > 0.25 && !candidateIds.some((c) => c.target === nCid)) {
          candidateIds.push({ target: nCid, dot });
        }
      }
    }
    candidateIds.sort((a, b) => b.dot - a.dot);

    for (const cand of candidateIds) {
      const target = charts[cand.target];
      if (target.faces.length > 1500 || target.flat) continue; // Keep merge SAT instant on mega charts; flat charts keep their layout
      const combined = [...target.faces, ...ch.faces];
      const check = filterNonOverlappingFaces(
        combined,
        target.tx, target.ty, target.tz,
        target.bx, target.by, target.bz,
      );
      if (check.rejected.length === 0) {
        target.faces = check.kept;
        for (const f of ch.faces) faceChart[f] = target.id;
        ch.alive = false;
        break;
      }
    }
  }

  // Small leftover charts (slivers where chart growth stopped) join an adjacent conformal chart when one
  // joint LSCM solve still passes every check; one re-solve per host chart.
  if (flattenLscm) {
    for (const host of charts) {
      if (!host.alive || !host.flat) continue;
      const guests = new Set<number>();
      for (const f of host.faces) {
        for (let e = 0; e < 3; e++) {
          const nf = triAdj[f * 3 + e];
          const g = nf === -1 ? -1 : faceChart[nf];
          if (g === -1 || g === host.id || guests.has(g)) continue;
          const gc = charts[g];
          if (!gc.alive || gc.faces.length > 32) continue;
          if (gc.avgNx * host.avgNx + gc.avgNy * host.avgNy + gc.avgNz * host.avgNz < 0) continue;
          guests.add(g);
        }
      }
      if (guests.size === 0) continue;
      const joined = [...host.faces];
      for (const g of guests) joined.push(...charts[g].faces);
      const laid = flattenFaces(joined, host.avgNx, host.avgNy, host.avgNz);
      if (!laid) continue;
      Object.assign(host, laid, { faces: joined });
      for (const g of guests) {
        charts[g].alive = false;
        for (const f of charts[g].faces) faceChart[f] = host.id;
      }
    }
  }

  const finalCharts: Chart[] = [];
  for (let cid = 0; cid < charts.length; cid++) {
    const ch = charts[cid];
    if (!ch.alive || ch.faces.length === 0) continue;
    let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
    if (ch.flat) {
      const uv = ch.flat.uv;
      for (let i = 0; i < uv.length; i += 2) {
        if (uv[i] < minU) minU = uv[i]; if (uv[i] > maxU) maxU = uv[i];
        if (uv[i + 1] < minV) minV = uv[i + 1]; if (uv[i + 1] > maxV) maxV = uv[i + 1];
      }
    } else for (let k = 0; k < ch.faces.length; k++) {
      const f = ch.faces[k];
      for (let c = 0; c < 3; c++) {
        const vi = mesh.indices[f * 3 + c];
        const u = mesh.positions[vi * 3] * ch.tx + mesh.positions[vi * 3 + 1] * ch.ty + mesh.positions[vi * 3 + 2] * ch.tz;
        const v = mesh.positions[vi * 3] * ch.bx + mesh.positions[vi * 3 + 1] * ch.by + mesh.positions[vi * 3 + 2] * ch.bz;
        if (u < minU) minU = u; if (u > maxU) maxU = u;
        if (v < minV) minV = v; if (v > maxV) maxV = v;
      }
    }
    let w = maxU - minU, h = maxV - minV;
    if (h > w && ch.flat) {
      const uv = ch.flat.uv;
      for (let i = 0; i < uv.length; i += 2) { const u = uv[i]; uv[i] = -uv[i + 1]; uv[i + 1] = u; }
      const oMinU = minU, oMaxU = maxU;
      minU = -maxV; maxU = -minV; minV = oMinU; maxV = oMaxU;
      w = maxU - minU; h = maxV - minV;
    } else if (h > w) {
      const otx = ch.tx, oty = ch.ty, otz = ch.tz;
      ch.tx = -ch.bx; ch.ty = -ch.by; ch.tz = -ch.bz;
      ch.bx = otx; ch.by = oty; ch.bz = otz;
      const oMinV = minV, oMaxV = maxV;
      minV = minU; maxV = maxU;
      minU = -oMaxV; maxU = -oMinV;
      w = maxU - minU; h = maxV - minV;
    }
    ch.minU = minU; ch.minV = minV; ch.maxU = maxU; ch.maxV = maxV;
    ch.w = Math.max(w, 1e-6); ch.h = Math.max(h, 1e-6);
    finalCharts.push(ch);
  }

  finalCharts.sort((a, b) => b.h - a.h || b.w - a.w);

  const tryPackWithGutter = (scale: number, gutter: number): boolean => {
    const usable = 1 - gutter * 2;
    if (usable <= 0.1) return false;
    let cursorX = gutter, cursorY = gutter, rowH = 0;
    const xs = new Float64Array(finalCharts.length);
    const ys = new Float64Array(finalCharts.length);

    for (let i = 0; i < finalCharts.length; i++) {
      const ch = finalCharts[i];
      const cw = ch.w * scale;
      const chH = ch.h * scale;
      if (cw > usable + 1e-7 || chH > usable + 1e-7) return false;

      if (cursorX + cw > 1 - gutter + 1e-7) {
        cursorX = gutter;
        cursorY += rowH + gutter;
        rowH = 0;
      }
      if (cursorY + chH > 1 - gutter + 1e-7) return false;

      xs[i] = cursorX;
      ys[i] = cursorY;
      cursorX += cw + gutter;
      if (chH > rowH) rowH = chH;
    }

    for (let i = 0; i < finalCharts.length; i++) {
      finalCharts[i].packX = xs[i];
      finalCharts[i].packY = ys[i];
    }
    return true;
  };

  let totalArea = 0;
  let maxChartDim = 1e-6;
  for (let i = 0; i < finalCharts.length; i++) {
    totalArea += finalCharts[i].w * finalCharts[i].h;
    if (finalCharts[i].w > maxChartDim) maxChartDim = finalCharts[i].w;
    if (finalCharts[i].h > maxChartDim) maxChartDim = finalCharts[i].h;
  }

  let gutter = Math.min(0.02, Math.max(0.001, gutterPx / Math.max(128, atlasSize)));
  const minGutter = Math.min(gutter, 0.5 / Math.max(512, atlasSize));
  let finalScale = 1;

  while (true) {
    const usable = 1 - gutter * 2;
    let hi = Math.min(usable / maxChartDim, Math.sqrt(1 / Math.max(totalArea, 1e-9)) * 1.15);
    let lo = hi * 0.05;
    while (lo > 1e-7 && !tryPackWithGutter(lo, gutter)) lo *= 0.5;
    for (let it = 0; it < 28; it++) {
      const mid = (lo + hi) * 0.5;
      if (tryPackWithGutter(mid, gutter)) lo = mid; else hi = mid;
    }
    if (tryPackWithGutter(lo, gutter) || gutter <= minGutter * 1.05) {
      finalScale = lo;
      break;
    }
    gutter = Math.max(minGutter, gutter * 0.5);
  }

  const outPositions: number[] = [];
  const outUvs: number[] = [];
  const outIndices = new Uint32Array(faceCount * 3);
  let nextTriIdx = 0;

  for (let ci = 0; ci < finalCharts.length; ci++) {
    const ch = finalCharts[ci];
    const localMap = new Map<number, number>();
    for (let fi = 0; fi < ch.faces.length; fi++) {
      const f = ch.faces[fi];
      for (let c = 0; c < 3; c++) {
        const vi = mesh.indices[f * 3 + c];
        let outIdx = localMap.get(vi);
        if (outIdx === undefined) {
          outIdx = Math.floor(outPositions.length / 3);
          localMap.set(vi, outIdx);
          const px = mesh.positions[vi * 3], py = mesh.positions[vi * 3 + 1], pz = mesh.positions[vi * 3 + 2];
          outPositions.push(px, py, pz);
          const slot = ch.flat ? ch.flat.local.get(vi)! : -1;
          const rawU = ch.flat ? ch.flat.uv[slot * 2] : px * ch.tx + py * ch.ty + pz * ch.tz;
          const rawV = ch.flat ? ch.flat.uv[slot * 2 + 1] : px * ch.bx + py * ch.by + pz * ch.bz;
          outUvs.push(
            Math.min(1, Math.max(0, ch.packX + (rawU - ch.minU) * finalScale)),
            Math.min(1, Math.max(0, ch.packY + (rawV - ch.minV) * finalScale)),
          );
        }
        outIndices[nextTriIdx++] = outIdx;
      }
    }
  }

  return {
    positions: new Float32Array(outPositions),
    indices: outIndices.subarray(0, nextTriIdx),
    uvs: new Float32Array(outUvs),
  };
}
