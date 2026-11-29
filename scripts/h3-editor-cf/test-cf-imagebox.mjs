// The image boxes' references (First frame, Generate reference). Run with node: node scripts/h3-editor-cf/test-cf-imagebox.mjs
import assert from "node:assert/strict";
import { chosenRefs, LIMIT } from "./editor/cf-imagebox.js";
import { referenceRole } from "./editor/cf-sheet.js";

const cast = [
  { id: "a", name: "Ingrid", kind: "person", file: "a.png", subfolder: "p" },
  { id: "b", name: "Wheelhouse", kind: "location", file: "b.png", subfolder: "p" },
  { id: "c", name: "Voice", kind: "person" },                                  // no picture: never sent
];
const pasted = [{ name: "Picture 1", kind: "pasted", url: "blob:1" }];
const packs = [{ id: "k", name: "Deck", members: [{ name: "Car deck", kind: "location", file: "d.png", subfolder: "q" },
  { name: "Ingrid", kind: "person", file: "a.png", subfolder: "p" }] }];

// pasted first, then the chosen project references, then the chosen packs' members, each picture once
let refs = chosenRefs({ pasted, cast, on: new Set(["a", "c"]), packs, packsOn: new Set(["k"]) });
assert.deepEqual(refs.map((r) => r.name), ["Picture 1", "Ingrid", "Car deck"]);
// nothing chosen: nothing goes
assert.deepEqual(chosenRefs({ cast, on: new Set(), packs, packsOn: new Set() }), []);
// at most LIMIT
const many = Array.from({ length: 6 }, (_, i) => ({ name: "Picture " + i, kind: "pasted", url: "blob:" + i }));
assert.equal(chosenRefs({ pasted: many, cast, on: new Set(["a"]) }).length, LIMIT);
// a pasted picture is described as the user's, not as an identity
assert.ok(referenceRole({ name: "Picture 1", kind: "pasted" }, 1).includes("a picture the user gave"));
console.log("ok cf-imagebox");
