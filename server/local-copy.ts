/* A model file another ComfyUI on this computer already has is linked into the worker that needs it instead of
   being downloaded again (RelayVSR for Ideogram Slim's 4K sat in the Qwen worker's folder, 2026-12-17). A hard link is
   the same bytes under a second name: no download, no second copy on disk. Used only when the copy has the expected
   size and, where the source publishes one, the expected SHA-256; a copy on another drive (no hard link possible)
   or one that does not match is left alone and the file is downloaded as before. */
import {createHash} from "node:crypto";
import {createReadStream, existsSync, statSync} from "node:fs";
import {link, mkdir, stat} from "node:fs/promises";
import path from "node:path";
import {clearBroken, fileState} from "./model-files";

async function sha256Of(file: string, signal: AbortSignal) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file, {highWaterMark: 1 << 22})) { if (signal.aborted) throw new Error("stopped"); hash.update(chunk as Buffer); }
  return hash.digest("hex");
}

/** Where the other ComfyUIs on this computer keep `name` in `location` (one path per model folder they list). */
export function copyCandidates(folders: Array<{all: (key: string) => string[]}>, location: string | undefined, name: string) {
  if (!location || name.split(/[\\/]/).includes("..")) return [];
  return folders.flatMap(found => found.all(location).map(folder => path.join(folder, name)));
}

/** A copy of the right size on the same drive as `dest`: it will be linked, so it needs no free space. */
export function hasLocalCopy(item: {bytes: number}, dest: string, candidates: string[]) {
  const drive = path.parse(path.resolve(dest)).root.toLowerCase();
  return candidates.some(source => {
    if (path.parse(path.resolve(source)).root.toLowerCase() !== drive) return false;
    try { return statSync(source).size === item.bytes; } catch { return false; }
  });
}

/** Links the first matching copy to `dest`; false when none matches or the link cannot be made. */
export async function linkLocalCopy(item: {bytes: number; sha256?: string}, dest: string, candidates: string[], signal: AbortSignal) {
  /* A stub under the name makes way for the real copy; anything else stays and download() decides. */
  const there = fileState(dest, item.bytes);
  if (there === "usable") return false;
  for (const source of candidates) {
    if (path.resolve(source) === path.resolve(dest) || !existsSync(source)) continue;
    const size = await stat(source).then(found => found.size, () => -1);
    if (size !== item.bytes) continue;
    if (item.sha256 && await sha256Of(source, signal) !== item.sha256) continue;
    try {
      if (there === "broken" && existsSync(dest)) await clearBroken(dest);
      await mkdir(path.dirname(dest), {recursive: true});
      await link(source, dest);
      return true;
    } catch { /* another drive or a file system without hard links: try the next copy, then download */ }
  }
  return false;
}
