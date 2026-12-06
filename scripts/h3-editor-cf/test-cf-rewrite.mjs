// Rewrite in the right panel: the written shot replaces the clip's text, and Undo brings back exactly what was there.
// Run with node: node scripts/h3-editor-cf/test-cf-rewrite.mjs
import assert from "node:assert/strict";
import { replaceText, restoreText, shotPictures } from "./editor/cf-rewrite.js";

const FIELDS = ["action", "camera", "speaker", "dialogue", "sound", "music"];
const t = {
  writer: { FIELDS },
  state: { project: { cast: [{ id: "p1", name: "Maya" }, { id: "p2", name: "Jonas" }] } },
  refs: { cleanShot: (shot) => { shot.action = shot.action.trim(); } },
  castIn: (text) => (text.includes("@Jonas") ? ["p2"] : []),
};
const clip = { id: "c1", name: "v11 D1", action: "The drone rises over the beach.", camera: "Drone rise", cast: ["p1"], seconds: 6 };
const original = structuredClone(clip);
const made = { action: "  At dusk the drone rises over the beach as @Jonas waves.  ", camera: "Slow drone rise", speaker: "", dialogue: "", sound: "surf", music: "" };

const before = replaceText(clip, made, "make it dusk", t);
assert.equal(clip.action, "At dusk the drone rises over the beach as @Jonas waves.");
assert.equal(clip.camera, "Slow drone rise");
assert.equal(clip.sound, "surf");
assert.deepEqual(clip.cast, ["p1", "p2"], "a person the new text names joins the shot");
assert.equal(clip.seconds, 6, "the length is not the writer's to change");

restoreText(clip, before);
assert.deepEqual(clip, original, "Undo restores text and cast exactly, without fields that were not there");
// The writer sees a cast picture only when the shot or the instruction names that person.
const rows = [{ label: "@Maya, a cast member: how they look" }, { label: "@Jonas, a cast member: how they look" }, { label: "A picture the user added" }];
assert.deepEqual(shotPictures(rows, "The drone rises over three women on towels. make it golden hour").map((r) => r.label), ["A picture the user added"]);
assert.deepEqual(shotPictures(rows, "@Maya waves. @Mayan ruins behind").map((r) => r.label), ["@Maya, a cast member: how they look", "A picture the user added"]);
console.log("ok cf-rewrite");
