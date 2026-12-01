// Checks for written shots made fit to render. Run with node: node scripts/h3-editor-cf/test-cf-refs.mjs
import assert from "node:assert/strict";
import { cleanShot } from "./editor/cf-refs.js";
import { sizeFor, editWords } from "./editor/cf-viewertools.js";
import { wordsFor } from "./editor/cf-refgen.js";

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

// The viewer's Edit and New (user 2026-11-30)
{
  const [w, h] = sizeFor(3264, 1840);
  assert.ok(Math.abs(w * h / 1e6 - 6) < 0.2 && Math.abs(w / h - 3264 / 1840) < 0.02 && w % 32 === 0 && h % 32 === 0);
  const words = editWords("  make the coat red ");
  assert.ok(words.startsWith("Change this picture: make the coat red\n"));
  assert.ok(/\nLOOK: /.test(words) && /\nREFERENCES:\n<Picture 1> is the picture to change/.test(words));   // no style added, the picture named
  assert.ok(wordsFor("person", "a captain").startsWith("Character reference sheet"));
  assert.ok(wordsFor("location", "a wheelhouse").includes("a wheelhouse"));
  assert.equal(wordsFor(undefined, "a still"), "a still");                                       // a frame: the words as they are
  console.log("ok viewer tools");
}
