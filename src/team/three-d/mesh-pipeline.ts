import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { inspectGlb } from "./glb-document";
import { assertStaticMesh, transformMesh, type MeshChange } from "./model-tools";
import {
  buildPositionClusters,
  computeCreaseSplitNormals,
  countCleanQuads,
  decimateQemFeaturePreserving,
  formatCleanQuadObj,
  inspectMeshMetrics,
  pairTrianglesToQuads,
  taubinSmoothCreaseAware,
  unwrapCleanUvs,
  weldAndRepairMesh,
  type IndexedMesh,
  type MeshMetrics,
} from "../../image/mesh-clean";

export type CleanMeshPreset = "none" | "clean-40k" | "low-15k" | "low-5k" | "uv-only";

export interface CleanMeshOptions {
  preset?: CleanMeshPreset;
  targetFaces?: number;
  smooth?: boolean;
  unwrapUvs?: boolean;
  creaseAngle?: number;
  atlasSize?: number;
  transform?: MeshChange;
}

export interface CleanGlbResult {
  bytes: Uint8Array;
  before: MeshMetrics;
  after: MeshMetrics;
  quadCount: number;
  triCount: number;
  quadRatio: number;
}

const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const s = i / 255;
  SRGB_TO_LINEAR[i] = s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function linearToSrgbByte(lin: number): number {
  const c = lin <= 0 ? 0 : lin >= 1 ? 1 : lin;
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

function resolveTargetFaces(preset: CleanMeshPreset, override?: number): number | undefined {
  if (override && override > 0) return override;
  if (preset === "low-5k") return 5_000;
  if (preset === "low-15k") return 15_000;
  if (preset === "clean-40k") return 40_000;
  return undefined;
}

function geometryToIndexedMesh(geometry: THREE.BufferGeometry): IndexedMesh {
  const posAttr = geometry.getAttribute("position");
  if (!posAttr) throw new Error("Geometry is missing a position attribute.");
  const positions = new Float32Array(posAttr.count * 3);
  for (let i = 0; i < posAttr.count; i++) {
    positions[i * 3] = posAttr.getX(i);
    positions[i * 3 + 1] = posAttr.getY(i);
    positions[i * 3 + 2] = posAttr.getZ(i);
  }

  const indexAttr = geometry.getIndex();
  const indices = new Uint32Array(indexAttr ? indexAttr.count : posAttr.count);
  if (indexAttr) {
    for (let i = 0; i < indexAttr.count; i++) indices[i] = indexAttr.getX(i);
  } else {
    for (let i = 0; i < posAttr.count; i++) indices[i] = i;
  }

  const uvAttr = geometry.getAttribute("uv");
  let uvs: Float32Array | undefined;
  if (uvAttr) {
    uvs = new Float32Array(posAttr.count * 2);
    for (let i = 0; i < posAttr.count; i++) {
      uvs[i * 2] = uvAttr.getX(i);
      uvs[i * 2 + 1] = uvAttr.getY(i);
    }
  }

  const normAttr = geometry.getAttribute("normal");
  let normals: Float32Array | undefined;
  if (normAttr) {
    normals = new Float32Array(posAttr.count * 3);
    for (let i = 0; i < posAttr.count; i++) {
      normals[i * 3] = normAttr.getX(i);
      normals[i * 3 + 1] = normAttr.getY(i);
      normals[i * 3 + 2] = normAttr.getZ(i);
    }
  }

  return { positions, indices, ...(uvs ? { uvs } : {}), ...(normals ? { normals } : {}) };
}

function indexedMeshToGeometry(mesh: IndexedMesh): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(mesh.positions, 3));
  if (mesh.normals) geom.setAttribute("normal", new THREE.BufferAttribute(mesh.normals, 3));
  if (mesh.uvs) geom.setAttribute("uv", new THREE.BufferAttribute(mesh.uvs, 2));
  geom.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  if (!mesh.normals) geom.computeVertexNormals();
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

// Scalar output fields for zero-allocation closest-point barycentric evaluation
let cpB0 = 0, cpB1 = 0, cpB2 = 0, cpDistSq = 0;

function closestPointBarycentricInto(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
): void {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) {
    const dx = px - ax, dy = py - ay, dz = pz - az;
    cpB0 = 1; cpB1 = 0; cpB2 = 0; cpDistSq = dx * dx + dy * dy + dz * dz;
    return;
  }

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) {
    const dx = px - bx, dy = py - by, dz = pz - bz;
    cpB0 = 0; cpB1 = 1; cpB2 = 0; cpDistSq = dx * dx + dy * dy + dz * dz;
    return;
  }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const qx = ax + v * abx, qy = ay + v * aby, qz = az + v * abz;
    const dx = px - qx, dy = py - qy, dz = pz - qz;
    cpB0 = 1 - v; cpB1 = v; cpB2 = 0; cpDistSq = dx * dx + dy * dy + dz * dz;
    return;
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) {
    const dx = px - cx, dy = py - cy, dz = pz - cz;
    cpB0 = 0; cpB1 = 0; cpB2 = 1; cpDistSq = dx * dx + dy * dy + dz * dz;
    return;
  }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const qx = ax + w * acx, qy = ay + w * acy, qz = az + w * acz;
    const dx = px - qx, dy = py - qy, dz = pz - qz;
    cpB0 = 1 - w; cpB1 = 0; cpB2 = w; cpDistSq = dx * dx + dy * dy + dz * dz;
    return;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    const qx = bx + w * (cx - bx), qy = by + w * (cy - by), qz = bz + w * (cz - bz);
    const dx = px - qx, dy = py - qy, dz = pz - qz;
    cpB0 = 0; cpB1 = 1 - w; cpB2 = w; cpDistSq = dx * dx + dy * dy + dz * dz;
    return;
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  const u = 1 - v - w;
  const qx = u * ax + v * bx + w * cx;
  const qy = u * ay + v * by + w * cy;
  const qz = u * az + v * bz + w * cz;
  const dx = px - qx, dy = py - qy, dz = pz - qz;
  cpB0 = u; cpB1 = v; cpB2 = w; cpDistSq = dx * dx + dy * dy + dz * dz;
}

interface UvCorrespondenceMap {
  size: number;
  mask: Uint8Array;
  srcU: Float32Array;
  srcV: Float32Array;
}

/**
 * Builds a flat typed-array AABB BVH over `source` triangles and rasterizes `target`
 * UV triangles strictly (`w >= 0`), querying closest-child-first with zero heap allocations.
 */
function buildUvCorrespondence(
  source: IndexedMesh,
  target: IndexedMesh,
  atlasSize: number,
): UvCorrespondenceMap | null {
  if (!source.uvs || !target.uvs) return null;
  const srcTris = Math.floor(source.indices.length / 3);
  const dstTris = Math.floor(target.indices.length / 3);
  if (srcTris === 0 || dstTris === 0) return null;

  const tMinX = new Float32Array(srcTris), tMaxX = new Float32Array(srcTris);
  const tMinY = new Float32Array(srcTris), tMaxY = new Float32Array(srcTris);
  const tMinZ = new Float32Array(srcTris), tMaxZ = new Float32Array(srcTris);
  const tCentX = new Float32Array(srcTris), tCentY = new Float32Array(srcTris), tCentZ = new Float32Array(srcTris);
  const triOrder = new Int32Array(srcTris);

  for (let f = 0; f < srcTris; f++) {
    triOrder[f] = f;
    const i0 = source.indices[f * 3], i1 = source.indices[f * 3 + 1], i2 = source.indices[f * 3 + 2];
    const x0 = source.positions[i0 * 3], x1 = source.positions[i1 * 3], x2 = source.positions[i2 * 3];
    const y0 = source.positions[i0 * 3 + 1], y1 = source.positions[i1 * 3 + 1], y2 = source.positions[i2 * 3 + 1];
    const z0 = source.positions[i0 * 3 + 2], z1 = source.positions[i1 * 3 + 2], z2 = source.positions[i2 * 3 + 2];
    tMinX[f] = Math.min(x0, x1, x2); tMaxX[f] = Math.max(x0, x1, x2);
    tMinY[f] = Math.min(y0, y1, y2); tMaxY[f] = Math.max(y0, y1, y2);
    tMinZ[f] = Math.min(z0, z1, z2); tMaxZ[f] = Math.max(z0, z1, z2);
    tCentX[f] = (x0 + x1 + x2) / 3;
    tCentY[f] = (y0 + y1 + y2) / 3;
    tCentZ[f] = (z0 + z1 + z2) / 3;
  }

  const maxNodes = srcTris * 2 + 1;
  const nMinX = new Float32Array(maxNodes), nMaxX = new Float32Array(maxNodes);
  const nMinY = new Float32Array(maxNodes), nMaxY = new Float32Array(maxNodes);
  const nMinZ = new Float32Array(maxNodes), nMaxZ = new Float32Array(maxNodes);
  const nLeft = new Int32Array(maxNodes).fill(-1);
  const nRightOrStart = new Int32Array(maxNodes);
  const nCount = new Int32Array(maxNodes);
  let nodeCursor = 0;

  const buildNode = (start: number, end: number): number => {
    const nid = nodeCursor++;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    let cMinX = Infinity, cMaxX = -Infinity, cMinY = Infinity, cMaxY = -Infinity, cMinZ = Infinity, cMaxZ = -Infinity;

    for (let k = start; k < end; k++) {
      const f = triOrder[k];
      if (tMinX[f] < minX) minX = tMinX[f]; if (tMaxX[f] > maxX) maxX = tMaxX[f];
      if (tMinY[f] < minY) minY = tMinY[f]; if (tMaxY[f] > maxY) maxY = tMaxY[f];
      if (tMinZ[f] < minZ) minZ = tMinZ[f]; if (tMaxZ[f] > maxZ) maxZ = tMaxZ[f];
      const cx = tCentX[f], cy = tCentY[f], cz = tCentZ[f];
      if (cx < cMinX) cMinX = cx; if (cx > cMaxX) cMaxX = cx;
      if (cy < cMinY) cMinY = cy; if (cy > cMaxY) cMaxY = cy;
      if (cz < cMinZ) cMinZ = cz; if (cz > cMaxZ) cMaxZ = cz;
    }

    nMinX[nid] = minX; nMaxX[nid] = maxX;
    nMinY[nid] = minY; nMaxY[nid] = maxY;
    nMinZ[nid] = minZ; nMaxZ[nid] = maxZ;

    const count = end - start;
    if (count <= 8) {
      nLeft[nid] = -1;
      nRightOrStart[nid] = start;
      nCount[nid] = count;
      return nid;
    }

    const sx = cMaxX - cMinX, sy = cMaxY - cMinY, sz = cMaxZ - cMinZ;
    let axis = 0;
    let midVal = (cMinX + cMaxX) * 0.5;
    if (sy > sx && sy >= sz) { axis = 1; midVal = (cMinY + cMaxY) * 0.5; }
    else if (sz > sx && sz > sy) { axis = 2; midVal = (cMinZ + cMaxZ) * 0.5; }

    let mid = start;
    for (let k = start; k < end; k++) {
      const f = triOrder[k];
      const c = axis === 0 ? tCentX[f] : axis === 1 ? tCentY[f] : tCentZ[f];
      if (c < midVal) {
        const tmp = triOrder[mid];
        triOrder[mid] = f;
        triOrder[k] = tmp;
        mid++;
      }
    }
    if (mid === start || mid === end) mid = (start + end) >> 1;

    nLeft[nid] = buildNode(start, mid);
    nRightOrStart[nid] = buildNode(mid, end);
    nCount[nid] = 0;
    return nid;
  };

  buildNode(0, srcTris);

  const aabbDistSq = (nid: number, px: number, py: number, pz: number): number => {
    const dx = px < nMinX[nid] ? nMinX[nid] - px : px > nMaxX[nid] ? px - nMaxX[nid] : 0;
    const dy = py < nMinY[nid] ? nMinY[nid] - py : py > nMaxY[nid] ? py - nMaxY[nid] : 0;
    const dz = pz < nMinZ[nid] ? nMinZ[nid] - pz : pz > nMaxZ[nid] ? pz - nMaxZ[nid] : 0;
    return dx * dx + dy * dy + dz * dz;
  };

  const stackNode = new Int32Array(128);
  const stackDist = new Float32Array(128);
  const size = Math.min(1024, Math.max(256, atlasSize));
  const total = size * size;
  const mask = new Uint8Array(total);
  const srcU = new Float32Array(total);
  const srcV = new Float32Array(total);

  let foundU = 0, foundV = 0;
  const queryClosestUv = (px: number, py: number, pz: number): boolean => {
    let bestDist = Infinity;
    let sp = 1;
    stackNode[0] = 0;
    stackDist[0] = aabbDistSq(0, px, py, pz);

    while (sp > 0) {
      sp--;
      if (stackDist[sp] >= bestDist) continue;
      const nid = stackNode[sp];
      const cnt = nCount[nid];
      if (cnt > 0) {
        const start = nRightOrStart[nid];
        const end = start + cnt;
        for (let k = start; k < end; k++) {
          const f = triOrder[k];
          const dx = px < tMinX[f] ? tMinX[f] - px : px > tMaxX[f] ? px - tMaxX[f] : 0;
          const dy = py < tMinY[f] ? tMinY[f] - py : py > tMaxY[f] ? py - tMaxY[f] : 0;
          const dz = pz < tMinZ[f] ? tMinZ[f] - pz : pz > tMaxZ[f] ? pz - tMaxZ[f] : 0;
          if (dx * dx + dy * dy + dz * dz >= bestDist) continue;

          const i0 = source.indices[f * 3], i1 = source.indices[f * 3 + 1], i2 = source.indices[f * 3 + 2];
          closestPointBarycentricInto(
            px, py, pz,
            source.positions[i0 * 3], source.positions[i0 * 3 + 1], source.positions[i0 * 3 + 2],
            source.positions[i1 * 3], source.positions[i1 * 3 + 1], source.positions[i1 * 3 + 2],
            source.positions[i2 * 3], source.positions[i2 * 3 + 1], source.positions[i2 * 3 + 2],
          );
          if (cpDistSq < bestDist) {
            bestDist = cpDistSq;
            foundU = source.uvs![i0 * 2] * cpB0 + source.uvs![i1 * 2] * cpB1 + source.uvs![i2 * 2] * cpB2;
            foundV = source.uvs![i0 * 2 + 1] * cpB0 + source.uvs![i1 * 2 + 1] * cpB1 + source.uvs![i2 * 2 + 1] * cpB2;
            if (bestDist < 1e-12) return true;
          }
        }
      } else {
        const l = nLeft[nid], r = nRightOrStart[nid];
        const dl = aabbDistSq(l, px, py, pz);
        const dr = aabbDistSq(r, px, py, pz);
        if (dl < dr) {
          if (dr < bestDist) { stackNode[sp] = r; stackDist[sp] = dr; sp++; }
          if (dl < bestDist) { stackNode[sp] = l; stackDist[sp] = dl; sp++; }
        } else {
          if (dl < bestDist) { stackNode[sp] = l; stackDist[sp] = dl; sp++; }
          if (dr < bestDist) { stackNode[sp] = r; stackDist[sp] = dr; sp++; }
        }
      }
    }
    return bestDist < Infinity;
  };

  for (let f = 0; f < dstTris; f++) {
    const i0 = target.indices[f * 3], i1 = target.indices[f * 3 + 1], i2 = target.indices[f * 3 + 2];
    const u0 = target.uvs[i0 * 2], v0 = target.uvs[i0 * 2 + 1];
    const u1 = target.uvs[i1 * 2], v1 = target.uvs[i1 * 2 + 1];
    const u2 = target.uvs[i2 * 2], v2 = target.uvs[i2 * 2 + 1];
    const area2 = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0);
    if (Math.abs(area2) < 1e-10) continue;
    const invArea2 = 1 / area2;

    const minPx = Math.max(0, Math.floor(Math.min(u0, u1, u2) * size));
    const maxPx = Math.min(size - 1, Math.floor(Math.max(u0, u1, u2) * size));
    const minPy = Math.max(0, Math.floor(Math.min(v0, v1, v2) * size));
    const maxPy = Math.min(size - 1, Math.floor(Math.max(v0, v1, v2) * size));

    const x0 = target.positions[i0 * 3], y0 = target.positions[i0 * 3 + 1], z0 = target.positions[i0 * 3 + 2];
    const x1 = target.positions[i1 * 3], y1 = target.positions[i1 * 3 + 1], z1 = target.positions[i1 * 3 + 2];
    const x2 = target.positions[i2 * 3], y2 = target.positions[i2 * 3 + 1], z2 = target.positions[i2 * 3 + 2];

    for (let py = minPy; py <= maxPy; py++) {
      const pv = (py + 0.5) / size;
      const rowOff = py * size;
      for (let px = minPx; px <= maxPx; px++) {
        const pu = (px + 0.5) / size;
        const w0 = ((u1 - pu) * (v2 - pv) - (u2 - pu) * (v1 - pv)) * invArea2;
        const w1 = ((u2 - pu) * (v0 - pv) - (u0 - pu) * (v2 - pv)) * invArea2;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;

        const pid = rowOff + px;
        if (mask[pid]) continue;

        if (queryClosestUv(w0 * x0 + w1 * x1 + w2 * x2, w0 * y0 + w1 * y1 + w2 * y2, w0 * z0 + w1 * z1 + w2 * z2)) {
          mask[pid] = 1;
          srcU[pid] = foundU;
          srcV[pid] = foundV;
        }
      }
    }
  }

  return { size, mask, srcU, srcV };
}

function readTexturePixels(texture: THREE.Texture): { width: number; height: number; data: Uint8ClampedArray; flipY: boolean; repeatWrap: boolean } | null {
  if (typeof document === "undefined") return null;
  const img = texture.image as { width?: number; height?: number } | undefined;
  const width = img?.width ?? 0;
  const height = img?.height ?? 0;
  if (!img || width <= 0 || height <= 0) return null;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(img as CanvasImageSource, 0, 0, width, height);
  return {
    width,
    height,
    data: ctx.getImageData(0, 0, width, height).data,
    flipY: texture.flipY,
    repeatWrap: texture.wrapS === THREE.RepeatWrapping && texture.wrapT === THREE.RepeatWrapping,
  };
}

function rebakeTextureWithMap(texture: THREE.Texture, corr: UvCorrespondenceMap, isSrgb: boolean): THREE.CanvasTexture | null {
  const src = readTexturePixels(texture);
  if (!src) return null;

  const { size, mask, srcU, srcV } = corr;
  const outCanvas = document.createElement("canvas");
  outCanvas.width = size;
  outCanvas.height = size;
  const ctx = outCanvas.getContext("2d");
  if (!ctx) return null;

  const total = size * size;
  // Blend & dilate in linear float space when isSrgb so colors and seam gutters stay photometrically accurate
  const linBuf = isSrgb ? new Float32Array(total * 4) : null;
  const outData = new Uint8ClampedArray(total * 4);
  const covered = new Uint8Array(mask);

  const clampOrWrap = (val: number) =>
    src.repeatWrap ? ((val % 1) + 1) % 1 : Math.min(1, Math.max(0, val));

  for (let pid = 0; pid < total; pid++) {
    if (!covered[pid]) continue;
    const u = clampOrWrap(srcU[pid]);
    const vNorm = clampOrWrap(srcV[pid]);
    const v = src.flipY ? 1 - vNorm : vNorm;
    const sx = u * (src.width - 1);
    const sy = v * (src.height - 1);
    const x0 = Math.floor(sx), y0 = Math.floor(sy);
    const x1 = Math.min(src.width - 1, x0 + 1), y1 = Math.min(src.height - 1, y0 + 1);
    const fx = sx - x0, fy = sy - y0;

    const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
    const i00 = (y0 * src.width + x0) * 4;
    const i10 = (y0 * src.width + x1) * 4;
    const i01 = (y1 * src.width + x0) * 4;
    const i11 = (y1 * src.width + x1) * 4;
    const o = pid * 4;

    if (linBuf) {
      for (let c = 0; c < 3; c++) {
        linBuf[o + c] =
          SRGB_TO_LINEAR[src.data[i00 + c]] * w00 +
          SRGB_TO_LINEAR[src.data[i10 + c]] * w10 +
          SRGB_TO_LINEAR[src.data[i01 + c]] * w01 +
          SRGB_TO_LINEAR[src.data[i11 + c]] * w11;
      }
      linBuf[o + 3] =
        (src.data[i00 + 3] * w00 + src.data[i10 + 3] * w10 + src.data[i01 + 3] * w01 + src.data[i11 + 3] * w11) / 255;
    } else {
      for (let c = 0; c < 4; c++) {
        outData[o + c] = Math.round(
          src.data[i00 + c] * w00 + src.data[i10 + c] * w10 + src.data[i01 + c] * w01 + src.data[i11 + c] * w11,
        );
      }
    }
  }

  // 4-pass 1-pixel gutter dilation in linear float (if sRGB) or byte space
  const nextCovered = new Uint8Array(covered);
  const dirs = [-1, 1, -size, size];
  for (let pass = 0; pass < 4; pass++) {
    nextCovered.set(covered);
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const pid = py * size + px;
        if (covered[pid]) continue;
        let c0 = 0, c1 = 0, c2 = 0, c3 = 0, cnt = 0;
        for (let d = 0; d < 4; d++) {
          if (d === 0 && px === 0) continue;
          if (d === 1 && px === size - 1) continue;
          const n = pid + dirs[d];
          if (n >= 0 && n < total && covered[n]) {
            const no = n * 4;
            if (linBuf) {
              c0 += linBuf[no]; c1 += linBuf[no + 1]; c2 += linBuf[no + 2]; c3 += linBuf[no + 3];
            } else {
              c0 += outData[no]; c1 += outData[no + 1]; c2 += outData[no + 2]; c3 += outData[no + 3];
            }
            cnt++;
          }
        }
        if (cnt > 0) {
          const po = pid * 4;
          const inv = 1 / cnt;
          if (linBuf) {
            linBuf[po] = c0 * inv; linBuf[po + 1] = c1 * inv; linBuf[po + 2] = c2 * inv; linBuf[po + 3] = c3 * inv;
          } else {
            outData[po] = Math.round(c0 * inv); outData[po + 1] = Math.round(c1 * inv);
            outData[po + 2] = Math.round(c2 * inv); outData[po + 3] = Math.round(c3 * inv);
          }
          nextCovered[pid] = 1;
        }
      }
    }
    covered.set(nextCovered);
  }

  if (linBuf) {
    for (let pid = 0; pid < total; pid++) {
      if (!covered[pid]) continue;
      const o = pid * 4;
      outData[o] = linearToSrgbByte(linBuf[o]);
      outData[o + 1] = linearToSrgbByte(linBuf[o + 1]);
      outData[o + 2] = linearToSrgbByte(linBuf[o + 2]);
      outData[o + 3] = Math.round(Math.min(1, Math.max(0, linBuf[o + 3])) * 255);
    }
  }

  ctx.putImageData(new ImageData(outData, size, size), 0, 0);
  const baked = new THREE.CanvasTexture(outCanvas);
  baked.flipY = false;
  baked.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  baked.needsUpdate = true;
  return baked;
}

function accumulateMetrics(list: MeshMetrics[]): MeshMetrics {
  const out: MeshMetrics = {
    vertices: 0,
    triangles: 0,
    openEdges: 0,
    nonManifoldEdges: 0,
    degenerateTriangles: 0,
    duplicateVertices: 0,
    islands: 0,
    hasUvs: list.length > 0 && list.every((m) => m.hasUvs),
    uvOutOfBounds: 0,
    uvOverlapRate: 0,
    uvCoverage: 0,
  };
  if (list.length === 0) return out;
  for (const m of list) {
    out.vertices += m.vertices;
    out.triangles += m.triangles;
    out.openEdges += m.openEdges;
    out.nonManifoldEdges += m.nonManifoldEdges;
    out.degenerateTriangles += m.degenerateTriangles;
    out.duplicateVertices += m.duplicateVertices;
    out.islands += m.islands;
    out.uvOutOfBounds += m.uvOutOfBounds;
    out.uvOverlapRate += m.uvOverlapRate * Math.max(1, m.triangles);
    out.uvCoverage += m.uvCoverage * Math.max(1, m.triangles);
  }
  const weight = Math.max(1, out.triangles);
  out.uvOverlapRate /= weight;
  out.uvCoverage /= weight;
  return out;
}

/**
 * Cleans geometry topology, decimates with feature-edge QEM, unwraps non-overlapping UVs,
 * re-bakes base color + metallicRoughness textures via flat typed-array BVH + linear sRGB filtering,
 * and applies seamless crease-split normals.
 */
export async function cleanGlb(bytes: Uint8Array, options: CleanMeshOptions = {}): Promise<CleanGlbResult> {
  inspectGlb(bytes);
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const gltf = await new GLTFLoader().parseAsync(buf, "");
  assertStaticMesh(gltf.scene);

  const preset = options.preset ?? "clean-40k";
  const targetFaces = resolveTargetFaces(preset, options.targetFaces);
  const smooth = options.smooth ?? false;
  const doUnwrap = options.unwrapUvs ?? preset !== "none";
  const creaseAngle = options.creaseAngle ?? 45;

  const meshes: THREE.Mesh[] = [];
  gltf.scene.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) meshes.push(obj as THREE.Mesh);
  });

  const beforeMetricsList: MeshMetrics[] = [];
  const afterMetricsList: MeshMetrics[] = [];
  let totalQuads = 0;
  let totalTris = 0;

  const totalBeforeTris = meshes.reduce((sum, m) => {
    const idx = m.geometry.getIndex();
    const pos = m.geometry.getAttribute("position");
    return sum + (idx ? Math.floor(idx.count / 3) : pos ? Math.floor(pos.count / 3) : 0);
  }, 0);

  for (const node of meshes) {
    const source = geometryToIndexedMesh(node.geometry);
    const sourceClusters = buildPositionClusters(source.positions);
    beforeMetricsList.push(inspectMeshMetrics(source, sourceClusters));

    // Match atlas resolution cleanly to source texture up to 1024px unless explicitly overridden
    const mats = Array.isArray(node.material) ? node.material : [node.material];
    const srcTexWidth = mats.reduce((maxW, mat) => {
      const w = ((mat as THREE.MeshStandardMaterial).map?.image as { width?: number } | undefined)?.width ?? 0;
      return Math.max(maxW, w);
    }, 0);
    const atlasSize = options.atlasSize ?? Math.min(1024, Math.max(512, srcTexWidth));

    let working = source;
    if (preset !== "none" || smooth || doUnwrap || targetFaces) {
      // Preserve UVs if we are NOT re-unwrapping (e.g. "Transform only" + "Smooth noisy surfaces")
      working = weldAndRepairMesh(working, { preserveUvs: !doUnwrap });
      if (smooth) {
        working = taubinSmoothCreaseAware(working, 4, 0.45, -0.47, Math.max(48, creaseAngle + 5));
      }
      if (targetFaces && totalBeforeTris > targetFaces) {
        const meshShare = Math.max(12, Math.round((Math.floor(source.indices.length / 3) / Math.max(1, totalBeforeTris)) * targetFaces));
        working = decimateQemFeaturePreserving(working, {
          targetFaces: meshShare,
          featureCreaseDeg: Math.max(25, creaseAngle - 10),
        });
      }
      if (doUnwrap) {
        working = unwrapCleanUvs(working, { gutterPx: 4, atlasSize });
      }
      working = computeCreaseSplitNormals(working, creaseAngle);

      if (doUnwrap && source.uvs && typeof document !== "undefined") {
        const corr = buildUvCorrespondence(source, working, atlasSize);
        if (corr) {
          for (const mat of mats) {
            const std = mat as THREE.MeshStandardMaterial;
            if (std.map) {
              const baked = rebakeTextureWithMap(std.map, corr, true);
              if (baked) {
                std.map.dispose();
                std.map = baked;
              }
            }
            if (std.roughnessMap) {
              const bakedRough = rebakeTextureWithMap(std.roughnessMap, corr, false);
              if (bakedRough) {
                std.roughnessMap.dispose();
                std.roughnessMap = bakedRough;
                if (std.metalnessMap) std.metalnessMap = bakedRough;
              }
            }
            if (std.normalMap) {
              std.normalMap.dispose();
              std.normalMap = null;
            }
            std.needsUpdate = true;
          }
        }
      }

      node.geometry.dispose();
      node.geometry = indexedMeshToGeometry(working);
    }

    afterMetricsList.push(inspectMeshMetrics(working));
    const quads = countCleanQuads(working);
    totalQuads += quads.quadCount;
    totalTris += quads.triCount;
  }

  if (options.transform && Object.keys(options.transform).length > 0) {
    transformMesh(gltf.scene, options.transform);
  }

  const out = (await new GLTFExporter().parseAsync(gltf.scene, { binary: true })) as ArrayBuffer;
  const totalOutFaces = totalQuads + totalTris;
  return {
    bytes: new Uint8Array(out),
    before: accumulateMetrics(beforeMetricsList),
    after: accumulateMetrics(afterMetricsList),
    quadCount: totalQuads,
    triCount: totalTris,
    quadRatio: totalOutFaces > 0 ? totalQuads / totalOutFaces : 0,
  };
}

/**
 * Converts a binary GLB 2 mesh into a clean Wavefront OBJ pairing coplanar triangle diagonals
 * into convex quads while preserving UVs and crease-split normals.
 */
export async function glbToCleanQuadObj(bytes: Uint8Array, creaseAngle = 45): Promise<string> {
  inspectGlb(bytes);
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const gltf = await new GLTFLoader().parseAsync(buf, "");
  assertStaticMesh(gltf.scene);

  const chunks: string[] = [];
  gltf.scene.updateMatrixWorld(true);
  let meshIdx = 0;

  gltf.scene.traverse((obj) => {
    const meshObj = obj as THREE.Mesh;
    if (!meshObj.isMesh) return;
    meshIdx++;
    const cloned = meshObj.geometry.clone();
    cloned.applyMatrix4(meshObj.matrixWorld);
    const raw = geometryToIndexedMesh(cloned);
    cloned.dispose();

    const withNormals = raw.normals ? raw : computeCreaseSplitNormals(raw, creaseAngle);
    const quads = pairTrianglesToQuads(withNormals);
    const name = meshObj.name?.trim() || `Part_${meshIdx}`;
    chunks.push(formatCleanQuadObj(quads, name));
  });

  return chunks.join("\n");
}
