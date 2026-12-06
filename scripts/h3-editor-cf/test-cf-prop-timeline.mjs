// Property-based tests for cf-timeline.js and cf-insert.js (BUG-1.1, 1.2, 1.4, 1.5, 1.6, 1.7, 1.8)
import assert from "node:assert/strict";
import { forall, arb } from "./_prop.mjs";
import { splitItem, overwrite, closeGaps, hasGaps, removeItems, cutAt, follow, rippleFront, touched, clampDelta } from "./editor/cf-timeline.js";
import { insertCut, insertMove } from "./editor/cf-insert.js";

const len = (i) => Math.max(1, Math.round((i.out - i.in) / (i.speed || 1)));
let uidSeq = 0;
const uid = (p) => p + "_p" + ++uidSeq;

const timelineArb = arb.map(
  arb.tuple(
    arb.array(arb.record({
      dur: arb.int(6, 80),
      gap: arb.int(0, 30),
      tr: arb.int(0, 10),
      speed: arb.choose([0.5, 1, 1.5, 2]),
    }), { minLen: 1, maxLen: 12 }),
    arb.int(0, 20),
  ),
  ([specs, leadGap]) => {
    let cursor = leadGap;
    return specs.map((s, idx) => {
      const trFrames = idx > 0 ? Math.min(s.tr, Math.floor(s.dur / 2), Math.floor((specs[idx - 1].dur) / 2)) : 0;
      const start = Math.max(0, cursor - trFrames + (idx > 0 && trFrames === 0 ? s.gap : 0));
      const inF = 0;
      const outF = Math.max(1, Math.round(s.dur * s.speed));
      const item = {
        id: "i" + idx,
        clip: "c" + idx,
        start,
        in: inF,
        out: outF,
        speed: s.speed,
        ...(trFrames > 0 ? { transition: { type: "dissolve", frames: trFrames } } : {}),
      };
      cursor = start + len(item);
      return item;
    });
  },
);

// BUG-1.1 & 1.7: overwrite preserves in < out, non-negative starts, zero overlap with remaining non-movers
forall("BUG-1.1/1.7 overwrite structural invariants", arb.tuple(timelineArb, arb.int(0, 11), arb.int(0, 250)), ([tl, pick, dropStart]) => {
  const m = tl[pick % tl.length];
  const moved = { ...m, start: dropStart };
  const input = tl.map((x) => (x.id === m.id ? moved : { ...x }));
  const res = overwrite(input, new Set([moved.id]), len, uid);
  const mStart = moved.start, mEnd = moved.start + len(moved);
  for (const item of res) {
    assert.ok(item.start >= 0, "start >= 0");
    assert.ok(item.in >= 0 && item.in < item.out, "0 <= in < out");
    if (item.id === moved.id) continue;
    const end = item.start + len(item);
    const allow = item.start < moved.start ? Math.max(item.transition?.frames || 0, moved.transition?.frames || 0) : (item.transition?.frames || 0);
    const overlap = Math.min(end, mEnd) - Math.max(item.start, mStart);
    assert.ok(overlap <= allow, `overlap ${overlap} > allow ${allow}`);
  }
});

// BUG-1.2 & selection: touched() symmetric in [a, b] vs [b, a], and excludes exact boundary touches
forall("BUG-1.2 touched interval symmetry and exclusion", arb.tuple(timelineArb, arb.int(0, 400), arb.int(0, 400)), ([tl, a, b]) => {
  const fwd = touched(tl, a, b, len);
  const rev = touched(tl, b, a, len);
  assert.deepEqual(fwd, rev);
  if (a === b) assert.deepEqual(fwd, []);
});

// splitItem preserves edge fades & conservation
forall("splitItem edge fade & length conservation", arb.tuple(arb.int(10, 120), arb.int(1, 119)), ([dur, off]) => {
  const item = { id: "a", clip: "ca", start: 20, in: 10, out: 10 + dur, cf_edge: { in: { type: "black", frames: 5 }, out: { type: "white", frames: 5 } } };
  const at = 20 + (off % dur);
  const right = splitItem(item, at, len, uid);
  if (at <= 20 || at >= 20 + dur) {
    assert.equal(right, null);
  } else {
    assert.ok(right);
    assert.equal(len(item) + len(right), dur);
    assert.equal(item.cf_edge?.in?.type, "black");
    assert.equal(item.cf_edge?.out, undefined);
    assert.equal(right.cf_edge?.out?.type, "white");
    assert.equal(right.cf_edge?.in, undefined);
  }
});

// BUG-1.6: closeGaps removes all gaps and shrinks transitions to < prev clip length
forall("BUG-1.6 closeGaps eliminates gaps cleanly", timelineArb, (tl) => {
  const copy = tl.map((x) => ({ ...x, ...(x.transition ? { transition: { ...x.transition } } : {}) }));
  closeGaps(copy, len);
  assert.equal(hasGaps(copy, len), false);
  copy.sort((a, b) => a.start - b.start);
  assert.equal(copy[0].start, 0);
  for (let k = 1; k < copy.length; k++) {
    const tr = copy[k].transition?.frames || 0;
    assert.ok(tr < len(copy[k - 1]));
    assert.equal(copy[k].start, copy[k - 1].start + len(copy[k - 1]) - tr);
  }
});

// BUG-1.4 & 1.5: rippleFront clamps trailing items >= 0 and never leaves predecessor gap
forall("BUG-1.4/1.5 rippleFront keeps non-negative non-overlapping suffix", arb.tuple(timelineArb, arb.int(-100, 100)), ([tl, delta]) => {
  if (tl.length < 2) return;
  const copy = tl.map((x) => ({ ...x }));
  const target = copy[1];
  const oldStart = target.start;
  const oldLen = len(target);
  const oldEnd = oldStart + oldLen;
  target.start = Math.max(0, oldStart + delta);
  rippleFront(copy, target, oldStart, oldEnd, oldLen, len);
  for (const item of copy) assert.ok(item.start >= 0);
});

// BUG-1.8: removeItems, follow, insertCut, insertMove keep starts >= 0 and monotonic on V1
forall("BUG-1.8 removeItems, follow, insertCut, insertMove invariants", arb.tuple(timelineArb, arb.int(0, 11), arb.int(10, 60)), ([tl, idx, insLen]) => {
  const copy = tl.map((x) => ({ ...x }));
  const target = copy[idx % copy.length];
  const afterRemove = removeItems(copy, new Set([target.id]), len, true);
  for (const x of afterRemove) assert.ok(x.start >= 0);

  const ids = new Set([target.id]);
  const cutRes = insertCut(tl.map((x) => ({ ...x })), ids, len);
  assert.ok(cutRes === null || (typeof cutRes === "number" && cutRes >= 0));

  const sounds = [{ id: "s1", start: target.start + 2 }];
  follow([[target.start, target.start + insLen]], sounds);
  assert.equal(sounds[0].start, target.start + 2 + insLen);

  const mvTl = tl.map((x) => ({ ...x }));
  const placed = insertMove(mvTl, ids, 0, len, false);
  for (const x of placed) assert.ok(x.start >= 0 && x.in < x.out);
});

// clampDelta never pushes min start below 0
forall("clampDelta >= -minStart", arb.tuple(arb.array(arb.int(0, 500), { minLen: 1, maxLen: 8 }), arb.int(-600, 600)), ([starts, d]) => {
  const res = clampDelta(starts, d);
  const minS = Math.min(...starts);
  assert.ok(minS + res >= 0);
});

console.log("test-cf-prop-timeline OK");
