// The storyboard sketch prompt and the reference standards. Run with node: node scripts/h3-editor-cf/test-cf-board.mjs
import assert from "node:assert/strict";
import { BOARD_STYLE, boardPrompt } from "./editor/cf-board.js";
import { pictureWords } from "./editor/cf-sheet.js";
import { characterSheet, locationPlate, propSheet } from "./editor/cf-refgen.js";

const words = boardPrompt({ camera: "Close-up, 85mm.", action: "@Jonas shouts." }, [{ name: "Jonas", description: "a deckhand in a yellow jacket" }], pictureWords);
assert.equal(words, BOARD_STYLE + " Close-up, 85mm. a deckhand in a yellow jacket shouts.");
assert.ok(BOARD_STYLE.includes("grey marker") && BOARD_STYLE.includes("no text"));

const sheet = characterSheet("A ferry captain, 63, navy pea coat.");
for (const part of ["three panels", "LEFT PANEL: 3/4 headshot", "RIGHT PANEL", "mid-grey seamless", "no rim light", "THE PERSON: A ferry captain, 63, navy pea coat.", "Avoid: text"]) assert.ok(sheet.includes(part), part);
const plate = locationPlate("A 1980s ferry wheelhouse.");
for (const part of ["Empty location", "ACTION ZONE", "60-30-10", "PLANES", "WEATHER: the weather of the place shows physically", "Avoid: people", "THE PLACE: A 1980s ferry wheelhouse."]) assert.ok(plate.includes(part), part);
const prop = propSheet("A small 1980s Norwegian car ferry, white hull.");
for (const part of ["three panels", "LEFT PANEL: the whole object from a 3/4 front", "CENTRE PANEL", "RIGHT PANEL", "a boat on calm grey water", "THE OBJECT: A small 1980s Norwegian car ferry", "Avoid: text"]) assert.ok(prop.includes(part), part);
console.log("ok cf-board");
