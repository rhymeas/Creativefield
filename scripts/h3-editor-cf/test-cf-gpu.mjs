// Other programs on the GPU (editor/cf-gpu.js). Run with node: node scripts/h3-editor-cf/test-cf-gpu.mjs
import assert from "node:assert/strict";
import { message, afterRender, QUIET_MS } from "./editor/cf-gpu.js";

assert.equal(message({ ollama: [], others: [], warn: false }), null);
assert.equal(message({ ollama: [{ name: "tiny", gb: 0 }], others: [], warn: false }), null);
const o = message({ ollama: [{ name: "bonsai:27b", gb: 14.2 }], others: [], warn: true });
assert.ok(o.ollama && o.text.startsWith("Ollama keeps bonsai:27b 14.2 GB on the GPU"), o.text);
const p = message({ ollama: [], others: [{ name: "chrome.exe", gb: 2 }, { name: "game.exe", gb: 1.5 }], others_gb: 3.5, warn: true });
assert.ok(!p.ollama && p.text.includes("3.5 GB") && p.text.includes("chrome.exe 2 GB, game.exe 1.5 GB"), p.text);

// The editor's toolbox, recording what is said and asked.
const said = [], posted = [];
const t = (reading) => ({
  toast: (text, bad, action) => said.push({ text, action }),
  api: async () => reading,
  postJson: async (path, body) => { posted.push([path, body]); return body.unload ? { unloaded: ["bonsai:27b"] } : { unload_ollama: body.auto }; },
});
const loaded = { ollama: [{ name: "bonsai:27b", gb: 14.2 }], others: [], warn: true };

await afterRender({ id: "j1" }, t(loaded), 1_000_000);
assert.equal(said.length, 1);
assert.equal(said[0].action.label, "Pause");
await said[0].action.run();                       // Pause, then the offer to do it every time
assert.deepEqual(posted[0], ["/gpu", { unload: true }]);
assert.ok(said[1].text === "Paused bonsai:27b; it comes back when the renders are done. Pause Ollama for every render?" && said[1].action.label === "Always");
await said[1].action.run();
assert.deepEqual(posted[1], ["/gpu", { auto: true }]);

// Render all drafts: said once, not for every clip.
await afterRender({ id: "j2" }, t(loaded), 1_000_000 + 60_000);
assert.equal(said.length, 3);
await afterRender({ id: "j3" }, t(loaded), 1_000_000 + QUIET_MS + 1);
assert.equal(said.length, 4);

// The server freed Ollama first: said, with the way back.
await afterRender({ id: "j4", gpu: { unloaded: ["bonsai:27b"] } }, t(loaded), 5_000_000);
assert.ok(said[4].text === "Ollama's bonsai:27b is paused for this render and comes back when the renders are done." && said[4].action.label === "Keep it loaded");
await said[4].action.run();
assert.deepEqual(posted[2], ["/gpu", { auto: false }]);
console.log("ok cf-gpu");
