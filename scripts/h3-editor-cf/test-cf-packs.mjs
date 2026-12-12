// Checks the automatic RefPack save. Run with node: node scripts/h3-editor-cf/test-cf-packs.mjs
import assert from "node:assert/strict";
import { autoPack, AUTO_SAVED } from "./editor/cf-packs.js";
import * as packsModule from "./editor/cf-packs.js";

// A drop of references is saved on its own with one plain line, never the pack's internal name (2026-12-11: the
// promo take showed "4 references kept in the catalog." and "References packed as the RefPack Project cd5df0.").
const toasts = [], posted = [];
const toolbox = {
  state: { folder: "cf-cd5df0e2-57e0-403d-a8d1-5fc301ee1c6f", project: { name: "", cast: [{ id: "p1", name: "Person 1", file: "a.png" }] } },
  api: async () => ({ packs: [] }),
  catalogOps: async (ops, done) => { toasts.push(done(ops)); return ops.map((_, i) => ({ catalog: "c" + i })); },
  postJson: async (path, body) => { posted.push([path, body]); return { packs: [] }; },
  toast: (words) => toasts.push(words),
};
// bind() also starts the change watcher, which this check does not want.
globalThis.setInterval = () => 0;
packsModule.bind(() => toolbox);
autoPack();
await new Promise((done) => setTimeout(done, 2700));
assert.deepEqual(toasts, [AUTO_SAVED]);
assert.equal(posted.length, 1);
assert.equal(posted[0][0], "/ref-packs/save");
assert.equal(posted[0][1].name, "Project cd5df0");   // the pack still gets its name; it is just not announced
assert.ok(!toasts.some((t) => /RefPack|cd5df0/.test(t)));
console.log("ok cf-packs");
