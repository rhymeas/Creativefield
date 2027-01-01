/* The downloads that are still to finish, kept in a small file so they survive closing the app.
   Written when an install starts or joins the line, removed when it finishes or the person presses Stop or Remove; a
   failed one stays and is tried again at the next start (server/install-resume.ts). Each job touches only its own
   entry. Only the tool and the ComfyUI are kept: the files and their addresses are worked out again from the tool
   list, never read back from this file. A setup file is not kept (its list would be needed). */
import {mkdirSync, readFileSync, renameSync, rmSync, writeFileSync} from "node:fs";
import path from "node:path";
import {homePath, localFolder} from "./paths";

export type PendingInstall = {capabilityId: string; workerId: string; starts: number; /** The drive the files go to. */ drive?: string};

const file = () => homePath("pending-install.json");
const is = (entry: PendingInstall, capabilityId?: string, workerId?: string) =>
  (!capabilityId || entry.capabilityId === capabilityId) && (!workerId || entry.workerId === workerId);

const BUSY = ["EPERM", "EBUSY", "EACCES"];
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? "";

/** Another program (a virus scanner, a backup) may hold the file for a moment: tried again shortly. */
function whenFree<T>(action: () => T): T {
  for (let attempt = 1; ; attempt++) {
    try { return action(); }
    catch (error) {
      if (attempt >= 8 || !BUSY.includes(codeOf(error))) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, attempt * 25);
    }
  }
}

/** The file's content; null when there is none. One that cannot be read as JSON is kept aside, never written over.
    Throws when the file is there but cannot be opened, so it is never written over either. */
function readFile(): unknown {
  let text: string;
  try { text = whenFree(() => readFileSync(file(), "utf8")); }
  catch (error) { if (codeOf(error) === "ENOENT") return null; throw error; }
  try { return JSON.parse(text); } catch {
    try { whenFree(() => renameSync(file(), `${file()}.unreadable-${Date.now()}`)); } catch { /* it stays where it is */ }
    return null;
  }
}

function load(): PendingInstall[] {
  const value = readFile() as {entries?: unknown} | null;
  const entries = (Array.isArray(value?.entries) ? value.entries : [value]) as Partial<PendingInstall>[];
  return entries.filter(entry => typeof entry?.capabilityId === "string" && typeof entry.workerId === "string")
    .map(entry => ({capabilityId: entry.capabilityId!, workerId: entry.workerId!, starts: Number.isInteger(entry.starts) ? entry.starts! : 0,
      ...(localFolder(entry.drive) ? {drive: entry.drive} : {})}));
}

/* Removals the file would not take (another program held it): never read back, and written again shortly and when the
   app closes, so a stopped download does not continue at the next start. */
const unwritten = new Set<string>();
const keyOf = (capabilityId: string, workerId: string) => `${file()}\n${capabilityId}\n${workerId}`;
/* They are also named in a small file beside the list, so they stay removed when the list is held until the app exits. */
const stoppedFile = () => `${file()}.stopped`;
const idOf = (capabilityId: string, workerId: string) => `${capabilityId}\n${workerId}`;
function stoppedIds(): string[] {
  try { const ids = JSON.parse(readFileSync(stoppedFile(), "utf8")) as unknown; return Array.isArray(ids) ? ids as string[] : []; } catch { return []; }
}
function noteStopped(edit: (ids: string[]) => string[]) {
  try {
    const ids = [...new Set(edit(stoppedIds()))];
    if (!ids.length) rmSync(stoppedFile(), {force: true});
    else { mkdirSync(path.dirname(file()), {recursive: true}); writeFileSync(stoppedFile(), JSON.stringify(ids)); }
  } catch { /* the removal is still held in memory and written again */ }
}
/** The list as read, without what was removed but could not be written out of it. */
function open(): PendingInstall[] {
  const stopped = new Set(stoppedIds());
  return load().filter(entry => !unwritten.has(keyOf(entry.capabilityId, entry.workerId)) && !stopped.has(idOf(entry.capabilityId, entry.workerId)));
}
let again: ReturnType<typeof setTimeout> | undefined;

/** Writes the removals that are still open. */
export function flushPending() {
  clearTimeout(again); again = undefined;
  if ([...unwritten].some(key => key.startsWith(`${file()}\n`))) change(entries => entries);
}

/** Every entry, oldest first. A file from before the list holds one entry. */
export function listPending(): PendingInstall[] {
  try { return open(); } catch { return []; }
}

export const readPending = (capabilityId?: string, workerId?: string) => listPending().find(entry => is(entry, capabilityId, workerId));

/** Reads the list, and writes what `edit` makes of it. A file that cannot be read or written loses only the resume,
    never the download; the list is never replaced by a guess. */
function change(edit: (entries: PendingInstall[]) => PendingInstall[] | undefined) {
  try {
    const entries = edit(open());
    if (!entries) return;
    if (!entries.length) whenFree(() => rmSync(file(), {force: true}));
    else {
      mkdirSync(path.dirname(file()), {recursive: true});
      /* Written beside it and then renamed, so closing the app mid-write never leaves half a list. */
      whenFree(() => writeFileSync(`${file()}.tmp`, JSON.stringify({entries})));
      whenFree(() => renameSync(`${file()}.tmp`, file()));
    }
    for (const key of unwritten) if (key.startsWith(`${file()}\n`)) unwritten.delete(key);
    noteStopped(() => []);
  } catch (error) {
    console.warn(`== the list of unfinished downloads was not saved: ${(error as Error).message}`);
    if (!unwritten.size) return;
    noteStopped(ids => [...ids, ...[...unwritten].filter(key => key.startsWith(`${file()}\n`)).map(key => key.slice(file().length + 1))]);
    (again ??= setTimeout(flushPending, 1000)).unref?.();
  }
}

/** Adds the entry, or replaces the one of the same tool and ComfyUI in its place. */
export function writePending(value: PendingInstall) {
  unwritten.delete(keyOf(value.capabilityId, value.workerId));
  if (stoppedIds().length) noteStopped(ids => ids.filter(id => id !== idOf(value.capabilityId, value.workerId)));
  change(entries => {
    const at = entries.findIndex(entry => is(entry, value.capabilityId, value.workerId));
    if (at < 0) entries.push(value); else entries[at] = value;
    return entries;
  });
}

export function forgetPending(capabilityId: string, workerId: string) {
  unwritten.add(keyOf(capabilityId, workerId));
  change(entries => entries);
}

/** The person asked for it again: a resume gets all its starts back. Without a ComfyUI, on every one. */
export function pressedAgain(capabilityId: string, workerId?: string) {
  change(entries => entries.some(entry => is(entry, capabilityId, workerId) && entry.starts)
    ? entries.map(entry => is(entry, capabilityId, workerId) ? {...entry, starts: 0} : entry) : undefined);
}

/* The drive each file of an unfinished install went to. It outlives the entry above: after Stop and a new start of the
   app, Install still goes on where the files are (install-place.ts). Gone once the install finished. */
const drivesFile = () => homePath("install-drives.json");
type Drives = Record<string, Record<string, string>>;
function allDrives(): Drives {
  try {
    const value = JSON.parse(readFileSync(drivesFile(), "utf8")) as Drives | null;
    if (!value || typeof value !== "object") return {};
    /* Only drives of this computer: an older file may name a network share. */
    return Object.fromEntries(Object.entries(value).map(([id, each]) => [id, Object.fromEntries(Object.entries(each ?? {}).filter(([, drive]) => localFolder(drive)))]));
  } catch { return {}; }
}
export const readDrives = (capabilityId: string, workerId: string) => allDrives()[idOf(capabilityId, workerId)] ?? {};

/** `each`: file name to drive, added to what is kept; null forgets the install. */
export function keepDrives(capabilityId: string, workerId: string, each: Record<string, string> | null) {
  const all = allDrives(), id = idOf(capabilityId, workerId);
  if (each ? !Object.keys(each).length : !all[id]) return;
  if (each) all[id] = {...all[id], ...each}; else delete all[id];
  try {
    mkdirSync(path.dirname(drivesFile()), {recursive: true});
    whenFree(() => writeFileSync(drivesFile(), JSON.stringify(all)));
  } catch (error) { console.warn(`== the drive of an unfinished download was not saved: ${(error as Error).message}`); }
}
