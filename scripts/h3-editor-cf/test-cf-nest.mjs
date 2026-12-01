// Checks for nested clips. Run with node: node scripts/h3-editor-cf/test-cf-nest.mjs
import assert from "node:assert/strict";
import { makeNest, units, commit, unitLength, enter, leave, outgoing, incoming, unnest, openNest } from "./editor/cf-nest.js";
import { overwrite, cutAt, closeGaps, removeItems } from "./editor/cf-timeline.js";

const len = (i) => Math.max(1, Math.round((i.out - i.in) / (i.speed || 1)));
const ulen = unitLength(len);
let n = 0;
const uid = (p) => p + ++n;
const it = (id, start, from, to, more = {}) => ({ id, clip: "c" + id, start, in: from, out: to, ...more });
const view = (tl) => [...tl].sort((a, b) => a.start - b.start).map((i) => [i.cf_nest ? i.cf_nest.src : i.id, i.start, i.in, i.out]);
const fresh = () => ({ timeline: [it("a", 0, 0, 30), it("b", 30, 10, 50), it("c", 70, 0, 20), it("d", 90, 0, 40)] });

// Nest b and c (with the gap between them): one use on the main track, its pieces in place, the nest from frame 0.
{
  const p = fresh();
  const nest = makeNest(p, new Set(["b", "c"]), len, uid);
  assert.equal(nest.name, "Nest 1");
  assert.deepEqual(nest.items.map((i) => [i.id, i.start]), [["b", 0], ["c", 40]]);
  assert.deepEqual(p.cf_nest_uses.map((u) => [u.start, u.in, u.out]), [[30, 0, 60]]);
  assert.deepEqual(view(p.timeline), [["a", 0, 0, 30], ["b", 30, 10, 50], ["c", 70, 0, 20], ["d", 90, 0, 40]]);
  // Units: a, the nest as one, d.
  assert.deepEqual(units(p).map((u) => [u.cf_use ? "nest" : u.id, u.start, ulen(u)]), [["a", 0, 30], ["d", 90, 40], ["nest", 30, 60]]);
  // Moving its pieces together moves the use.
  for (const i of p.timeline) if (i.cf_nest) i.start += 100;
  commit(p, units(p), len);
  assert.equal(p.cf_nest_uses[0].start, 130);
  // Close gaps treats it as one clip.
  const list = units(p);
  closeGaps(list, ulen);
  commit(p, list, len);
  assert.deepEqual(view(p.timeline), [["a", 0, 0, 30], ["d", 30, 0, 40], ["b", 70, 10, 50], ["c", 110, 0, 20]]);
}
// Not nestable: a clip lies between, or the selection holds a nest.
{
  const p = fresh();
  assert.match(makeNest(p, new Set(["a", "c"]), len, uid), /another clip/);
  makeNest(p, new Set(["b"]), len, uid);
  assert.match(makeNest(p, new Set([p.timeline.find((i) => i.cf_nest).id]), len, uid), /another nest/);
}
// C on a nest splits it into two uses of the same nest; trimming one and dragging back restores what was hidden.
{
  const p = fresh();
  makeNest(p, new Set(["b", "c"]), len, uid);
  const list = units(p);
  assert.equal(cutAt(list, 50, null, ulen, uid).length, 1);
  commit(p, list, len);
  assert.deepEqual(p.cf_nest_uses.map((u) => [u.start, u.in, u.out]), [[30, 0, 20], [50, 20, 60]]);
  assert.deepEqual(view(p.timeline.filter((i) => i.cf_nest)), [["b", 30, 10, 30], ["b", 50, 30, 50], ["c", 70, 0, 20]]);
  const back = units(p);
  back.find((u) => u.cf_use && u.start === 30).out = 60;   // the first half's edge dragged back out
  commit(p, back.filter((u) => !(u.cf_use && u.start === 50)), len);
  assert.deepEqual(view(p.timeline.filter((i) => i.cf_nest)), [["b", 30, 10, 50], ["c", 70, 0, 20]]);
}
// A clip dropped over a nest trims the nest's window, not its inner clips; deleting a nest removes its use.
{
  const p = fresh();
  makeNest(p, new Set(["b", "c"]), len, uid);
  const m = it("m", 20, 0, 20);
  p.timeline.push(m);
  commit(p, overwrite(units(p), new Set(["m"]), ulen, uid), len);
  assert.deepEqual(p.cf_nest_uses.map((u) => [u.start, u.in, u.out]), [[40, 10, 60]]);
  assert.deepEqual(view(p.timeline), [["a", 0, 0, 20], ["m", 20, 0, 20], ["b", 40, 20, 50], ["c", 70, 0, 20], ["d", 90, 0, 40]]);
  commit(p, removeItems(units(p), new Set([p.cf_nest_uses[0].id]), ulen, true), len);
  assert.equal(p.cf_nest_uses.length, 0);
  assert.equal(p.cf_nests.length, 1);   // the nest stays, like a sequence in the bin
}
// A tab: the nest's own items become the timeline; an edit there shows in every use; saves send the stored form.
{
  const p = fresh();
  const nest = makeNest(p, new Set(["b", "c"]), len, uid);
  enter(p, nest.id, len);
  assert.equal(openNest(p), nest.id);
  assert.deepEqual(view(p.timeline), [["b", 0, 10, 50], ["c", 40, 0, 20]]);
  p.timeline = p.timeline.filter((i) => i.id !== "c");   // remove c inside the nest
  const stored = outgoing(p, len);
  assert.equal(stored.cf_view, undefined);
  assert.deepEqual(view(stored.timeline), [["a", 0, 0, 30], ["b", 30, 10, 50], ["d", 90, 0, 40]]);
  assert.equal(openNest(p), nest.id);   // this editor stays in the tab
  const back = incoming(JSON.parse(JSON.stringify(stored)), p, len);
  assert.equal(openNest(back), nest.id);
  leave(p, len);
  assert.equal(openNest(p), null);
  assert.deepEqual(view(p.timeline), view(stored.timeline));
}
// Unnest: the pieces become plain clips; a copied piece is a plain clip too.
{
  const p = fresh();
  makeNest(p, new Set(["b", "c"]), len, uid);
  const piece = p.timeline.find((i) => i.cf_nest);
  p.timeline.push({ ...JSON.parse(JSON.stringify(piece)), id: "copy", start: 200 });
  commit(p, units(p), len);
  assert.equal(p.timeline.find((i) => i.id === "copy").cf_nest, undefined);
  unnest(p, p.cf_nest_uses[0].id, len);
  assert.equal(p.cf_nest_uses.length, 0);
  assert.ok(p.timeline.every((i) => !i.cf_nest));
  assert.deepEqual(view(p.timeline).map((r) => r[1]), [0, 30, 70, 90, 200]);
}
// A group on a nest lives on its use and reaches every piece, also after the pieces are rebuilt.
{
  const p = fresh();
  makeNest(p, new Set(["b", "c"]), len, uid);
  const list = units(p);
  for (const u of list) if (u.cf_use || u.id === "d") u.cf_group = "g1";
  commit(p, list, len);
  assert.equal(p.cf_nest_uses[0].cf_group, "g1");
  commit(p, units(p), len);
  assert.deepEqual(p.timeline.filter((i) => i.cf_group === "g1").map((i) => i.cf_nest ? i.cf_nest.src : i.id).sort(), ["b", "c", "d"]);
  for (const u of (list.length = 0, units(p))) list.push(u);
  for (const u of list) delete u.cf_group;
  commit(p, list, len);
  assert.ok(p.timeline.every((i) => !i.cf_group) && !p.cf_nest_uses[0].cf_group);
}
// A project without nests is untouched: units are the timeline itself.
{
  const p = fresh();
  assert.equal(units(p), p.timeline);
}

console.log("cf-nest: all checks passed");
