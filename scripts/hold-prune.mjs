/* Kept drafts are cleaned up on the worker's own computer (,).
   A HyperFlow draft saves its sampled latent as <output>/ComfyField/holds/<id>.hold.safetensors (about 1.7 MB for 3 s)
   so Make 2K can redraw it. The worker supervisor deletes those older than HOLD_DAYS (default 14) when it starts and
   every 6 hours. A 2K asked from an older draft then simply samples again with the draft's seed (server/kept-draft.ts
   checks the file first), so nothing breaks; only the few seconds of reuse are lost. Only this folder and only
   *.hold.safetensors files are touched; the Film Studio keeps its holds elsewhere. */
import {readdirSync, statSync, unlinkSync, existsSync} from "node:fs";
import path from "node:path";

export const HOLD_DAYS = Number(process.env.SUPERVISOR_HOLD_DAYS ?? 14);
export const HOLD_PRUNE_MS = 6 * 60 * 60 * 1000;

/** ComfyUI's output folder from its command line: --output-directory, else <--base-directory>/output, else <cwd>/output. */
export function outputFolder(command, cwd) {
  const value = name => { const at = command.indexOf(name); return at >= 0 ? command[at + 1] : undefined; };
  const output = value("--output-directory"), base = value("--base-directory");
  if (output) return path.resolve(cwd ?? ".", output);
  return path.resolve(cwd ?? ".", base ?? ".", "output");
}

/** Deletes kept-draft files older than `days` in <output>/ComfyField/holds; returns how many and how many bytes. */
export function pruneHolds(output, days = HOLD_DAYS, now = Date.now()) {
  const folder = path.join(output, "ComfyField", "holds"), limit = now - days * 24 * 60 * 60 * 1000;
  let files = 0, bytes = 0;
  if (!existsSync(folder)) return {files, bytes};
  for (const name of readdirSync(folder)) {
    if (!name.endsWith(".hold.safetensors")) continue;
    const file = path.join(folder, name);
    try {
      const info = statSync(file);
      if (!info.isFile() || info.mtimeMs >= limit) continue;
      unlinkSync(file);
      files++; bytes += info.size;
    } catch { /* in use or gone: the next pass tries again */ }
  }
  return {files, bytes};
}
