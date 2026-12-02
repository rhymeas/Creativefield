// Checks for the ready-made VFX. Run with node: node scripts/h3-editor-cf/test-cf-vfx.mjs
import assert from "node:assert/strict";
import { PRESETS, presetOf } from "./editor/cf-vfx-presets.js";

// A stand-in 2D canvas: every drawing call is accepted, image data is real, nothing is drawn.
const context = () => new Proxy({ filter: "none", globalAlpha: 1 }, {
  get: (target, key) => key in target ? target[key]
    : key === "createImageData" || key === "getImageData" ? (...a) => ({ data: new Uint8ClampedArray(a.at(-2) * a.at(-1) * 4) })
    : key === "createRadialGradient" || key === "createLinearGradient" ? () => ({ addColorStop() {} })
    : () => {},
  set: (target, key, value) => { target[key] = value; return true; },
});
globalThis.OffscreenCanvas = class { constructor(w, h) { this.width = w; this.height = h; } getContext() { return context(); } };

assert.equal(new Set(PRESETS.map((p) => p.id)).size, PRESETS.length);
assert.ok(presetOf("empty") && presetOf("grain") && !presetOf("nothing"));
for (const preset of PRESETS) {
  const module = await import("data:text/javascript," + encodeURIComponent(preset.source));
  assert.equal(typeof module.frame, "function", preset.id);
  const params = Object.fromEntries(Object.entries(module.meta?.controls || {}).map(([k, c]) => [k, c.default]));
  for (const [k, c] of Object.entries(module.meta?.controls || {})) {
    assert.ok(["text", "number", "color", "enum"].includes(c.type), preset.id + "." + k);
    if (c.type === "enum") assert.ok(c.options.includes(c.default), preset.id + "." + k);
    if (c.type === "number") assert.ok(c.default >= c.min && c.default <= c.max, preset.id + "." + k);
  }
  const frames = Math.max(6, Math.round(preset.seconds * 24));
  for (const [k, c] of Object.entries(module.meta?.controls || {})) {   // every choice of a dropdown draws too
    for (const option of c.type === "enum" ? c.options : []) {
      module.frame({ canvas: new OffscreenCanvas(192, 108), width: 192, height: 108, fps: 24, frames, params: { ...params, [k]: option }, below: { width: 64, height: 36 } }, 1);
    }
  }
  for (const below of [null, { width: 64, height: 36 }]) {
    for (const k of [0, Math.floor(frames / 2), frames - 1]) {
      module.frame({ canvas: new OffscreenCanvas(192, 108), width: 192, height: 108, fps: 24, frames, params, below }, k);
    }
  }
}

// Motion aberration (user 2026-11-30): the block search finds a known move, still pictures give no move, and the split
// moves red and blue apart along it while green stays.
{
  const { motionField, splitChannels } = await import("./editor/cf-vfx-motion.js");
  const aw = 96, ah = 54, pic = (sx, sy) => {
    const g = new Float32Array(aw * ah);
    for (let y = 0; y < ah; y++) for (let x = 0; x < aw; x++) {
      const u = x - sx, v = y - sy;
      g[y * aw + x] = 128 + 60 * Math.sin(u * 0.7) * Math.cos(v * 0.5) + 50 * Math.sin((u + v) * 0.23);
    }
    return g;
  };
  const still = motionField(pic(0, 0), pic(0, 0), aw, ah, 8, 8);
  assert.ok(still.vx.every((v) => v === 0) && still.vy.every((v) => v === 0));
  const moved = motionField(pic(0, 0), pic(3, -2), aw, ah, 8, 8);
  const mid = Math.floor(moved.gy / 2) * moved.gx + Math.floor(moved.gx / 2);
  assert.ok(Math.abs(moved.vx[mid] - 3) < 0.35 && Math.abs(moved.vy[mid] + 2) < 0.35, moved.vx[mid] + "," + moved.vy[mid]);
  const flat = motionField(new Float32Array(aw * ah).fill(90), new Float32Array(aw * ah).fill(90), aw, ah, 8, 8);
  assert.ok(flat.vx.every((v) => v === 0));
  const w = 20, h = 4, src = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; src[i] = src[i + 1] = src[i + 2] = x === 10 ? 255 : 0; }
  const out = new Uint8ClampedArray(src.length), one = (v) => new Float32Array([v]);
  splitChannels(src, out, w, h, 1, 1, one(3), one(0), 0);
  const row = (c) => [...Array(w).keys()].filter((x) => out[(1 * w + x) * 4 + c] > 0);
  assert.deepEqual(row(0), [13]); assert.deepEqual(row(1), [10]); assert.deepEqual(row(2), [7]);
  splitChannels(src, out, w, h, 1, 1, one(0.2), one(0), 0);   // under half a pixel: unchanged
  assert.deepEqual(row(0), [10]);
  // The module itself: frames in order measure the move; a jump waits for the next frame.
  const look = presetOf("motionrgb");
  assert.ok(look && look.group === "Motion");
  const module = await import("data:text/javascript," + encodeURIComponent(look.source));
  const params = Object.fromEntries(Object.entries(module.meta.controls).map(([k, c]) => [k, c.default]));
  for (const k of [0, 1, 2, 40, 41]) module.frame({ canvas: new OffscreenCanvas(192, 108), width: 192, height: 108, fps: 24, frames: 72, params, below: { width: 64, height: 36 } }, k);
}

// Ready-made clips render a moment after a change, never while queued, with an error, or when written by hand.
const { due } = await import("./editor/cf-vfx.js");
const seen = new Map();
const fx = [{ id: "a", rev: 1, cf_auto: true }, { id: "b", rev: 1 }, { id: "c", rev: 1, cf_auto: true, queued: true }, { id: "d", rev: 1, cf_auto: true, error: "x" }];
const stale = () => "stale";
assert.deepEqual(due(fx, stale, 0, seen), []);
assert.deepEqual(due(fx, stale, 1000, seen), []);
assert.deepEqual(due(fx, stale, 1600, seen).map((e) => e.id), ["a"]);
fx[0].rev = 2;                                        // a slider moved: wait again
assert.deepEqual(due(fx, stale, 1700, seen), []);
assert.deepEqual(due(fx, () => "", 5000, seen), []);   // rendered: nothing to do
// Transitions snap to the nearest cut.
const { nearestCut } = await import("./editor/cf-vfx.js");
const len = (i) => i.out - i.in;
assert.equal(nearestCut([{ start: 0, in: 0, out: 50 }, { start: 50, in: 0, out: 40 }], 40, len), 50);
assert.equal(nearestCut([{ start: 10, in: 0, out: 20 }], 200, len), 30);
assert.equal(nearestCut([], 10, len), null);
assert.ok(PRESETS.filter((p) => p.transition).every((p) => p.group === "Transitions"));
// Every cut transition of the panel has a look on a VFX clip, with settings that look has (user 2026-11-30).
const { CUT_TO_VFX } = await import("./editor/cf-vfx-cuts.js");
const { EFFECTS } = await import("./editor/cf-effects.js");
for (const effect of EFFECTS) {
  const look = CUT_TO_VFX[effect.id];
  assert.ok(look && presetOf(look.preset), effect.id);
  const module = await import("data:text/javascript," + encodeURIComponent(presetOf(look.preset).source));
  for (const key of Object.keys(look.params)) assert.ok(key in module.meta.controls, effect.id + "." + key);
}
assert.ok(PRESETS.filter((p) => p.group === "Cut").length === 4);   // not listed in the panel
// The Effects panel's search: every word must be found.
const { matches } = await import("./editor/cf-fxpanel.js");
assert.ok(matches("Film grain Fine moving film grain", "grain"));
assert.ok(matches("RGB split Chromatic aberration", "chromatic split"));
assert.ok(!matches("Whip pan", "glitch"));
assert.ok(matches("Anything", ""));
// The viewer zoom keeps the picture under the pointer still, and fit clears the pan.
const { zoomAt, previewWidth } = await import("./editor/cf-view.js");
const z2 = zoomAt({ zoom: 1, x: 0, y: 0 }, 2, { x: 100, y: 50 });
assert.deepEqual(z2, { zoom: 2, x: -100, y: -50 });             // the point 100,50 from the middle stays at 100,50
assert.deepEqual(zoomAt(z2, 0.5, { x: 0, y: 0 }), { zoom: 1, x: 0, y: 0 });
assert.equal(zoomAt({ zoom: 7, x: 0, y: 0 }, 99, { x: 0, y: 0 }).zoom, 8);
assert.equal(previewWidth(1920, false, { paused: "full", playing: "half" }), 1920);
assert.equal(previewWidth(1920, true, { paused: "full", playing: "half" }), 960);
assert.equal(previewWidth(1920, true, { paused: "full", playing: "quarter" }), 480);
// Side boxes: kept places win, unknown ids drop out, a box named nowhere returns to its usual left place; groups.
const { arrangement, moveBox } = await import("./editor/cf-dock.js");
const sides = (l) => ({ left: l.left, right: l.right });
assert.deepEqual(sides(arrangement({})), { left: ["clips", "refs", "effects"], right: [] });
assert.deepEqual(sides(arrangement({ left: ["clips", "refs"], right: ["effects"] })), { left: ["clips", "refs"], right: ["effects"] });
assert.deepEqual(sides(arrangement({ left: ["refs"], right: ["effects", "old"] })), { left: ["clips", "refs"], right: ["effects"] });
assert.deepEqual(sides(arrangement({ left: [["refs", "old"]], right: [] })), { left: ["clips", "refs", "effects"], right: [] });   // a group of one is a box
const start = arrangement({});
const stacked = moveBox(start, "effects", "left", 1, true);                // Effects dropped onto References: tabs
assert.deepEqual(sides(stacked), { left: ["clips", ["refs", "effects"]], right: [] });
assert.equal(stacked.active.refs, "effects");
const out = moveBox(stacked, "effects", "right", 0);                       // its tab dragged to the right panel
assert.deepEqual(sides(out), { left: ["clips", "refs"], right: ["effects"] });
assert.deepEqual(sides(moveBox(start, "refs", "left", 1)), sides(start)); // dropped on its own place: stays
assert.deepEqual(sides(moveBox(start, "clips", "left", 3)), { left: ["refs", "effects", "clips"], right: [] });
// A whole group moves by its grip (user 2026-11-30), and joins another box when dropped onto it.
const { moveGroup } = await import("./editor/cf-dock.js");
const moved = moveGroup(stacked, "refs", "right", 0);
assert.deepEqual(sides(moved), { left: ["clips"], right: [["refs", "effects"]] });
assert.equal(moved.active.refs, "effects");                                // its open tab stays open
assert.deepEqual(sides(moveGroup(stacked, "refs", "left", 0)), { left: [["refs", "effects"], "clips"], right: [] });
const joined = moveGroup(stacked, "refs", "left", 0, true);                // onto Clips: one group of three
assert.deepEqual(sides(joined), { left: [["clips", "refs", "effects"]], right: [] });
assert.deepEqual(sides(moveGroup(stacked, "refs", "left", 1)), sides(stacked));   // onto its own place: stays
// A box between the right panel's sections keeps the section's name; a box that left the right side loses it.
const anchored = arrangement({ left: ["clips"], right: ["refs", "effects"], anchors: { refs: { section: "Shot", before: false }, clips: { section: "Shot" }, gone: { section: "X" } } });
assert.deepEqual(anchored.anchors, { refs: { section: "Shot", before: false } });
assert.deepEqual(moveBox(anchored, "refs", "left", 0).anchors, {});
// Folded boxes are kept by id, through moves; unknown ids and other values drop out.
const folded = arrangement({ folded: { refs: true, clips: "yes", old: true } });
assert.deepEqual(folded.folded, { refs: true });
assert.deepEqual(moveBox(folded, "refs", "right", 0).folded, { refs: true });
console.log("cf-vfx: all checks passed (" + PRESETS.length + " presets)");
