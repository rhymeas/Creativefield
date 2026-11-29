// The keyframe check: fixed questions, two answers that agree, an AVOID line on the redraw. Run with node: node scripts/h3-editor-cf/test-cf-check.mjs
import assert from "node:assert/strict";
import { CHECK_DIRECTIONS, QUESTIONS, checkRequest, parseCheck, agree, withAvoid } from "./editor/cf-check.js";

for (const [key, question] of QUESTIONS) assert.ok(CHECK_DIRECTIONS.includes(key + ": " + question));
const asked = checkRequest({ action: "@Lina waits.", camera: "Low", cast: [{ name: "Kip", kind: "object" }], sizes: { Kip: "the size of a golf ball" } });
assert.ok(asked.includes("The shot: Lina waits.") && asked.includes("- Kip (object), exactly the size of a golf ball") && asked.includes("Pictures with this message"));
assert.ok(checkRequest({ action: "Rain.", camera: "Wide" }).includes("It names no people or characters."));

const lying = parseCheck('```json {"pose": true, "extra": false, "missing": false, "words": false} ```');
assert.deepEqual(lying, { checked: true, ok: false, problems: [QUESTIONS[0][2]] });
assert.equal(parseCheck('{"pose": false, "extra": false, "missing": false, "words": false}').ok, true);
assert.equal(parseCheck("I think it is fine").checked, false);           // unreadable: not checked, kept

const extra = parseCheck('{"pose": false, "extra": true, "missing": false, "words": false}');
assert.equal(agree(lying, lying).ok, false);                             // both say so: a problem
assert.equal(agree(lying, extra).ok, true);                              // they disagree: no problem
assert.equal(agree(lying, parseCheck("?")).checked, false);

const sheet = "FILM STILL x\nFRAME, near to far:\n- Near: y\nREFERENCES:\n<Picture 1> is the location.";
assert.ok(withAvoid(sheet, ["A person lies down."]).includes("\nAVOID: A person lies down.\nREFERENCES:"));
console.log("ok cf-check");
