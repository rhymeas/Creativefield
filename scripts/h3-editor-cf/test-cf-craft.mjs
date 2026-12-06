// The Film Studio writer's cinematography rules stay the app's own. Run with node: node scripts/h3-editor-cf/test-cf-craft.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as craft from "./editor/cf-craft.js";

const app = readFileSync(new URL("../../server/cinematography.ts", import.meta.url), "utf8");
for (const name of ["DIRECTOR_PASS", "DP_PASS", "NEVER_BY_REFLEX", "EMOTION_TO_CAMERA", "SCALE_CUES", "CAMERA_KEYS", "FILM_STILL_RULES", "SHOT_CONSTRUCTION", "QUALITY_GATE", "SHOT_SHEET_FORMAT", "NATURAL_EPIC", "STORY_LAYER", "GENERATION_PITFALLS", "H3_VIDEO_LANGUAGE", "H3_VIDEO_SECTIONS"]) {
  const block = app.match(new RegExp("export const " + name + " = \\[([\\s\\S]*?)\\]\\.join\\(\" \"\\);"))[1];
  const words = [...block.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]).join(" ");
  assert.equal(craft[name], words, name + " differs from server/cinematography.ts");
}
assert.ok(craft.WRITING.includes(craft.VIDEO_RULES) && craft.WRITING.includes(craft.H3_VIDEO_LANGUAGE));
// the writer always gets the H3 template (user 2026-12-05), split over the shot's fields, before the sentence rules
assert.ok(craft.WRITING.indexOf(craft.H3_VIDEO_SECTIONS) >= 0 && craft.WRITING.indexOf(craft.H3_FIELDS) > craft.WRITING.indexOf(craft.H3_VIDEO_SECTIONS) && craft.WRITING.indexOf(craft.H3_VIDEO_LANGUAGE) > craft.WRITING.indexOf(craft.H3_FIELDS));
assert.ok(craft.H3_FIELDS.includes("0–3s — THE DOOR GIVES WAY") && craft.H3_FIELDS.includes("leave out the FORMAT, REFERENCES, CONTINUITY and NEVER blocks"));
assert.ok(craft.WRITING.includes(craft.PERSPECTIVES) && craft.PERSPECTIVES.includes("from where it starts to where it ends"));
// the layer in the app's order (server/cinematography.ts CINEMATOGRAPHY_LAYER)
assert.ok(app.includes("export const CINEMATOGRAPHY_LAYER = `${DIRECTOR_PASS} ${DP_PASS} ${NEVER_BY_REFLEX} ${CAMERA_KEYS} ${EMOTION_TO_CAMERA} ${SCALE_CUES} ${FILM_STILL_RULES} ${SHOT_CONSTRUCTION} ${QUALITY_GATE} ${NATURAL_EPIC}`;"));
assert.ok(craft.WRITING.includes(craft.VIDEO_LIMITS) && craft.VIDEO_LIMITS.includes("handle their own clothing") && craft.VIDEO_LIMITS.includes("high-detail close-ups"));
assert.ok(craft.WRITING.includes(craft.BEATS) && craft.BEATS.includes("about two seconds") && craft.BEATS.includes("resolved on screen"));
assert.ok(craft.WRITING.startsWith(craft.STORY_LAYER) && craft.WRITING.includes(craft.GENERATION_PITFALLS));
console.log("ok cf-craft");
