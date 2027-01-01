// File helpers of the desktop shell, kept free of Electron so they can be tested (test/desktop-shell.test.ts).
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { cp, realpath, rename } from "node:fs/promises";
import path from "node:path";
import { CARRIED_OVER, compareVersionKeys, versionKey } from "../scripts/app-paths.mjs";
import { carriesDatabase } from "../scripts/database-folder.mjs";
import { removeTree } from "../scripts/remove-folder.mjs";

/** How long a clean stop may take before the shell stops waiting. */
export const QUIT_LIMIT_MS = 40_000;
const LOG_LIMIT_BYTES = 5 * 1024 * 1024;

/** What an exit of the background program means: "exit" closes the app (Quit, update, shutdown), "failed" is a start
 *  that did not work, "stopped" is the app dying under the person. `closing`: the program said Quit was chosen. */
export function afterServerExit({ state, code, closing }) {
  if (state === "quitting") return "exit";
  if (state === "ready") return closing || code === 0 ? "exit" : "stopped";
  return "failed";
}

/** What closing the window asks, if anything. Never when the app is being quit (tray, system shutdown) or has
 *  nothing left to keep it for; otherwise at once, so a press on X always shows something. */
export function closeQuestion({ state, busy }) {
  if (state === "quitting" || state === "updating" || state === "stopped" || state === "failed" || !busy) return undefined;
  return { message: "Setup is still running", detail: "If you close now, it carries on the next time you open CreativeField.", buttons: ["Keep it open", "Close, it carries on next time"] };
}
/** A page holding work that only it has asks to stay: said out loud, never a silent block. */
export function unsavedQuestion({ state }) {
  if (state === "quitting" || state === "updating" || state === "stopped") return undefined;
  return { message: "Some work is not saved yet", detail: "It is only in this window.", buttons: ["Stay", "Close anyway"] };
}

/** The new start's address on the page the person was on. The port can differ after a restart. */
export function returnAddress(readyUrl, lastUrl) {
  if (!lastUrl) return readyUrl;
  const last = new URL(lastUrl);
  return new URL(`${last.pathname}${last.search}${last.hash}`, readyUrl).href;
}

/** The app log for appending. A log past the limit becomes app.log.1, at the start and while the app runs, so it and
 *  one earlier log are all there is (rotating while running follows T3 Code, MIT, github.com/pingdotgg/t3code). Each
 *  line is written at once; a log that cannot be written is dropped, never an error. */
export function openLog(directory, name, limit = LOG_LIMIT_BYTES) {
  mkdirSync(directory, { recursive: true });
  const file = path.join(directory, name);
  let size = 0, open = true;
  try { size = statSync(file).size; } catch { /* no log yet */ }
  const rotate = () => {
    // An app still closing writes the same log: if it has just rotated, its earlier log is not overwritten.
    try { size = statSync(file).size; } catch { size = 0; }
    if (size <= limit / 2) return;
    // Held by another program: kept and appended to; tried again after the next `limit` bytes.
    try { renameSync(file, `${file}.1`); } catch { /* see above */ }
    size = 0;
  };
  if (size > limit) rotate();
  return {
    write(chunk) {
      if (!open) return;
      const bytes = Buffer.from(chunk);
      if (size && size + bytes.length > limit) rotate();
      try { appendFileSync(file, bytes); size += bytes.length; } catch { /* a full drive: the app goes on */ }
    },
    end() { open = false; },
  };
}

// Settings or a database already there, or not readable enough to tell: nothing is copied over them.
const there = (file) => { try { lstatSync(file); return true; } catch (error) { return error.code !== "ENOENT"; } };
/* Removing goes through removeTree and copying through the async cp: the program that ships follows links in their
   synchronous twins (scripts/remove-folder.mjs). */
const fileSteps = { copy: cp, rename, remove: removeTree };
const part = (to, name) => path.join(to, `${name}.copying`);
const removeParts = async (to, io) => { for (const name of CARRIED_OVER) await io.remove(part(to, name)); };
const isLink = (file) => lstatSync(file).isSymbolicLink();
const holdsLink = (folder) => readdirSync(folder, { withFileTypes: true })
  .some((entry) => entry.isSymbolicLink() || (entry.isDirectory() && holdsLink(path.join(folder, entry.name))));

/** A carry-over cut off between the database getting its name and app.env getting its own: only a complete copy is
 *  ever renamed, so app.env is renamed now. Without this the database would be there without its password. */
export async function finishCarryOver(to, io = fileSteps) {
  const settings = path.join(to, "app.env");
  if (there(settings) || !there(path.join(to, "postgres")) || !there(part(to, "app.env"))) return false;
  await io.rename(part(to, "app.env"), settings);
  try { await removeParts(to, io); } catch { /* leftovers only */ }
  return true;
}

/** Copies the previous version's settings into the new version's folder. The source is never changed. What is a link
 *  (a database moved to another drive) is copied as what it leads to, so two versions never share it; a link inside
 *  is not followed. */
export async function carryOver(from, to, io = fileSteps) {
  mkdirSync(to, { recursive: true });
  const copied = [];
  if (there(path.join(to, "app.env")) || there(path.join(to, "postgres"))) return copied;
  // Read before anything is copied: a database that cannot be read stops here (scripts/database-folder.mjs).
  const database = carriesDatabase(from);
  if (database && !there(path.join(from, "app.env")))
    throw new Error(`The database is there, but its settings file app.env is missing, so it cannot be opened. Nothing was copied. Restore app.env in ${from} from a backup, or start fresh.`);
  // Parts of the database moved elsewhere would be shared or left behind: neither is a copy.
  if (database && holdsLink(await realpath(path.join(from, "postgres"))))
    throw new Error(`Parts of the database in ${path.join(from, "postgres")} are links to another place, so it cannot be copied. Nothing was copied.`);
  const renamed = [];
  try {
    for (const name of CARRIED_OVER) {
      if (name === "postgres" && !database) continue;
      if (!existsSync(path.join(from, name))) continue;
      const source = await realpath(path.join(from, name));
      await io.remove(part(to, name));
      // A stale lock file would make the copied database look as if it were running.
      await io.copy(source, part(to, name), { recursive: true, filter: (entry) => path.basename(entry) !== "postmaster.pid" && !isLink(entry) });
      copied.push(name);
    }
    // Only a complete copy gets its real name. app.env comes last: it is what says that this version has settings.
    for (const name of [...copied].reverse()) if (!there(path.join(to, name))) { await io.rename(part(to, name), path.join(to, name)); renamed.push(name); }
  } catch (error) {
    // Back to nothing, so the next start asks again. The database goes back first; while that does not work, the
    // copies stay and finishCarryOver completes them.
    try {
      for (const name of [...renamed.filter((done) => done === "postgres"), ...renamed.filter((done) => done !== "postgres")]) await io.rename(path.join(to, name), part(to, name));
      await removeParts(to, io);
    } catch { /* the next start finishes or copies anew */ }
    throw error;
  }
  try { await removeParts(to, io); } catch { /* leftovers only */ }
  return copied;
}

/** What is said when the carry-over failed. Starting fresh is offered only while no copied database is in the way. */
export function carryFailure(earlier, error, to) {
  const version = earlier ? `version ${earlier}` : "the earlier version";
  return {
    type: "error", title: "CreativeField", message: `Your settings from ${version} could not be copied`,
    detail: `${error.message}\n\n${version[0].toUpperCase()}${version.slice(1)} still has everything. Open CreativeField again to retry.`,
    buttons: there(path.join(to, "postgres")) ? ["Close"] : ["Close", "Start fresh"], defaultId: 0, cancelId: 0,
  };
}

/** A folder a settings file names (`key`): a plain one on this computer, never a network or device path. A file
 *  written before that was checked may hold one, and looking at it would sign in to that host. The rule is a copy of
 *  server/paths.ts localPath (the shell cannot import it); test/fixtures/stored-paths.json runs against both. */
export function storedFolder(file, key) {
  try {
    const folder = JSON.parse(readFileSync(file, "utf8"))[key];
    return typeof folder === "string" && !/["\x00-\x1f\x7f\u0085\u2028\u2029]/.test(folder)
      && (process.platform === "win32" ? /^[a-z]:[\\/]/i : /^\/(?!\/)/).test(folder)
      && !folder.split(/[\\/]/).some(part => /^\.\.[. ]*$/.test(part)) ? folder : undefined;
  } catch { return undefined; }
}

const versionsFile = (base) => path.join(base, "versions.json");
function readVersions(base) {
  try { const list = JSON.parse(readFileSync(versionsFile(base), "utf8")); return Array.isArray(list) ? list.filter((entry) => typeof entry?.version === "string") : []; }
  catch { return []; }
}

/** Remembers that this exact version ran here, newest last; "go back" needs the full number, not just the folder. */
export function noteVersion(base, version, now = Date.now()) {
  mkdirSync(base, { recursive: true });
  const list = readVersions(base).filter((entry) => entry.version !== version);
  list.push({ version, at: now });
  writeFileSync(versionsFile(base), JSON.stringify(list.slice(-20), null, 2));
}

/* The shell's own settings (the update channel and the last restart to update), one file per installation beside versions.json,
   so every version installed here shares them. */
const shellSettingsFile = (base) => path.join(base, "shell.json");
export function readShellSettings(base) {
  try { const value = JSON.parse(readFileSync(shellSettingsFile(base), "utf8")); return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
  catch { return {}; }
}
export function writeShellSettings(base, patch) {
  mkdirSync(base, { recursive: true });
  const next = { ...readShellSettings(base), ...patch };
  writeFileSync(shellSettingsFile(base), JSON.stringify(next, null, 2));
  return next;
}

/** The most recently used version with an earlier settings folder than the current one, or undefined. */
export function lastOtherVersion(base, version) {
  const current = versionKey(version);
  return readVersions(base)
    .filter((entry) => { try { return compareVersionKeys(versionKey(entry.version), current) < 0; } catch { return false; } })
    .sort((a, b) => a.at - b.at)
    .at(-1)?.version;
}
