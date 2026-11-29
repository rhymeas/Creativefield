// Checks for written shots made fit to render. Run with node: node scripts/h3-editor-cf/test-cf-refs.mjs
import assert from "node:assert/strict";
import { cleanShot } from "./editor/cf-refs.js";

const cast = [{ name: "Lina" }, { name: "Kip" }, { name: "Station" }];
const shot = cleanShot({ action: "Lina, the freckled young woman from the first image, runs while Kip, the sphere from the second image, zips ahead.",
  dialogue: "Empty", speaker: "Empty", music: "None", sound: "Rain." }, cast);
assert.equal(shot.action, "@Lina, the freckled young woman, runs while @Kip, the sphere, zips ahead.");
assert.equal(shot.dialogue, ""); assert.equal(shot.speaker, ""); assert.equal(shot.music, ""); assert.equal(shot.sound, "Rain.");
assert.equal(cleanShot({ action: "@Lina waves at Lina." }, cast).action, "@Lina waves at Lina.");   // an @ already there: left alone
assert.equal(cleanShot({ action: "@Lina, the young woman image, runs past the platform image." }, cast).action, "@Lina, the young woman, runs past the platform.");
const moved = cleanShot({ action: "@Lina laughs. Speaker: Lina says nothing; she laughs. Sound: rain on the window. Music: empty.", sound: "", music: "" }, cast);
assert.equal(moved.action, "@Lina laughs."); assert.equal(moved.sound, "rain on the window"); assert.equal(moved.music, ""); assert.equal(moved.speaker || "", "");
assert.equal(cleanShot({ action: "Action: @Lina runs. Camera: low tracking." }, cast).action, "@Lina runs.");
// Words the brief quoted stay quoted, as the user spelled them; quoted ones are left alone.
const brief = 'A sign above the door reads "LAST STOP".';
assert.equal(cleanShot({ action: "A sign reads LAST STOP in red neon." }, cast, brief).action, 'A sign reads "LAST STOP" in red neon.');
assert.equal(cleanShot({ action: "A sign reads Last Stop." }, cast, brief).action, 'A sign reads "LAST STOP".');
assert.equal(cleanShot({ action: 'A sign reads "LAST STOP".' }, cast, brief).action, 'A sign reads "LAST STOP".');
assert.equal(cleanShot({ action: "No sign here." }, cast, brief).action, "No sign here.");
console.log("ok cf-refs");
