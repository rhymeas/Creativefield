// Checks for Premiere-style timeline editing. Run with node: node scripts/h3-editor-cf/test-cf-timeline.mjs
import assert from "node:assert/strict";
import { insertCut, insertMove } from "./editor/cf-insert.js";
import { offered } from "./editor/cf-cutplus.js";
import { pack } from "./editor/cf-chips.js";
import { view as frameView, viewBox, dragged, kept, shapeOf, frameOf } from "./editor/cf-reframe.js";
import { overwrite, closeGaps, hasGaps, removeItems, cutAt, touched, clampDelta, splitItem, rippleFront } from "./editor/cf-timeline.js";

const len = (i) => Math.max(1, Math.round((i.out - i.in) / (i.speed || 1)));
let n = 0;
const uid = (p) => p + "new" + ++n;
const it = (id, start, from, to, more = {}) => ({ id, clip: "c" + id, start, in: from, out: to, ...more });
const view = (tl) => [...tl].sort((a, b) => a.start - b.start).map((i) => [i.id, i.start, i.in, i.out]);

// Overwrite: a clip dropped over the middle of another splits it; the covered part is trimmed, not lost.
{
  const a = it("a", 0, 0, 100), b = it("b", 40, 0, 20);
  const tl = overwrite([a, b], new Set(["b"]), len, uid);
  assert.deepEqual(view(tl), [["a", 0, 0, 40], ["b", 40, 0, 20], ["inew1", 60, 60, 100]]);
  assert.equal(tl.find((i) => i.id === "inew1").clip, "ca");
}
// Over the head: the clip underneath starts later and shows later frames; over the tail: it ends sooner.
{
  const a = it("a", 0, 0, 50), b = it("b", 50, 10, 60), m = it("m", 40, 0, 20);
  const tl = overwrite([a, b, m], new Set(["m"]), len, uid);
  assert.deepEqual(view(tl), [["a", 0, 0, 40], ["m", 40, 0, 20], ["b", 60, 20, 60]]);
}
// Fully covered clips leave the timeline; at half speed the trimmed source frames are doubled.
{
  const a = it("a", 10, 0, 10), s = it("s", 20, 0, 40, { speed: 0.5 }), m = it("m", 0, 0, 30);
  const tl = overwrite([a, s, m], new Set(["m"]), len, uid);
  assert.deepEqual(view(tl), [["m", 0, 0, 30], ["s", 30, 5, 40]]);
}
// A group covers what it lands on; its own members are not trimmed by each other.
{
  const a = it("a", 0, 0, 100), g1 = it("g1", 10, 0, 10), g2 = it("g2", 15, 0, 10);
  const tl = overwrite([a, g1, g2], new Set(["g1", "g2"]), len, uid);
  assert.ok(tl.find((i) => i.id === "g1") && tl.find((i) => i.id === "g2"));
  assert.deepEqual(view(tl.filter((i) => i.clip === "ca")), [["a", 0, 0, 10], ["inew2", 25, 25, 100]]);
}
// A transition is a wanted overlap: the clip before it is not trimmed by it.
{
  const a = it("a", 0, 0, 50), b = it("b", 38, 0, 50, { transition: { type: "dissolve", frames: 12 } });
  assert.deepEqual(view(overwrite([a, b], new Set(["b"]), len, uid)), [["a", 0, 0, 50], ["b", 38, 0, 50]]);
}
// A split keeps the edge fades on their own side.
{
  const a = it("a", 0, 0, 100, { cf_edge: { in: { type: "black", frames: 12 }, out: { type: "white", frames: 12 } } });
  const piece = splitItem(a, 30, len, uid);
  assert.deepEqual(a.cf_edge, { in: { type: "black", frames: 12 } });
  assert.deepEqual(piece.cf_edge, { out: { type: "white", frames: 12 } });
  assert.equal(splitItem(a, 0, len, uid), null);
}

// Close gaps: every gap, including the one at the start; transitions keep their overlap.
{
  const tl = [it("a", 10, 0, 20), it("b", 50, 0, 20), it("c", 90, 0, 30, { transition: { type: "dissolve", frames: 6 } })];
  assert.ok(hasGaps(tl, len));
  assert.equal(closeGaps(tl, len), 3);
  assert.deepEqual(view(tl), [["a", 0, 0, 20], ["b", 20, 0, 20], ["c", 34, 0, 30]]);
  assert.ok(!hasGaps(tl, len));
  assert.equal(closeGaps(tl, len), 0);
}

// Remove: with ripple the clips after close up by the removed length; the gap that was there stays.
{
  const tl = [it("a", 0, 0, 20), it("b", 20, 0, 10), it("c", 30, 0, 10), it("d", 50, 0, 10)];
  assert.deepEqual(view(removeItems(tl, new Set(["b", "c"]), len, true)), [["a", 0, 0, 20], ["d", 30, 0, 10]]);
  const plain = [it("a", 0, 0, 20), it("b", 20, 0, 10), it("c", 30, 0, 10)];
  assert.deepEqual(view(removeItems(plain, new Set(["b"]), len, false)), [["a", 0, 0, 20], ["c", 30, 0, 10]]);
}

// Cut at the playhead: only the targets, or every clip under it; never on a cut.
{
  const tl = [it("a", 0, 0, 40), it("b", 40, 0, 40)];
  assert.equal(cutAt(tl, 40, null, len, uid).length, 0);
  const made = cutAt(tl, 50, null, len, uid);
  assert.equal(made.length, 1);
  assert.deepEqual(view(tl), [["a", 0, 0, 40], ["b", 40, 0, 10], [made[0].id, 50, 10, 40]]);
  assert.equal(cutAt(tl, 20, new Set(["b"]), len, uid).length, 0);
}

// Marquee and group moves.
{
  const tl = [it("a", 0, 0, 20), it("b", 30, 0, 20), it("c", 60, 0, 20)];
  assert.deepEqual(touched(tl, 45, 15, len), ["a", "b"]);
  assert.deepEqual(touched(tl, 20, 30, len), []);
  assert.equal(clampDelta([30, 60], -50), -30);
  assert.equal(clampDelta([30, 60], 10), 10);
}

// Ripple after a front trim: shorter closes the gap, longer pushes the rest instead of covering the clip before.
{
  const a = it("a", 0, 0, 30), b = it("b", 40, 10, 50), c = it("c", 80, 0, 20);   // b: 40..80 before the trim
  b.in = 20; b.start = 50;   // front dragged 10 frames right: b 50..80
  rippleFront([a, b, c], b, 40, 80, 40, len);
  assert.deepEqual(view([a, b, c]), [["a", 0, 0, 30], ["b", 40, 20, 50], ["c", 70, 0, 20]]);
  b.in = 0; b.start = 20;    // front dragged back out past where it was: b would start at 20, over a
  rippleFront([a, b, c], b, 40, 70, 30, len);
  assert.deepEqual(view([a, b, c]), [["a", 0, 0, 30], ["b", 40, 0, 50], ["c", 90, 0, 20]]);
}

// Closing gaps moves the other lines along with the Picture clip they sit over (sync lock).
{
  const { follow } = await import("./editor/cf-timeline.js");
  const others = [{ start: 40 }, { start: 75 }, { start: 130 }, { start: 10 }];
  follow([[30, 0], [70, 20], [120, 50]], others);   // clips at 30, 70, 120 closed up to 0, 20, 50
  assert.deepEqual(others.map((o) => o.start), [10, 25, 60, 0]);   // the last one sat before the first clip
  const cut = [{ start: 64, frames: 12 }];                   // centred on the cut at 70: goes with the clip from 70
  follow([[30, 0], [70, 20]], cut, (o) => o.start + o.frames / 2);
  assert.equal(cut[0].start, 14);
}

// Row heights: dragged rows keep theirs, the VFX row is 34, the other lanes share the rest (40 to 180 each).
{
  const { heights } = await import("./editor/cf-v2.js");
  assert.deepEqual(heights(0, 334, {}), [34, 100, 100, 100]);
  assert.deepEqual(heights(0, 334, { a: 160 }), [34, 70, 70, 160]);
  assert.deepEqual(heights(1, 2000, {}), [34, 180, 180, 180, 180]);
  assert.deepEqual(heights(0, 100, {}), [34, 40, 40, 40]);
  assert.deepEqual(heights(0, 334, { vfx: 60 }), [60, 91, 91, 91]);
}

// The export's In and Out: untouched they follow the cut; dragged ones snap to edit points.
{
  const { marks, snapTo } = await import("./editor/cf-inout.js");
  assert.deepEqual(marks(undefined, 300), { in: 0, out: 300, inAuto: true, outAuto: true });
  assert.deepEqual(marks({ in: 24 }, 300), { in: 24, out: 300, inAuto: false, outAuto: true });
  assert.deepEqual(marks({ out: 120 }, 300), { in: 0, out: 120, inAuto: true, outAuto: false });
  assert.equal(snapTo(97.4, [0, 100, 250], 4), 100);
  assert.equal(snapTo(90.4, [0, 100, 250], 4), 90);
}

// Jobs the server no longer has are ghosts.
{
  const { ghosts } = await import("./editor/cf-jobs.js");
  assert.deepEqual(ghosts(["a", "b", "c"], [{ id: "b" }]), ["a", "c"]);
  assert.deepEqual(ghosts(new Map([["a", {}]]).keys(), [{ id: "a" }]), []);
  assert.deepEqual(ghosts(["a"], undefined), ["a"]);
}

// Hover paste takes the first picture file of a paste.
{
  const { pictureOf } = await import("./editor/cf-paste.js");
  assert.equal(pictureOf([{ type: "text/plain", size: 9 }, { type: "image/png", name: "a", size: 9 }]).name, "a");
  assert.equal(pictureOf([{ type: "image/gif", size: 9 }]), null);
  assert.equal(pictureOf(undefined), null);
  // An empty picture file is no picture (2026-11-30: one left a reference blank).
  assert.equal(pictureOf([{ type: "image/jpeg", name: "empty", size: 0 }, { type: "image/jpeg", name: "b", size: 9 }]).name, "b");
}


// A whole clip dragged onto others goes into the nearest cut and pushes them aside (user 2026-11-30)
{
  const L = (i) => i.len;
  const mk = () => [{ id: "A", start: 0, len: 100 }, { id: "B", start: 100, len: 100 }, { id: "C", start: 200, len: 100 }, { id: "D", start: 300, len: 100 }];
  // B dragged to 290 (over D's front): the line sits on C's end, 300
  let tl = mk(); tl[1].start = 290;
  assert.equal(insertCut(tl, new Set(["B"]), L), 300);
  // dragged right, its back edge leads: B at 170 covers most of C, the line goes after C; dragged left, before C
  tl = mk(); tl[1].start = 170;
  assert.equal(insertCut(tl, new Set(["B"]), L, 1), 300);
  assert.equal(insertCut(tl, new Set(["B"]), L, -1), 200);
  // free space: no line, it stays
  tl = mk(); tl[1].start = 500;
  assert.equal(insertCut(tl, new Set(["B"]), L), null);
  // release with ripple: the hole closes, B goes between C and D, D moves on
  tl = insertMove(mk(), new Set(["B"]), 300, L, true);
  assert.deepEqual(tl.map((i) => [i.id, i.start]), [["A", 0], ["C", 100], ["B", 200], ["D", 300]]);
  // without ripple the hole stays and the clips from the cut move right by B's length
  tl = insertMove(mk(), new Set(["B"]), 300, L, false);
  assert.deepEqual(tl.map((i) => [i.id, i.start]), [["A", 0], ["C", 200], ["B", 300], ["D", 400]]);
  // moved left, to the front: everything moves right, the hole closes
  tl = insertMove(mk(), new Set(["C"]), 0, L, true);
  assert.deepEqual(tl.map((i) => [i.id, i.start]), [["C", 0], ["A", 100], ["B", 200], ["D", 300]]);
  // a block of two keeps its own gap; the gap that was between them stays in the line, as ripple Delete leaves it
  const g = [{ id: "A", start: 0, len: 100 }, { id: "B", start: 100, len: 50 }, { id: "C", start: 170, len: 50 }, { id: "D", start: 220, len: 100 }];
  tl = insertMove(g, new Set(["B", "C"]), 320, L, true);
  assert.deepEqual(tl.map((i) => [i.id, i.start]), [["A", 0], ["D", 120], ["B", 220], ["C", 290]]);
  // a transition into the clip after the cut goes: its neighbour changed
  const t2 = [{ id: "A", start: 0, len: 100 }, { id: "B", start: 90, len: 100, transition: { frames: 10 } }, { id: "M", start: 400, len: 50, transition: { frames: 5 } }];
  assert.equal(insertCut([...t2.slice(0, 2), { ...t2[2], start: 80 }], new Set(["M"]), L), 100);   // A's end, not inside the dissolve
  tl = insertMove(t2, new Set(["M"]), 100, L, false);
  assert.deepEqual(tl.map((i) => [i.id, i.start, Boolean(i.transition)]), [["A", 0, false], ["M", 100, false], ["B", 140, false]]);
}
// The + on a cut: between any two clips, not inside a nest, not on a locked picture line (user 2026-11-30)
assert.equal(offered({ id: "a" }, { id: "b" }, {}), true);
assert.equal(offered({ id: "a", cf_nest: { use: "u1" } }, { id: "b", cf_nest: { use: "u1" } }, {}), false);
assert.equal(offered({ id: "a", cf_nest: { use: "u1" } }, { id: "b" }, {}), true);    // a nest's end and the next clip
assert.equal(offered({ id: "a" }, { id: "b" }, { cf_picture_lock: true }), false);
// Chip rows packed longest first into the first row with room (user 2026-11-30: three or more side by side).
{
  // The colour card's five rules at 440 px: 150 + 128 + 104 share the first row (three side by side), 96 + 80 the
  // second; within a row the chips keep their own order.
  assert.deepEqual(pack([96, 104, 150, 80, 128], 440, 4), [3, 0, 1, 4, 2]);
  assert.deepEqual(pack([300, 300], 400, 4), [0, 1]);     // too wide to share: each its own row, in order
  assert.deepEqual(pack([50, 50, 50], 400, 4), [0, 1, 2]); // all fit: the order stays
}
// A placed clip's frame (user 2026-11-30): the visible part, the viewer's box, dragging, and what is kept.
{
  assert.deepEqual(frameView(undefined), { w: 1, h: 1, left: 0, top: 0 });
  assert.deepEqual(frameView({ zoom: 2, x: 1, y: -1 }), { w: 0.5, h: 0.5, left: 0.5, top: 0 });   // the top right quarter
  assert.equal(viewBox(null), "none");
  assert.equal(viewBox({ zoom: 2, x: 1, y: -1 }), "inset(0.000% 0.000% 50.000% 50.000%)");
  assert.equal(viewBox({ zoom: 2 }), "inset(25.000% 25.000% 25.000% 25.000%)");
  // dragging the picture right shows more of its left: x falls; a whole picture does not move
  assert.ok(dragged({ zoom: 2, x: 0, y: 0 }, 0.1, 0).x < 0);
  assert.deepEqual(dragged({ zoom: 2, x: -1, y: 0 }, 0.5, 0), { zoom: 2, x: -1, y: 0 });   // held at the edge
  assert.equal(kept({ zoom: 1 }), null);
  assert.deepEqual(kept({ zoom: 1, x: 0.4 }), { zoom: 1, x: 0.4, y: 0 });                    // a portrait window moves at 100 %
  // Another shape (user 2026-11-30): portrait 9:16 in a 16:9 take is a full-height strip, placed by x
  const tall = 9 / 16;
  assert.equal(shapeOf({ cf_shape: "portrait" }), tall);
  assert.equal(shapeOf({ cf_shape: "square" }), 1);
  assert.equal(shapeOf({}), null);
  const strip = frameView({ x: 1 }, tall, 16 / 9);
  assert.ok(Math.abs(strip.w - 0.31640625) < 1e-9 && strip.h === 1 && Math.abs(strip.left - (1 - strip.w)) < 1e-9);   // the right edge
  assert.equal(viewBox(null, tall, 16 / 9), "inset(0.000% 34.180% 0.000% 34.180%)");             // centred strip
  assert.ok(dragged({ zoom: 1, x: 0, y: 0 }, 0.5, 0, tall, 16 / 9).x < 0);                      // moves sideways at 100 %
  assert.equal(dragged({ zoom: 1, x: 0, y: 0 }, 0, 0.5, tall, 16 / 9).y, 0);                     // no room up or down
  const placed = { cf_frame: { zoom: 2 }, cf_frames: { portrait: { zoom: 1, x: 0.5 } } };      // each shape its own frame
  assert.deepEqual(frameOf(placed, {}), { zoom: 2 });
  assert.deepEqual(frameOf(placed, { cf_shape: "portrait" }), { zoom: 1, x: 0.5 });
  assert.equal(frameOf(placed, { cf_shape: "square" }), null);
  assert.deepEqual(kept({ zoom: 1.234, x: 0.12345, y: -2 }), { zoom: 1.23, x: 0.123, y: -1 });
}
// Retake I to O (cf-retake.js): the range's part on a clip, or nothing when it covers under two frames of it.
{
  const { span } = await import("./editor/cf-retake.js");
  const item = { start: 100 };
  assert.deepEqual(span({ a: 80, b: 150 }, item, 200), { a: 100, b: 150 });
  assert.deepEqual(span({ a: 120, b: 260 }, item, 200), { a: 120, b: 200 });
  assert.equal(span({ a: 199, b: 260 }, item, 200), null);
  assert.equal(span(null, item, 200), null);
}
console.log("cf-timeline: all checks passed");
