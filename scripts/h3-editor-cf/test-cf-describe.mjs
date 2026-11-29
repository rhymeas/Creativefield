// Describe the light of a picture (editor/cf-describe.js). Run with node: node scripts/h3-editor-cf/test-cf-describe.mjs
import assert from "node:assert/strict";
import { cleanLight, LIGHT_SYSTEM } from "./editor/cf-describe.js";

// The colour card's Light field holds at most 240 characters; a long answer ends on a whole sentence or word.
assert.equal(cleanLight('Light: "Hard white floodlights from high left, cool blue LED glow from behind, sharp shadows to the right."'),
  "Hard white floodlights from high left, cool blue LED glow from behind, sharp shadows to the right.");
assert.equal(cleanLight("<think>hm</think>  Soft  window light\nfrom the left. "), "Soft window light from the left.");
const long = "Warm low sun from the right rakes across the room. " + "Long soft shadows fall to the left over the floor and the wall ".repeat(5);
const cut = cleanLight(long);
assert.ok(cut.length <= 240 && cut.endsWith("."), cut);
assert.ok(cleanLight("word ".repeat(90)).length <= 241 && cleanLight("word ".repeat(90)).endsWith("word."));
// Cut on a whole clause, never mid-phrase (seen 2026-11-28: "... a warm glow concentrated around the").
const rain = "Cold cyan-blue light filters through a rain-covered glass surface, lighting the face with a dim, cool cast and leaving the background in deep blue-black shadow behind the figure while the rain runs down the glass in thin bright lines across the dark wet floor of the cabin";
// The comma in "a dim, cool cast" is no clause end (seen 2026-11-28: "... with a dim.").
assert.equal(cleanLight(rain), "Cold cyan-blue light filters through a rain-covered glass surface.");
assert.equal(cleanLight(rain, 120), "Cold cyan-blue light filters through a rain-covered glass surface.");
assert.equal(cleanLight(null), "");
assert.equal(cleanLight("A warm tungsten lamp casts an amber pool across the older woman’s face and hands; cold daylight behind the man."),
  "A warm tungsten lamp casts an amber pool across the face and hands; cold daylight behind the figure.");
// The model is told to describe the light only, never the place or people (they would pull the shot elsewhere).
assert.ok(/never the place, its objects or who the people are/.test(LIGHT_SYSTEM) && /At most 25 words/.test(LIGHT_SYSTEM));
console.log("ok cf-describe");
