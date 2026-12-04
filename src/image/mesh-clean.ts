/**
 * High-speed, zero-allocation pure-mathematics 3D geometry repair, crease-aware Taubin smoothing,
 * scale-invariant Link-Condition QEM decimation, triangle-to-quad pairing, spatial crease normals,
 * and exact 2D-SAT non-overlapping UV charting.
 */

export type {IndexedMesh, MeshMetrics, WeldRepairOptions, DecimateOptions, CleanUvOptions, QuadMesh} from "./mesh/mesh-core";
export {buildPositionClusters} from "./mesh/mesh-core";
export {inspectMeshMetrics, weldAndRepairMesh, taubinSmoothCreaseAware} from "./mesh/mesh-repair";
export {decimateQemFeaturePreserving} from "./mesh/mesh-decimate";
export {unwrapCleanUvs} from "./mesh/mesh-uv";
export {computeCreaseSplitNormals, countCleanQuads, pairTrianglesToQuads, formatCleanQuadObj} from "./mesh/mesh-normals-quads";
