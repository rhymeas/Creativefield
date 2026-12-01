// Checks for the quick frame picture. Run with node: node scripts/h3-editor-cf/test-cf-frame.mjs
import assert from "node:assert/strict";
import { toneTable, revealMove, endView, unusualView, thingsOf, sizeOf, spaceOf, sizeAt, pictured, calm, CALM } from "./editor/cf-frame.js";

const t = toneTable();
assert.equal(t[0], 9);                      // pure black opens to the app's 0.035, no further
assert.equal(t[128], 128); assert.equal(t[255], 255);   // mid-tones and highlights as made
for (let i = 1; i < 256; i++) assert.ok(t[i] >= t[i - 1]);   // never reverses, so nothing posterises backwards
// Camera moves that reveal what the opening picture does not show get an end picture; others do not.
assert.deepEqual(revealMove("Crane shot rising from track level up over the platform edge to a high angle looking down the whole platform."),
  { start: "track level", end: "a high angle looking down the whole platform", way: "up" });
assert.deepEqual(revealMove("Slow pull back to reveal the whole flooded city"), { start: "", end: "the whole flooded city", way: "wide" });
assert.deepEqual(revealMove("Aerial drone shot descending from high above and gliding forward to follow the train along the bridge."),
  { start: "high above", end: "", way: "up" });   // an aerial stays a view from above   // "to follow" is no view: the end falls back to the camera text
assert.equal(revealMove("Slow push-in on her face"), null);
assert.equal(revealMove("Static wide shot"), null);
assert.equal(revealMove(""), null);
assert.equal(revealMove("Handheld, the sun rises behind her")?.end, "");   // a rising sun still counts: one picture too many is cheap
assert.equal(revealMove("Crane down from the rooftops to street level").way, "down");
assert.equal(revealMove("Pulling out from her eyes to the empty desert").way, "wide");
// The end picture's words name the view first, then the shot.
assert.equal(endView({ way: "up", end: "a high angle looking down the whole platform" }, "A train waits."),
  "Seen from far above, the camera looking steeply down, a high angle looking down the whole platform. "
  + "A clearly different viewpoint from reference 1, with the same place, people, objects and light. A train waits.");
assert.ok(endView({ way: "wide", end: "" }, "Rain.").startsWith("A much wider view"));
// Unusual views get an opening picture; plain ones do not.
for (const view of ["Top-down shot straight down onto the platform", "Extreme low angle from the track bed, looking steeply up",
  "Seen through the rain-streaked train window", "Her reflection in a puddle on the floor", "Over her shoulder towards the doors"]) {
  assert.ok(unusualView(view), view);
}
for (const plain of ["Slow push-in on her face", "Medium shot, locked off", "Tracking shot left to right", ""]) assert.ok(!unusualView(plain), plain);
// People go to the picture model as words, places and objects as pictures.
assert.deepEqual(thingsOf([{ name: "Lina" }, { name: "Kip", kind: "item" }, { name: "Coat", kind: "outfit" }, { name: "Station", kind: "location" }])
  .map((m) => m.name), ["Kip", "Station"]);
assert.ok(spaceOf("Seen from inside the train through its rain-streaked window").startsWith("Seen through the glass"));
assert.ok(spaceOf("Her reflection in a puddle").startsWith("Seen from just above the water") && spaceOf("Her reflection in a puddle").includes("stay upright"));
assert.equal(spaceOf("Medium shot"), "");   // no people, no people line
// From behind, over a shoulder: in the Camera words or, when they name no view, in What happens (SH020, 2026-11-30)
for (const words of ["Insert from inside the wheelhouse behind Ingrid's right shoulder, 85mm", "over her shoulder", "seen from behind @Ingrid",
  "over Ingrid's left shoulder", "her back to the camera"]) {
  assert.ok(spaceOf(words).startsWith("Seen from behind and over the shoulder"), words);
  assert.ok(unusualView(words), words);
}
assert.ok(spaceOf("Medium shot", "Inside the wheelhouse, seen from behind @Ingrid: over the shoulder look").startsWith("Seen from behind"));
assert.ok(spaceOf("Top-down shot", "seen from behind @Ingrid").startsWith("Seen from straight above"));   // the Camera words lead
assert.ok(spaceOf("behind Ingrid's shoulder, the rain-streaked window").startsWith("Seen from behind"));     // before "through" views
assert.equal(spaceOf("Medium shot", "the sun breaks from behind the clouds"), "");
assert.equal(sizeOf("A small robot exactly the size of a golf ball: a glossy yellow sphere"), "the size of a golf ball");
assert.equal(sizeOf("a coin-sized beetle"), "coin-sized");
assert.equal(sizeOf("a brass lamp 30 cm tall"), "30 cm tall");
assert.equal(sizeOf("a red car"), null);
assert.deepEqual(sizeAt("16:9", 4), [2656, 1504]);   // about 4 MP, multiples of 32
assert.deepEqual(sizeAt("16:9", 8), [3776, 2112]);
assert.deepEqual(sizeAt("9:16", 4), [1504, 2656]);
const cast3 = [{ name: "Lina", kind: "person" }, { name: "Kip", kind: "item" }, { name: "Station", kind: "location" }];
assert.deepEqual(pictured(cast3, "The empty platform at night.").map((m) => m.name), ["Station"]);   // no Kip on an empty platform
assert.deepEqual(pictured(cast3, "@Lina runs, @Kip zips ahead.").map((m) => m.name), ["Lina", "Kip", "Station"]);
// colour: a saturated picture is calmed toward CALM by at most a third, a grey one is left alone
const loud = new Uint8ClampedArray(4 * 64); for (let i = 0; i < loud.length; i += 4) { loud[i] = 250; loud[i + 1] = 200; loud[i + 2] = 20; loud[i + 3] = 255; }
const was = calm(loud); assert.ok(was.mean > 0.85 && was.keep === 0.5 && loud[2] > 20 && loud[0] < 250);   // chroma 0.9: halved, no further
const grey = new Uint8ClampedArray(4 * 64).fill(120); assert.equal(calm(grey).keep, 1); assert.equal(grey[0], 120);
console.log("ok cf-frame");
