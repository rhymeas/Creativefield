// Copies this folder (the one definition) into the Claude and Codex skill folders.
// Usage: node scripts/narrative-engine/install.mjs
import { existsSync } from "node:fs";
import { cp } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {removeTree} from "../remove-folder.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const name = "cinematic-narrative-engine";
for (const root of [join(homedir(), ".claude", "skills"), join(homedir(), ".codex", "skills")]) {
  if (!existsSync(root)) { console.log(`skip ${root} (no skills folder)`); continue; }
  const target = join(root, name);
  await removeTree(target);
  await cp(here, target, {
    recursive: true,
    filter: (src) => !src.includes("__pycache__") && !src.endsWith("install.mjs") && !src.endsWith("package.mjs"),
  });
  console.log(`installed ${target}`);
}
