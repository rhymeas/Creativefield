import {
  BufferAttribute,
  BufferGeometry,
  Color,
  NormalBlending,
  Points,
  ShaderMaterial,
} from "three";

export interface PointCloudLoaderHandle {
  points: Points;
  update: (timeSec: number, opacity: number, pixelRatio: number) => void;
  dispose: () => void;
}

const VERT = /* glsl */ `
attribute vec3 aPos0;
attribute vec3 aPos1;
attribute vec3 aPos2;
attribute vec2 aSeed;

uniform float uTime;
uniform float uPixelRatio;
uniform float uPointBase;
uniform float uOpacity;

varying float vAccent;
varying float vAlpha;

void main() {
  float period = 6.0;
  float phase = mod(uTime, period) / 2.0; // 0..3
  float idx = floor(phase);
  float frac = fract(phase);
  float wave = smoothstep(0.12, 0.88, clamp(frac * 1.35 - aSeed.x * 0.35, 0.0, 1.0));

  vec3 fromP = aPos0;
  vec3 toP = aPos1;
  if (idx > 0.5 && idx < 1.5) {
    fromP = aPos1;
    toP = aPos2;
  } else if (idx >= 1.5) {
    fromP = aPos2;
    toP = aPos0;
  }

  vec3 pos = mix(fromP, toP, wave);
  float breath = 1.0 + 0.025 * sin(uTime * 2.1 + aSeed.x * 6.28318);
  pos *= breath;

  // Slow studio turntable rotation around Y axis
  float angle = uTime * 0.42;
  float ca = cos(angle);
  float sa = sin(angle);
  vec3 rot = vec3(pos.x * ca + pos.z * sa, pos.y, -pos.x * sa + pos.z * ca);

  vec4 mvPos = modelViewMatrix * vec4(rot, 1.0);
  gl_Position = projectionMatrix * mvPos;

  float depth = max(0.6, -mvPos.z);
  gl_PointSize = clamp(uPointBase * uPixelRatio / depth, 1.5, 13.0);
  vAccent = step(0.82, aSeed.y);
  vAlpha = uOpacity * mix(0.24, 0.94, smoothstep(4.2, 1.8, depth));
}
`;

const FRAG = /* glsl */ `
uniform vec3 uColorBase;
uniform vec3 uColorAccent;

varying float vAccent;
varying float vAlpha;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  if (d > 0.5) discard;
  float soft = smoothstep(0.5, 0.14, d);
  vec3 col = mix(uColorBase, uColorAccent, vAccent);
  gl_FragColor = vec4(col, soft * vAlpha);
}
`;

const ICO_EDGES: readonly [number, number][] = (() => {
  const edges: [number, number][] = [];
  const t = (1 + Math.sqrt(5)) / 2;
  const raw: [number, number, number][] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ];
  for (let i = 0; i < raw.length; i++) {
    for (let j = i + 1; j < raw.length; j++) {
      const dx = raw[i][0] - raw[j][0];
      const dy = raw[i][1] - raw[j][1];
      const dz = raw[i][2] - raw[j][2];
      if (Math.abs(dx * dx + dy * dy + dz * dz - 4) < 0.05) {
        edges.push([i, j]);
      }
    }
  }
  return edges;
})();

const ICO_VERTS: readonly [number, number, number][] = (() => {
  const t = (1 + Math.sqrt(5)) / 2;
  const raw: [number, number, number][] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ];
  return raw.map(([x, y, z]) => {
    const l = Math.hypot(x, y, z) || 1;
    return [(x / l) * 0.84, (y / l) * 0.84, (z / l) * 0.84];
  });
})();

/**
 * Minimalistic 512-particle GPU morphing point-cloud loader cycling smoothly between
 * a Fibonacci sphere, a torus, and an edge-sampled icosahedron lattice.
 */
export function createPointCloudLoader(
  compact: boolean,
  baseColor: Color,
  accentColor: Color,
): PointCloudLoaderHandle {
  const count = 512;
  const pos0 = new Float32Array(count * 3);
  const pos1 = new Float32Array(count * 3);
  const pos2 = new Float32Array(count * 3);
  const seed = new Float32Array(count * 2);

  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const majorR = 0.62;
  const minorR = 0.25;
  const perEdge = Math.max(1, Math.floor(count / ICO_EDGES.length));

  for (let i = 0; i < count; i++) {
    const uFrac = (i + 0.5) / count;
    // Shape 0: Fibonacci Sphere
    const y = 1 - uFrac * 2;
    const rad = Math.sqrt(Math.max(0, 1 - y * y));
    const th = goldenAngle * i;
    pos0[i * 3] = Math.cos(th) * rad * 0.82;
    pos0[i * 3 + 1] = y * 0.82;
    pos0[i * 3 + 2] = Math.sin(th) * rad * 0.82;

    // Shape 1: Golden-ratio Torus (tilted cleanly in 3D)
    const uAngle = ((i * 0.61803398875) % 1) * Math.PI * 2;
    const vAngle = uFrac * Math.PI * 2 * 13;
    const tx = (majorR + minorR * Math.cos(vAngle)) * Math.cos(uAngle);
    const ty = minorR * Math.sin(vAngle);
    const tz = (majorR + minorR * Math.cos(vAngle)) * Math.sin(uAngle);
    const tilt = 0.42;
    pos1[i * 3] = tx;
    pos1[i * 3 + 1] = ty * Math.cos(tilt) - tz * Math.sin(tilt);
    pos1[i * 3 + 2] = ty * Math.sin(tilt) + tz * Math.cos(tilt);

    // Shape 2: Edge-sampled Icosahedron Lattice
    const edgeIdx = Math.floor(i / perEdge) % ICO_EDGES.length;
    const tEdge = ((i % perEdge) + 0.5) / perEdge;
    const [vaIdx, vbIdx] = ICO_EDGES[edgeIdx];
    const va = ICO_VERTS[vaIdx];
    const vb = ICO_VERTS[vbIdx];
    pos2[i * 3] = va[0] + (vb[0] - va[0]) * tEdge;
    pos2[i * 3 + 1] = va[1] + (vb[1] - va[1]) * tEdge;
    pos2[i * 3 + 2] = va[2] + (vb[2] - va[2]) * tEdge;

    seed[i * 2] = uFrac;
    seed[i * 2 + 1] = ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1;
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(pos0, 3));
  geometry.setAttribute("aPos0", new BufferAttribute(pos0, 3));
  geometry.setAttribute("aPos1", new BufferAttribute(pos1, 3));
  geometry.setAttribute("aPos2", new BufferAttribute(pos2, 3));
  geometry.setAttribute("aSeed", new BufferAttribute(seed, 2));

  const material = new ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uPointBase: { value: compact ? 8.5 : 10.5 },
      uOpacity: { value: 1 },
      uColorBase: { value: baseColor.clone() },
      uColorAccent: { value: accentColor.clone() },
    },
  });

  const points = new Points(geometry, material);
  points.frustumCulled = false;

  return {
    points,
    update: (timeSec, opacity, pixelRatio) => {
      material.uniforms.uTime.value = timeSec;
      material.uniforms.uOpacity.value = opacity;
      material.uniforms.uPixelRatio.value = pixelRatio;
    },
    dispose: () => {
      points.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
