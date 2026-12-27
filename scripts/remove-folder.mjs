/* The one way to remove a folder with everything in it. In the program that ships (Electron's Node) rmSync and
   rmdirSync with `recursive` follow a junction and delete what it leads to; our engine runtimes hold one to the
   person's models. So links are taken out first (the link itself, never what it leads to), then the async rm runs.
   test/removal-guard.test.ts keeps every other recursive removal out. */
import { lstat, readdir, rm, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const fold = (value) => (process.platform === "win32" ? value.toLowerCase() : value);

/** The full path, when it may be removed: never a drive's root, a home folder or one around it, or nothing. Only
 *  reads; throws otherwise. */
export function removable(target) {
  if (typeof target !== "string" || !target.trim()) throw new Error("Refusing to remove a folder without a path.");
  const folder = path.resolve(target);
  if (folder === path.parse(folder).root) throw new Error(`Refusing to remove the whole drive ${folder}.`);
  for (const home of [os.homedir(), process.env.COMFYFIELD_HOME].filter(Boolean)) {
    const inside = path.relative(fold(folder), fold(path.resolve(home)));
    if (!inside.startsWith("..") && !path.isAbsolute(inside)) throw new Error(`Refusing to remove the home folder ${folder}.`);
  }
  return folder;
}

async function unlinkLinks(folder) {
  // What cannot be listed is left to rm, which removes a link without following it.
  for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    const inner = path.join(folder, entry.name);
    if (entry.isSymbolicLink()) await unlink(inner).catch((error) => { if (error.code !== "ENOENT") throw error; });
    else if (entry.isDirectory()) await unlinkLinks(inner);
  }
}

/** Removes a file or folder; missing is fine. A link given as `target` is removed, never what it leads to. */
export async function removeTree(target, { maxRetries = 0, retryDelay = 100 } = {}) {
  const folder = removable(target);
  let found;
  try { found = await lstat(folder); } catch (error) { if (error.code === "ENOENT") return; throw error; }
  if (found.isSymbolicLink()) return unlink(folder);
  if (found.isDirectory()) await unlinkLinks(folder);
  await rm(folder, { recursive: true, force: true, maxRetries, retryDelay });
}
