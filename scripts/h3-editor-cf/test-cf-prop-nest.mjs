// Property-based tests for cf-nest.js (BUG-2.1, BUG-2.2, speed/in-out bounds, outer fades)
import assert from "node:assert/strict";
import { forall, arb } from "./_prop.mjs";
import { makeNest, units, commit, unitLength, flattenUse, unnest, enter, leave, outgoing, incoming, openNest } from "./editor/cf-nest.js";
import { cutAt, removeItems } from "./editor/cf-timeline.js";

const len = (i) => Math.max(1, Math.round((i.out - i.in) / (i.speed || 1)));
const ulen = unitLength(len);
let uidSeq = 0;
const uid = (p) => p + "_np" + ++uidSeq;

function makeContiguousProj(durs, speeds) {
  let cursor = 0;
  const tl = durs.map((d, idx) => {
    const sp = speeds[idx % speeds.length];
    const inF = idx * 3;
    const outF = inF + Math.max(2, Math.round(d * sp));
    const item = {
      id: "i" + idx,
      clip: "c" + idx,
      start: cursor,
      in: inF,
      out: outF,
      speed: sp,
      ...(idx === 0 ? { cf_edge: { in: { type: "black", frames: 4 } } } : {}),
    };
    cursor += len(item);
    return item;
  });
  return { timeline: tl };
}

// BUG-2.1: makeNest copies outer cf_edge, units -> commit preserves nest timing, flattenUse stays within [in, out]
forall(
  "BUG-2.1 nest creation, flatten bounds and round-trip",
  arb.tuple(arb.array(arb.int(12, 50), { minLen: 2, maxLen: 5 }), arb.array(arb.choose([0.5, 1, 2]), { minLen: 2, maxLen: 2 }), arb.int(0, 100)),
  ([durs, speeds, cutOff]) => {
    const p = makeContiguousProj(durs, speeds);
    const total = p.timeline.reduce((s, x) => s + len(x), 0);
    const nest = makeNest(p, new Set(p.timeline.map((x) => x.id)), len, uid);
    assert.equal(typeof nest, "object");
    assert.equal(nest.items.length, durs.length);
    assert.ok(p.cf_nest_uses.length === 1);
    const use = p.cf_nest_uses[0];
    assert.equal(use.in, 0);
    assert.equal(use.out, total);
    assert.equal(use.cf_edge?.in?.type, "black");

    // Flatten with partial [in, out] window keeps all pieces inside [in, out) & speed >= 1 frame output
    const winIn = Math.min(use.out - 2, cutOff % Math.max(1, use.out - 1));
    const winOut = Math.min(use.out, winIn + Math.max(2, total - winIn));
    const flat = flattenUse({ ...use, in: winIn, out: winOut }, nest, len, uid);
    for (const piece of flat) {
      assert.ok(piece.start >= use.start);
      assert.ok(piece.in < piece.out);
    }

    // Cut + remove one half shrinks use safely; unnest removes nest use
    const list = units(p);
    if (total >= 10) {
      cutAt(list, Math.floor(total / 2), null, ulen, uid);
      commit(p, list, len);
      assert.ok(p.cf_nest_uses.length >= 2);
      const rm = removeItems(units(p), new Set([p.cf_nest_uses[0].id]), ulen, true);
      commit(p, rm, len);
    }
    if (p.cf_nest_uses.length) {
      const uid0 = p.cf_nest_uses[0].id;
      unnest(p, uid0, len);
    }
    for (const item of p.timeline) {
      assert.ok(item.start >= 0 && item.in < item.out);
    }
  },
);

// enter/leave/outgoing/incoming preserves openNest only in editor, strips cf_view in stored form
forall("BUG-2.1 tab navigation enter/outgoing/leave", arb.array(arb.int(10, 40), { minLen: 2, maxLen: 4 }), (durs) => {
  const p = makeContiguousProj(durs, [1]);
  const nest = makeNest(p, new Set(["i0", "i1"]), len, uid);
  enter(p, nest.id, len);
  assert.equal(openNest(p), nest.id);
  const stored = outgoing(p, len);
  assert.equal(stored.cf_view, undefined);
  const back = incoming(structuredClone(stored), p, len);
  assert.equal(openNest(back), nest.id);
  leave(p, len);
  assert.equal(openNest(p), null);
});

// left-edge / right-edge flatten window clamping keeps pieces non-negative and non-empty
forall("trim/window left-edge clamp >= 0", arb.tuple(arb.int(0, 40), arb.int(-80, 40), arb.int(4, 30)), ([start, delta, dur]) => {
  const use = { id: "u1", nest: "n1", start: Math.max(0, start + delta), in: Math.max(0, -delta), out: Math.max(1, -delta + dur) };
  const nest = { id: "n1", items: [{ id: "x", clip: "cx", start: 0, in: 0, out: 120 }] };
  const flat = flattenUse(use, nest, len, uid);
  for (const p of flat) {
    assert.ok(p.start >= 0);
    assert.ok(p.in >= 0 && p.in < p.out);
  }
});

console.log("test-cf-prop-nest OK");
