// The editor runs the app's own image workflows by their manifests. Run with node: node scripts/h3-editor-cf/test-cf-workflows.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fill, saveNode, aspectName, IMAGE } from "./editor/cf-workflows.js";

const read = (id) => ({ id, manifest: JSON.parse(readFileSync(new URL("../../native-workflows/" + id + "/manifest.json", import.meta.url))),
  template: JSON.parse(readFileSync(new URL("../../native-workflows/" + id + "/template.api.json", import.meta.url))) });
const apply = readFileSync(new URL("./apply.py", import.meta.url), "utf8");
for (const family of Object.values(IMAGE)) for (const id of family.ids) assert.ok(apply.includes('"' + id + '"'), id + " is not copied by apply.py");

const edit = read("minimax-h3-image-edit");
const graph = fill(edit, { prompt: "FILM STILL", seed: 7, aspect_ratio: "16:9 (Widescreen)", megapixels: 4, unknown: 1 }, ["a.png", "b.png"]);
assert.equal(graph["5"].inputs.prompt, "FILM STILL");
assert.equal(graph["7"].inputs.noise_seed, 7);
assert.equal(graph["1"].inputs.aspect_ratio, "16:9 (Widescreen)");
assert.equal(graph["1"].inputs.megapixels, 4);
assert.equal(graph["10"].inputs.image, "a.png");
assert.equal(graph["11"].inputs.image, "b.png");
assert.ok(!graph["12"] && !graph["13"]);                                  // missing optional pictures leave
assert.ok(!("images.image_3" in graph["5"].inputs) && !("images.image_4" in graph["5"].inputs));
assert.equal(saveNode(graph), "9");
assert.equal(edit.template["12"].class_type, "LoadImage");               // the template itself stays whole
assert.throws(() => fill(edit, { prompt: "x" }, []));                    // Picture 1 is required
assert.equal(aspectName(2656, 1504), "16:9 (Widescreen)");
assert.equal(aspectName(1504, 2656), "9:16 (Portrait Widescreen)");
assert.equal(aspectName(1440, 1440), "1:1 (Square)");
console.log("ok cf-workflows");
