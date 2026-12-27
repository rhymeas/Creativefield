// One press, one render (editor/cf-once.js). Run with node: node scripts/h3-editor-cf/test-cf-once.mjs
import assert from "node:assert/strict";
import { once, ONCE_MS } from "./editor/cf-once.js";

const target = (textContent) => { const self = { textContent, closest: () => self }; return self; };
const press = (guard, on, timeStamp, detail = 1, [clientX, clientY] = [300, 200]) => {
  let started = true;
  guard.click({ target: target(on), detail, timeStamp, clientX, clientY, preventDefault: () => { started = false; }, stopImmediatePropagation: () => undefined });
  return started;
};

let guard = once();
assert.deepEqual([press(guard, "Render draft", 1000), press(guard, "Render draft", 1200, 2), press(guard, "Render draft", 1350)], [true, false, false]);
assert.equal(press(guard, "Render draft", 1350 + ONCE_MS + 1), true);
guard = once();   // the second half of a double click lands on the export dialog's button
assert.deepEqual([press(guard, "Project", 1000), press(guard, "Export", 1150, 2)], [true, false]);
for (const name of ["Try again", "Upscale 2x", "Generate SFX"]) {   // the same shot, sent twice while the answer is slow
  guard = once();
  assert.deepEqual([press(guard, name, 1000), press(guard, name, 1200, 2)], [true, false], name);
  guard = once();   // two quick taps of a finger
  assert.deepEqual([press(guard, name, 1000), press(guard, name, 1200)], [true, false], name);
}
guard = once();   // Export above, then Export in the dialog it opened
assert.deepEqual([press(guard, "Export", 1000), press(guard, "Export", 1400, 1, [700, 600])], [true, true]);
guard = once();   // another clip is chosen in between
assert.deepEqual([press(guard, "Render final", 1000), press(guard, "Shot 2", 1150), press(guard, "Render final", 1300)], [true, true, true]);
guard = once();   // buttons that start nothing, and the menu's own click on a hidden button
assert.deepEqual([press(guard, "Zoom in", 1000), press(guard, "Zoom in", 1100, 2)], [true, true]);
assert.deepEqual([press(guard, "Render all drafts", 2000), press(guard, "Render all drafts", 2000, 0)], [true, true]);

let passed = true;
once().keydown({ target: target("Render draft"), key: "Enter", repeat: true, preventDefault: () => { passed = false; }, stopImmediatePropagation: () => undefined });
assert.equal(passed, false);
console.log("cf-once: ok");
