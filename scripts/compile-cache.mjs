// Node's compile cache for the desktop app: V8 keeps the compiled code of each file, so a later start does not compile
// it again. The approach of T3 Code (https://github.com/pingdotgg/t3code, MIT, apps/desktop/src/compileCache.ts and
// scripts/lib/compile-cache.ts): a tiny entry enables it before the program is loaded (desktop/boot.mjs); the start
// script and the server get the same folder through NODE_COMPILE_CACHE.
import { readdirSync, statSync, utimesSync } from "node:fs";
import * as nodeModule from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { removeTree } from "./remove-folder.mjs";

export const compileCacheRoot = path.join(tmpdir(), "creativefield", "compile-cache");
const UNUSED_MS = 14 * 24 * 60 * 60_000;

/** Folders Node made for engines this computer no longer runs (a new Electron writes a new one) go after two weeks. */
export async function pruneEngines(root, active, now = new Date()) {
  let names;
  try { names = readdirSync(root); } catch { return; }
  for (const name of names) {
    if (!/^v\d+\.\d+\.\d+-/.test(name)) continue;
    const folder = path.join(root, name);
    try {
      // Reading from a cache leaves its date alone, so the one in use is stamped here.
      if (folder === active) utimesSync(folder, now, now);
      else if (now.getTime() - statSync(folder).mtimeMs > UNUSED_MS) await removeTree(folder);
    } catch { /* another start removed it, or it is in use: next time */ }
  }
}

/** Never stops a start: without a cache the files are only compiled again. */
export function enableCompileCache(root = compileCacheRoot) {
  try {
    nodeModule.enableCompileCache?.(root);
    const active = nodeModule.getCompileCacheDir?.();
    if (active && path.dirname(active) === path.resolve(root)) void pruneEngines(path.resolve(root), active); // the start does not wait for it
  } catch { /* an unwritable temp folder */ }
}
