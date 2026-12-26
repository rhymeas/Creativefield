/* Is there room for a download? (masterplan "Seamless install", Layer 4.) Only what is still to come counts: a
   finished file needs nothing, a .part already holds its bytes on the disk. Each drive needs that plus 5 GB to spare.
   When a drive is too full, the sentence names it and, if another local drive has room, that drive too; the drive
   scan is the one of the welcome screen (server/engine/hardware.ts). */
import {mkdir, stat, statfs} from "node:fs/promises";
import path from "node:path";
import {fileState} from "./model-files";
import {fitsOn, scanHardwareCached, type Drive} from "./engine/hardware";

export const DISK_SPARE_BYTES = 5e9;

/** What a file still has to bring: nothing once it is there, the rest after what its .part already holds. */
export async function stillToDownload(bytes: number, dest: string) {
  if (fileState(dest, bytes) === "usable") return 0;
  const have = await stat(`${dest}.part`).then(info => info.size, () => 0);
  return Math.max(0, bytes - Math.min(have, bytes));
}

const letter = (folder: string) => /^([A-Za-z]):/.exec(folder)?.[1]?.toUpperCase();
/** "3.1 GB" below 100 GB, "420 GB" above. */
export const roomGb = (bytes: number) => { const value = bytes / 1e9; return `${value >= 100 ? Math.round(value) : value.toFixed(1)} GB`; };

/** The refusal, in words a person without a technical background reads at once. */
export function roomSentence(input: {drive?: string; free: number; need: number; other?: {drive: string; free: number}}) {
  const here = input.drive ? `Drive ${input.drive}` : "This computer's disk";
  const clear = input.drive ? `Free some space on drive ${input.drive}, then try again.` : "Free some space, then try again.";
  const other = input.other ? ` Drive ${input.other.drive} has ${roomGb(input.other.free)} free, if you would rather keep the models there.` : "";
  return `${here} has ${roomGb(input.free)} free, and this needs ${roomGb(input.need)} plus some room to spare. ${clear}${other}`;
}

type RoomOptions = {freeAt?: (folder: string) => Promise<number>; scan?: () => Promise<Drive[]>};
const freeSpace = async (folder: string) => { await mkdir(folder, {recursive: true}); const disk = await statfs(folder); return disk.bavail * disk.bsize; };

/** The sentence for the first drive without room for its files, or undefined when everything fits. */
export async function roomProblem(targets: Map<{bytes: number; temporary?: boolean; keeps?: number}, string>, options: RoomOptions = {}) {
  const freeAt = options.freeAt ?? freeSpace;
  const scan = options.scan ?? (async () => (await scanHardwareCached()).drives);
  const drives = new Map<string, {folder: string; need: number; extraPeak: number}>();
  for (const [item, dest] of targets) {
    const key = letter(path.resolve(dest)) ?? "";
    const group = drives.get(key) ?? {folder: path.dirname(dest), need: 0, extraPeak: 0};
    const missing = await stillToDownload(item.bytes, dest);
    group.need += missing;
    /* A temporary original is converted on disk before it is deleted: reserve at least the 0.65x slim-build peak. */
    if (item.temporary) {
      const copyPeak = Math.max(item.keeps && item.keeps > 0 ? item.keeps : 0, Math.ceil(item.bytes * 0.65));
      if (copyPeak > 0) group.extraPeak = Math.max(group.extraPeak, copyPeak);
    }
    drives.set(key, group);
  }
  for (const [key, {folder, need, extraPeak}] of drives) {
    const required = need + extraPeak;
    if (!required) continue;
    const free = await freeAt(folder);
    if (free >= required + DISK_SPARE_BYTES) continue;
    const roomy = (await scan().catch(() => [] as Drive[])).filter(found => letter(found.path) && letter(found.path) !== key && fitsOn(found, required))
      .sort((a, b) => b.freeGb - a.freeGb)[0];
    return roomSentence({drive: key ? `${key}:` : undefined, free, need: required, other: roomy ? {drive: `${letter(roomy.path)}:`, free: roomy.freeGb * 1024 ** 3} : undefined});
  }
  return undefined;
}
