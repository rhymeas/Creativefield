// The Film Studio's frame pictures use the app's shot sheet word for word. Run with node: node scripts/h3-editor-cf/test-cf-sheet.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SHOT_SHEET_LOOK, referenceRole, clipSheet, sheetRequest, finishSheet, writeSheet, SHEET_DIRECTIONS, pictureWords, onePersonOnce } from "./editor/cf-sheet.js";

const app = readFileSync(new URL("../../server/cinematography.ts", import.meta.url), "utf8");
assert.ok(app.includes('export const SHOT_SHEET_LOOK = "' + SHOT_SHEET_LOOK + '"'), "SHOT_SHEET_LOOK differs from server/cinematography.ts");
// referenceRoles' sentences, with @Image n as <Picture n>
assert.ok(app.includes("is the location: keep its architecture, materials and real scale, framed as described."));
assert.ok(app.includes("'s identity and look, never the pose, size or framing of the reference picture"));
assert.equal(referenceRole({ name: "Station", kind: "location" }, 3), "<Picture 3> is the location: keep its architecture, materials and real scale, framed as described.");
assert.equal(referenceRole({ name: "Kip", kind: "item", size: "the size of a golf ball" }, 2),
  "<Picture 2> gives only Kip's identity and look, never the pose, size or framing of the reference picture; Kip stays the size of a golf ball; Kip looks where the shot says, never into the lens.");

const sheet = clipSheet({ view: "Seen from very low, close to the ground, the camera looking steeply up", camera: "Extreme low angle from the track bed.",
  action: "@Lina leans over the platform edge, @Kip floats beside her.", sizes: { Kip: "the size of a golf ball" }, style: "Live-action, cinematic",
  refs: [{ name: "Lina", kind: "person" }, { name: "Kip", kind: "item" }, { name: "Station", kind: "location" }] });
const lines = sheet.split("\n");
assert.equal(lines[0], "FILM STILL from a feature film, Seen from very low, close to the ground, the camera looking steeply up: Extreme low angle from the track bed.");
assert.equal(lines[1], "FRAME, near to far:");
assert.equal(lines[2], "- Middle: Lina leans over the platform edge, Kip floats beside her.");   // names, no @
assert.ok(lines.includes("SCALE: Kip is exactly the size of a golf ball, small next to people and hands."));
for (const head of ["LIGHT: ", "MOMENT: ", "LOOK: " + SHOT_SHEET_LOOK + " Live-action, cinematic", "REFERENCES:"]) assert.ok(lines.some((l) => l.startsWith(head)), head);
assert.equal(lines.at(-3), "<Picture 1> gives only Lina's identity and look, never the pose, size or framing of the reference picture; Lina looks where the shot says, never into the lens.");
assert.ok(clipSheet({ camera: "Crane up", action: "Rain.", refs: [{ name: "the opening frame", kind: "frame" }], end: true }).includes("<Picture 1> is the opening frame of this shot"));
// The writer is asked with the app's planner rules and the place's facts; its answer gets our LOOK and REFERENCES.
assert.ok(SHEET_DIRECTIONS.includes("FRAME, near to far") && SHEET_DIRECTIONS.includes("never add sky, moon") && SHEET_DIRECTIONS.includes("never lie, kneel, crouch or sit") && SHEET_DIRECTIONS.includes("never into the lens") && SHEET_DIRECTIONS.includes("about a third of the key light") && SHEET_DIRECTIONS.includes("never glowing") && SHEET_DIRECTIONS.includes("Natural epic look") && SHEET_DIRECTIONS.includes("never standing alone"));
const ask = sheetRequest({ camera: "Low angle", action: "@Lina waits.", refs: [{ name: "Lina", kind: "person", description: "A freckled woman." },
  { name: "Kip", kind: "item", description: "A yellow robot" }], sizes: { Kip: "the size of a golf ball" }, style: "Live-action" });
assert.ok(ask.includes("- Lina (person): A freckled woman.") && ask.includes("- Kip (object): A yellow robot; exactly the size of a golf ball."));
assert.ok(ask.includes("The shot: Lina waits.") && ask.includes("Camera: Low angle") && ask.includes("first instant"));
const answer = ["FILM STILL from a feature film, low.", "FRAME, near to far:", "- Near: rails", "LOOK: glossy", "REFERENCES:", "Image 1 is Lina"].join("\n");
const done = finishSheet(answer, [{ name: "Lina", kind: "person" }], "Live-action");
assert.ok(done.includes("LOOK: " + SHOT_SHEET_LOOK + " Live-action") && !done.includes("glossy") && !done.includes("Image 1 is Lina"));
assert.ok(done.endsWith("<Picture 1> gives only Lina's identity and look, never the pose, size or framing of the reference picture; Lina looks where the shot says, never into the lens."));
// The writer's own references line goes in any spelling (SH068, 2026-11-27: "References: ... car window" drew a car).
for (const head of ["References:", "**References:**", "- reference:", "## References :"]) {
  const mixed = finishSheet(["FILM STILL from a feature film.", "FRAME, near to far:", "- Near: console", "LOOK: x",
    head + " A low-angle shot through a rain-streaked car window, the driver's shoulder"].join("\n"), [{ name: "Ingrid", kind: "person" }]);
  assert.ok(!mixed.includes("car window") && mixed.includes("- Near: console") && mixed.includes("<Picture 1> gives only Ingrid's"), head);
}
// A pictured person without a description keeps the clothes of their picture (2026-12-11: "wearing a muted grey knit
// sweater" replaced her yellow jacket); with a description the writer's words stay.
const dressed = ["FILM STILL from a feature film, low.", "FRAME, near to far:", "- Middle: Person 1 seated, soft smile forming, wearing a muted grey knit sweater.", "LOOK: x"].join("\n");
assert.ok(finishSheet(dressed, [{ name: "Person 1", kind: "person" }]).includes("- Middle: Person 1 seated, soft smile forming."));
assert.ok(finishSheet(dressed, [{ name: "Person 1", kind: "person", description: "A woman in a grey sweater" }]).includes("wearing a muted grey knit sweater"));
assert.ok(sheetRequest({ camera: "Low", action: "@P waits.", refs: [{ name: "P", kind: "person" }] }).includes("- P (person): looks exactly as in their reference picture; do not describe their clothes or hair."));
assert.ok(SHEET_DIRECTIONS.includes("never name or invent garments"));
// One person, one layer (2026-12-11: an over-the-shoulder of herself drew her twice); someone else's shoulder stays.
const twice = ["SHOT: Medium Close-Up, Over-The-Shoulder Shot, Soft Window Rim Light; warm", "FILM STILL from a feature film, 85mm.", "FRAME, near to far:",
  "- Near, right 35 percent | Back of Person 1's head and left shoulder: large, soft.", "- Middle, left 60 percent | Person 1's face in 3/4 profile, smiling.", "- Far | The window."].join("\n");
const once = onePersonOnce(twice, [{ name: "Person 1", kind: "person" }]);
assert.ok(!once.includes("Back of Person 1's head") && once.includes("- Middle, left 60 percent | Person 1's face") && once.includes("- Far | The window."));
assert.ok(once.startsWith("SHOT: Medium Close-Up, Soft Window Rim Light; warm"));
const other = twice.replace("Back of Person 1's head", "Back of Theo's head");
assert.equal(onePersonOnce(other, [{ name: "Person 1", kind: "person" }, { name: "Theo", kind: "person" }]), other);
assert.ok(!finishSheet(twice + "\nLOOK: x", [{ name: "Person 1", kind: "person" }]).includes("Back of Person 1's head"));
assert.ok(SHEET_DIRECTIONS.includes("Every person is in the frame once"));
// A word "reference" inside a line stays.
assert.ok(finishSheet("FILM STILL.\nFRAME, near to far:\n- Near: a reference chart: pinned", []).includes("a reference chart: pinned"));
assert.ok(sheetRequest({ camera: "Low", action: "Rain.", refs: [], placePicture: true }).includes("Picture 1 shows the place as it really is"));
assert.ok(!sheetRequest({ camera: "Low", action: "Rain.", refs: [] }).includes("Pictures with this message"));
const fallback = await writeSheet(() => Promise.reject(new Error("down")), { camera: "Low", action: "Rain.", refs: [] });
assert.equal(fallback.written, false); assert.ok(fallback.sheet.startsWith("FILM STILL from a feature film, Low."));
// one naming: @Lina in the field; the picture model gets "Lina" and a REFERENCES line, an unpictured @name its description
const said = pictureWords("@Lina waves at @Theo.", [{ name: "Lina", kind: "person" }], [{ name: "Theo", description: "a tall man in a grey coat" }]);
assert.ok(said.startsWith("Lina waves at a tall man in a grey coat.") && said.includes("\nREFERENCES:\n<Picture 1> gives only Lina's identity"));
assert.equal(pictureWords("Rain on @Nobody.", []), "Rain on Nobody.");
assert.equal(pictureWords("FILM STILL\nREFERENCES:\nx", [{ name: "Lina" }]), "FILM STILL\nREFERENCES:\nx");   // a sheet keeps its own
console.log("ok cf-sheet");
