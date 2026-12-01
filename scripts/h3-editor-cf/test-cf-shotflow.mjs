// Checks for the timeline edge scroll and the gap button. Run with node: node scripts/h3-editor-cf/test-cf-shotflow.mjs
import assert from "node:assert/strict";
import { edgeSpeed, gapLabel, insertPoint } from "./editor/cf-shotflow.js";
import { adopt, pack } from "./editor/cf-clipboard.js";

assert.equal(edgeSpeed(500, 0, 1000), 0);                 // away from the edges: no scroll
assert.ok(edgeSpeed(10, 0, 1000) < 0);                    // near the left edge: scrolls left
assert.ok(edgeSpeed(990, 0, 1000) > 0);                   // near the right edge: scrolls right
assert.ok(edgeSpeed(-40, 0, 1000) <= edgeSpeed(10, 0, 1000));   // past the edge: at least as fast
assert.ok(Math.abs(edgeSpeed(2, 0, 1000)) > Math.abs(edgeSpeed(40, 0, 1000)));   // faster the closer it is
assert.equal(gapLabel(true), "Generate a bridge");
assert.equal(gapLabel(false), "Add a shot");
// a copy goes between clips: a point inside a clip moves to its nearer edge
const items = [{ start: 0, len: 100 }, { start: 100, len: 50 }], end = (i) => i.start + i.len;
assert.equal(insertPoint(30, items, end), 0);
assert.equal(insertPoint(70, items, end), 100);
assert.equal(insertPoint(140, items, end), 150);
assert.equal(insertPoint(400, items, end), 400);   // after the cut: where it was put
// a clip copied in another project: new ids, its cast mapped onto this project's or brought along
{
  const from = { cast: [{ id: "p1", name: "Ingrid", catalog: { id: "k1" } }, { id: "p2", name: "Ferry" }, { id: "p3", name: "Gull" }, { id: "p9", name: "Unused" }] };
  const clip = { id: "c1", name: "SH020", cast: ["p1", "p2", "p3"], bin: "b1", link: { mode: "bridge" }, takes: [{ id: "t1", file: "a.mp4", subfolder: "h3take_projects/A/clips" }] };
  const item = { id: "i1", clip: "c1", start: 40, in: 0, out: 120, transition: { kind: "dissolve" }, cf_group: "g1" };
  const data = pack(item, clip, from, "A");
  assert.deepEqual(data.cast.map((c) => c.id), ["p1", "p2", "p3"]);           // only the members the clip uses
  const here = { cast: [{ id: "q1", name: "Ingrid B", catalog: { id: "k1" } }, { id: "q2", name: "ferry " }, { id: "p3", name: "Kip" }] };
  let n = 0;
  const got = adopt(data, here, (prefix) => prefix + "new" + ++n);
  assert.deepEqual(got.clip.cast, ["q1", "q2", got.cast[0].id]);              // catalog, then name, then brought along
  assert.equal(got.cast.length, 1);
  assert.notEqual(got.cast[0].id, "p3");                                       // its id was taken here
  assert.equal(got.cast[0].name, "Gull");
  assert.notEqual(got.clip.id, "c1");
  assert.equal(got.item.clip, got.clip.id);
  assert.notEqual(got.item.id, "i1");
  assert.equal(got.clip.bin, undefined);
  assert.equal(got.clip.link, undefined);
  assert.equal(got.item.transition, undefined);
  assert.equal(got.item.cf_group, undefined);
  assert.deepEqual(got.clip.takes, clip.takes);                                // the takes play from where they are
  assert.equal(data.clip.id, "c1");                                            // the pack is left as it was
}
console.log("ok cf-shotflow");
