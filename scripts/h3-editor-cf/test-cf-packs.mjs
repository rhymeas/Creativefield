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
// Deleting a pack is asked first: the sentence says what is lost and kept, Cancel stands where Delete stood, and the
// second click of a double click never deletes.
const element = (tag) => ({ tag, children: [], listeners: {}, className: "", textContent: "",
  append(...nodes) { this.children.push(...nodes); }, setAttribute() {},
  classList: { add() {} },
  addEventListener(type, run) { this.listeners[type] = run; } });
globalThis.document = { createElement: element, getElementById: () => null };
const all = (node) => [node, ...(node.children || []).flatMap(all)];
const pack = { id: "p1", name: "Pier", version: 1, members: [] };
let draw = null;
Object.assign(toolbox, { api: async () => ({ packs: [pack] }), openPanelDialog: (_, d) => { draw = d; }, clipOf: () => null });
packsModule.open();
await new Promise((done) => setTimeout(done, 10));
const tools = () => draw().flatMap(all).find((node) => node.className === "cf-pack-tools").children;
const named = (label) => draw().flatMap(all).find((node) => node.tag === "button" && node.textContent === label);
const place = tools().findIndex((b) => b.textContent === "Delete");
posted.length = 0;
tools()[place].listeners.click({ detail: 1 });
assert.equal(tools()[place].textContent, "Cancel");
assert.ok(draw().flatMap(all).some((node) => node.tag === "p" && /Only the pack is lost.*references stay/.test(node.textContent)));
named("Delete for good").listeners.click({ detail: 2 });
assert.equal(posted.length, 0);
named("Delete for good").listeners.click({ detail: 1 });
await new Promise((done) => setTimeout(done, 10));
assert.deepEqual(posted, [["/ref-packs/remove", { id: "p1" }]]);
console.log("ok cf-packs");
