// Property-based tests for cf-frame.js, cf-reframe.js, cf-inout.js (BUG-1.10, 5.1, 5.2, 8.14, 9.5)
import assert from "node:assert/strict";
import { forall, arb } from "./_prop.mjs";
import { toneTable, calm, spaceOf, unusualView } from "./editor/cf-frame.js";
import { view, viewBox, dragged, kept, shapeOf } from "./editor/cf-reframe.js";
import { marks, snapTo } from "./editor/cf-inout.js";

// toneTable: monotone, t[0] === 9, t[255] === 255
{
  const t = toneTable();
  assert.equal(t.length, 256);
  assert.equal(t[0], 9);
  assert.equal(t[255], 255);
  for (let i = 1; i < 256; i++) assert.ok(t[i] >= t[i - 1]);
}

// calm preserves luminance direction & alpha byte, never NaN/overflow
forall("calm RGB bounds & alpha preservation", arb.array(arb.int(0, 255), { minLen: 16, maxLen: 64 }), (bytes) => {
  const n = Math.floor(bytes.length / 4);
  const rgba = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n * 4; i++) rgba[i] = bytes[i];
  const beforeAlpha = Array.from({ length: n }, (_, i) => rgba[i * 4 + 3]);
  const res = calm(rgba);
  assert.ok(Number.isFinite(res.keep) && res.keep >= 0.5 && res.keep <= 1.0);
  for (let i = 0; i < n; i++) assert.equal(rgba[i * 4 + 3], beforeAlpha[i]);
});

// BUG-5.1 & 5.2: view() rectangle always stays inside unit picture [0, 1] x [0, 1]
forall(
  "BUG-5.1/5.2 reframe view window inside unit frame",
  arb.tuple(
    arb.float(0.5, 6),
    arb.float(-2, 2),
    arb.float(-2, 2),
    arb.choose([null, 9 / 16, 1, 16 / 9, 2.39]),
    arb.float(0.5, 3),
  ),
  ([zoom, x, y, outAspect, srcAspect]) => {
    const f = { zoom, x, y };
    const v = view(f, outAspect, srcAspect);
    assert.ok(v.w > 0 && v.w <= 1 + 1e-12);
    assert.ok(v.h > 0 && v.h <= 1 + 1e-12);
    assert.ok(v.left >= -1e-12 && v.left + v.w <= 1 + 1e-12);
    assert.ok(v.top >= -1e-12 && v.top + v.h <= 1 + 1e-12);
    const box = viewBox(f, outAspect, srcAspect);
    if (v.w >= 0.9999 && v.h >= 0.9999) assert.equal(box, "none");
    else assert.ok(box.startsWith("inset("));

    const dr = dragged(f, 0.1, -0.1, outAspect, srcAspect);
    assert.ok(dr.x >= -1 && dr.x <= 1 && dr.y >= -1 && dr.y <= 1);
    const k = kept(f);
    if (k !== null) assert.ok(k.zoom >= 1 && k.zoom <= 4 && k.x >= -1 && k.x <= 1 && k.y >= -1 && k.y <= 1);
    assert.equal(shapeOf({ cf_shape: "portrait" }), 9 / 16);
  },
);

// BUG-1.10: marks() guarantees 0 <= in < out regardless of unordered/negative inputs
forall(
  "BUG-1.10 inout marks ordering 0 <= in < out",
  arb.tuple(arb.int(-50, 500), arb.int(-50, 500), arb.int(1, 400), arb.bool(), arb.bool()),
  ([rawIn, rawOut, end, hasIn, hasOut]) => {
    const range = {
      ...(hasIn ? { in: rawIn } : {}),
      ...(hasOut ? { out: rawOut } : {}),
    };
    const m = marks(range, end);
    assert.ok(m.in >= 0, `in=${m.in} >= 0`);
    assert.ok(m.out >= 1, `out=${m.out} >= 1`);
    assert.ok(m.in < m.out, `in=${m.in} < out=${m.out}`);
    assert.equal(m.inAuto, !hasIn);
    assert.equal(m.outAuto, !hasOut);
    const snapped = snapTo(rawIn, [0, 24, 48, 96], 5);
    assert.ok(snapped >= 0);
  },
);

// BUG-9.5: OTS recognized both in Camera words AND in What happens when Camera is plain
forall(
  "BUG-9.5 OTS camera/action detection",
  arb.choose(["Medium shot", "Wide shot", ""]),
  (cam) => {
    const action = "Inside the cab, seen from behind @Ingrid's shoulder";
    assert.ok(spaceOf(cam, action).startsWith("Seen from behind"));
    assert.ok(unusualView(action));
  },
);

// BUG-8.14: cf-frame picture path never sends /free before submitting image
import { readFileSync } from "node:fs";
{
  const src = readFileSync(new URL("./editor/cf-frame.js", import.meta.url), "utf8");
  const code = src.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(!/\/free/.test(code), "cf-frame.js must not call /free");
}

console.log("test-cf-prop-frame OK");
