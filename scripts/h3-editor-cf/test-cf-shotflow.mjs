// Checks for the timeline edge scroll and the gap button. Run with node: node scripts/h3-editor-cf/test-cf-shotflow.mjs
import assert from "node:assert/strict";
import { edgeSpeed, gapLabel, insertPoint } from "./editor/cf-shotflow.js";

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
console.log("ok cf-shotflow");
