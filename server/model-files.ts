/* Is the file on disk really the model? (Issue 2, section 3.) A download that ended on a sign-in page or stopped early
   can leave a small or cut-off file under the model's name, and ComfyUI lists every file it finds. Three answers:
     missing  nothing there
     broken   there, but it cannot be this model: far too small, or cut off (a .safetensors header says how long the file
              must be; a .gguf starts with its own mark). It counts as missing, and Install replaces it.
     usable   the published size, or another complete file the person put there under the same name (kept as it is)
   Reads only the first bytes; the SHA-256 is checked when a file is downloaded or found with the published size. */
import {closeSync, openSync, readSync, statSync} from "node:fs";
import {rename, rm, stat, utimes} from "node:fs/promises";
import path from "node:path";

export type FileState = "missing" | "broken" | "usable";
/** Smaller than this is an error page or a pointer file; bigger files are renamed instead of deleted. */
const STUB_BYTES = 2 ** 20;
const HEADER_MAX = 200 * 2 ** 20;

/** The length a .safetensors file must have by its own header; undefined when the header cannot be read. */
export function safetensorsLength(file: string, size: number): number | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    const start = Buffer.alloc(8);
    if (readSync(fd, start, 0, 8, 0) !== 8) return undefined;
    const length = Number(start.readBigUInt64LE());
    if (!Number.isSafeInteger(length) || length < 2 || length > HEADER_MAX || 8 + length > size) return undefined;
    const header = Buffer.alloc(length);
    if (readSync(fd, header, 0, length, 8) !== length) return undefined;
    let end = 0;
    for (const [name, entry] of Object.entries(JSON.parse(header.toString("utf8")) as Record<string, {data_offsets?: [number, number]}>)) {
      if (name !== "__metadata__") end = Math.max(end, Number(entry.data_offsets?.[1]) || 0);
    }
    return 8 + length + end;
  } catch { return undefined; }
  finally { if (fd !== undefined) closeSync(fd); }
}

function hasGgufMark(file: string) {
  let fd: number | undefined;
  try { fd = openSync(file, "r"); const mark = Buffer.alloc(4); readSync(fd, mark, 0, 4, 0); return mark.toString("latin1") === "GGUF"; }
  catch { return false; }
  finally { if (fd !== undefined) closeSync(fd); }
}

const seen = new Map<string, {key: string; state: FileState}>();
/** What sits at `file`, given the published size. Remembered per size and date, so a check every minute reads nothing. */
export function fileState(file: string, bytes: number): FileState {
  let info: {size: number; mtimeMs: number; isFile(): boolean};
  try { info = statSync(file); } catch { return "missing"; }
  if (!info.isFile()) return "missing";
  if (info.size === bytes) return "usable";
  const key = `${info.size}:${info.mtimeMs}:${bytes}`, known = seen.get(file);
  if (known?.key === key) return known.state;
  const kind = path.extname(file).toLowerCase();
  const complete = bytes >= STUB_BYTES && info.size < Math.min(STUB_BYTES, bytes / 2) ? false
    : kind === ".safetensors" ? safetensorsLength(file, info.size) === info.size
    : kind === ".gguf" ? hasGgufMark(file) && info.size > bytes / 4
    : info.size > bytes / 2;
  const state = complete ? "usable" as const : "broken" as const;
  seen.set(file, {key, state});
  return state;
}

/** Takes a broken file out of the way before its download: an error page is deleted, a large file only renamed. */
export async function clearBroken(file: string) {
  seen.delete(file);
  if (statSync(file).size < STUB_BYTES) { await rm(file, {force: true}); return; }
  const aside = `${file}.incomplete`;
  await rm(aside, {force: true});
  await rename(file, aside);
}

type Folders = {all: (key: string) => string[]};
/** ComfyUI's list ("folder/name") without the files that are broken on this computer. ComfyUI loads the first copy in
    its folder order, so that copy decides. */
export function withoutBroken(models: string[], folders: Folders, sizes: Record<string, {bytes: number}>) {
  return models.filter(model => {
    const cut = model.indexOf("/"), folder = model.slice(0, cut), name = model.slice(cut + 1), source = sizes[name];
    if (cut < 0 || !source) return true;
    for (const root of folders.all(folder)) {
      const state = fileState(path.join(root, name), source.bytes);
      if (state !== "missing") return state === "usable";
    }
    return true;
  });
}

/** ComfyUI caches listings by directory mtime. Some Windows drives (exFAT)
 * keep the creation time even after a rename. Refresh through the model category,
 * including any parent whose new subfolder a previous scan did not see. */
export async function refreshModelFolders(file: string, name: string) {
  const parts = name.split(/[\\/]/);
  if (parts.some(part => !part || part === "." || part === "..")) return;
  let folder = path.resolve(file);
  for (const part of parts.reverse()) {
    if (path.basename(folder) !== part) return;
    folder = path.dirname(folder);
    if (folder === path.dirname(folder)) return;
    try {
      const {atime, mtimeMs} = await stat(folder);
      // FAT timestamps have two-second precision. Always cross a tick, even
      // when a second file in the same folder arrives immediately afterwards.
      const now = Date.now();
      const time = Math.floor(mtimeMs / 2000) === Math.floor(now / 2000) ? now + 2000 : now;
      await utimes(folder, atime, new Date(time));
    } catch {
      // A shared folder may allow file creation but not changing its dates.
      // Never discard a verified model or retry its download for that.
    }
  }
}
