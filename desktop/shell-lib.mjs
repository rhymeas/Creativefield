// File helpers of the desktop shell, kept free of Electron so they can be tested (test/desktop-shell.test.ts).
import { cpSync, createWriteStream, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CARRIED_OVER, compareVersionKeys, versionKey } from "../scripts/app-paths.mjs";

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
  if (state === "quitting" || state === "stopped" || state === "failed" || !busy) return undefined;
  return { message: "Setup is still running", detail: "If you close now, it carries on the next time you open CreativeField.", buttons: ["Keep it open", "Close, it carries on next time"] };
}
/** A page holding work that only it has asks to stay: said out loud, never a silent block. */
export function unsavedQuestion({ state }) {
  if (state === "quitting" || state === "stopped") return undefined;
  return { message: "Some work is not saved yet", detail: "It is only in this window.", buttons: ["Stay", "Close anyway"] };
}

/** The new start's address on the page the person was on. The port can differ after a restart. */
export function returnAddress(readyUrl, lastUrl) {
  if (!lastUrl) return readyUrl;
  const last = new URL(lastUrl);
  return new URL(`${last.pathname}${last.search}${last.hash}`, readyUrl).href;
}

/** Opens the app log for appending; a log past 5 MB becomes app.log.1 first, so one earlier log is kept. */
export function openLog(directory, name) {
  mkdirSync(directory, { recursive: true });
  const file = path.join(directory, name);
  try { if (statSync(file).size > LOG_LIMIT_BYTES) renameSync(file, `${file}.1`); } catch { /* no log yet */ }
  return createWriteStream(file, { flags: "a" });
}

/** Copies the previous version's settings into the new version's folder. The source is never changed. */
export function carryOver(from, to) {
  mkdirSync(to, { recursive: true });
  const copied = [];
  // Settings or a database already there, or not readable enough to tell: nothing is copied over them.
  const there = (file) => { try { lstatSync(file); return true; } catch (error) { return error.code !== "ENOENT"; } };
  if (there(path.join(to, "app.env")) || there(path.join(to, "postgres"))) return copied;
  for (const name of CARRIED_OVER) {
    const source = path.join(from, name);
    if (!existsSync(source)) continue;
    // A stale lock file would make the copied database look as if it were running.
    cpSync(source, path.join(to, name), { recursive: true, filter: (entry) => path.basename(entry) !== "postmaster.pid" });
    copied.push(name);
  }
  return copied;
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

/* The shell's own settings (for now only the update channel), one file per installation beside versions.json,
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
