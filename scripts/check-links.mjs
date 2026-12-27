/* Run by the program that ships (Electron as Node), in the app's folder:
     ELECTRON_RUN_AS_NODE=1 <program> --import tsx scripts/check-links.mjs
   It links a models folder into an old engine runtime the way an engine install does, removes that runtime the way the
   app does, and fails when the linked file is gone. Its own temporary folder is all it touches. */
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { linkModels, removeStaleRuntimes } from "../server/engine/install.ts";
import { removeTree } from "./remove-folder.mjs";

const root = mkdtempSync(path.join(tmpdir(), "cf-links-"));
try {
  const models = path.join(root, "models"), runtime = path.join(root, "runtimes", "old"), link = path.join(runtime, "ComfyUI", "models");
  mkdirSync(path.join(models, "checkpoints"), { recursive: true });
  mkdirSync(path.dirname(link), { recursive: true });
  const model = path.join(models, "checkpoints", "model.safetensors");
  writeFileSync(model, "a model");
  linkModels(models, link, console.log);
  if (!existsSync(path.join(link, "checkpoints", "model.safetensors"))) throw new Error("the models folder could not be linked");
  await removeStaleRuntimes(root, { active: "new" });
  if (!existsSync(model)) throw new Error("removing an old engine runtime DELETED a linked model file");
  if (existsSync(runtime)) throw new Error("the old engine runtime was not removed");
  console.log(`[check-links] ${process.versions.electron ? `Electron ${process.versions.electron}, ` : ""}Node ${process.versions.node}: linked models stay.`);
} catch (error) {
  console.error(`[check-links] FAILED: ${error.message}`);
  process.exitCode = 1;
} finally {
  await removeTree(root, { maxRetries: 3 });
}
