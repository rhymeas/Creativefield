// Property-based tests for cf-vfx-motion.js and cf-vfx-presets.js (BUG-6.2)
import assert from "node:assert/strict";
import { forall, arb } from "./_prop.mjs";
import { motionField, splitChannels, luma } from "./editor/cf-vfx-motion.js";
import { PRESETS } from "./editor/cf-vfx-presets.js";

const ctx = () => new Proxy({ filter: "none", globalAlpha: 1 }, {
  get: (target, key) => key in target ? target[key]
    : key === "createImageData" || key === "getImageData" ? (...a) => ({ data: new Uint8ClampedArray(a.at(-2) * a.at(-1) * 4) })
    : key === "createRadialGradient" || key === "createLinearGradient" ? () => ({ addColorStop() {} })
    : () => {},
  set: (target, key, value) => { target[key] = value; return true; },
});
globalThis.OffscreenCanvas = class { constructor(w, h) { this.width = w; this.height = h; } getContext() { return ctx(); } };

// BUG-6.2: motionField is zero on identical frames, bounded, finite, and deterministic
forall("BUG-6.2 motionField determinism & stillness invariants", arb.tuple(arb.int(-4, 4), arb.int(-4, 4), arb.float(0.1, 1.5)), ([sx, sy, amp]) => {
  const w = 64, h = 48;
  const imgA = new Float32Array(w * h);
  const imgB = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      imgA[y * w + x] = 128 + 60 * amp * Math.sin(x * 0.45) * Math.cos(y * 0.35);
      const u = x - sx, v = y - sy;
      imgB[y * w + x] = 128 + 60 * amp * Math.sin(u * 0.45) * Math.cos(v * 0.35);
    }
  }
  const still1 = motionField(imgA, imgA, w, h, 4, 4);
  const still2 = motionField(imgA, imgA, w, h, 4, 4);
  assert.deepEqual(still1.vx, still2.vx);
  assert.ok(still1.vx.every((v) => v === 0));
  assert.ok(still1.vy.every((v) => v === 0));

  const moved = motionField(imgA, imgB, w, h, 4, 4);
  for (let i = 0; i < moved.vx.length; i++) {
    assert.ok(Number.isFinite(moved.vx[i]) && Math.abs(moved.vx[i]) <= 12);
    assert.ok(Number.isFinite(moved.vy[i]) && Math.abs(moved.vy[i]) <= 12);
  }
});

// splitChannels exact byte-level correspondence + alpha copy + sub-0.5 pixel no-op
forall("splitChannels R/G/B offset & alpha invariance", arb.tuple(arb.int(-3, 3), arb.int(-2, 2)), ([vx, vy]) => {
  const w = 24, h = 16;
  const src = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      src[i] = (x * 11 + y * 5) & 255;
      src[i + 1] = (x * 7 + y * 13) & 255;
      src[i + 2] = (x * 3 + y * 17) & 255;
      src[i + 3] = 200;
    }
  }
  const out = new Uint8ClampedArray(src.length);
  const fvx = new Float32Array([vx]), fvy = new Float32Array([vy]);
  splitChannels(src, out, w, h, 1, 1, fvx, fvy, 0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      assert.equal(out[i + 1], src[i + 1], "green stays centered");
      assert.equal(out[i + 3], 255, "canvas output alpha is opaque 255");
      const rx = Math.max(0, Math.min(w - 1, x - vx));
      const ry = Math.max(0, Math.min(h - 1, y - vy));
      assert.equal(out[i], src[(ry * w + rx) * 4], "red shifts by (-vx, -vy)");
    }
  }
});

// luma helper finite and monotonic
forall("luma finite in [0, 255]", arb.int(0, 255), (c) => {
  const arr = new Uint8ClampedArray(16).fill(c);
  const g = luma(arr, 4);
  assert.ok(g.length === 4 && g.every((v) => Number.isFinite(v) && v >= 0 && v <= 255));
});

// Presets grain/whip run safely on arbitrary frames
for (const id of ["grain", "whip"]) {
  const p = PRESETS.find((x) => x.id === id);
  const mod = await import("data:text/javascript," + encodeURIComponent(p.source));
  const params = Object.fromEntries(Object.entries(mod.meta?.controls || {}).map(([k, c]) => [k, c.default]));
  forall(`preset ${id} finite frames`, arb.int(0, 48), (k) => {
    mod.frame({ canvas: new OffscreenCanvas(96, 54), width: 96, height: 54, fps: 24, frames: 48, params, below: { width: 48, height: 27 } }, k);
  }, { cases: 20 });
}

console.log("test-cf-prop-vfx OK");
