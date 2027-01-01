// Going back to the previous engine runtime (,): safe rollback, like a version switch in a
// desktop app. The previous runtime is kept by every install (pointer.ts); this swaps it with the active one.
//
// States:   idle --rollback--> stopping --> switching --> starting --> checking --passed--> done
//           stopping      --engine not started by this app--> refused (nothing changed)
//           checking      --failed--> restoring (stop it, engine.json back, start the runtime that worked) --> checking it
//             restored check passed --> failed ("stayed on the one that works"); the broken runtime is deleted and
//                                       engine.json keeps only the working one ({active}, no previous)
//             restored check failed --> failed ("did not start again either"); nothing deleted, engine.json as before
//                                       the switch (the cause may be the computer, not the runtime); no further attempt
//             restored files missing --> failed ("install again")
//           idle          --no previous runtime--> refused
// Update:   install passed --> (engine started by this app) stopping .. checking as above, a failed check restores the
//           previous runtime; (started outside the app) restartNeeded = true, engine left running; (not running) nothing.
// Events:   rollback (one at a time), install running (refused), check passed, check failed, restored check passed/failed.
// Forbidden: two rollbacks at once; a rollback while an install runs; a pointer where active === previous;
//   leaving engine.json swapped after a failed check; stopping an engine this app did not start; a second restore
//   attempt; offering a runtime as `previous` after it failed its check.
// The update offer (pointer.ts updateOffer) is left out while the manifest's engine is already the previous runtime:
//   going back covers it without a download.
// Every end state carries one plain sentence (`rollbackState()`), shown by the engine status route.
import {existsSync, readFileSync, statSync, writeFileSync} from "node:fs";
import path from "node:path";
import {launchInstall, type ComfyInstall} from "../comfy-install";
import {engineRoot, homeDir, logsDir as logsFolder} from "../paths";
import {engineFromFolder, hasRecord, lookUp, ownedEngine, type Look} from "../../scripts/engine-owner.mjs";
import {stopGracefully} from "../worker-restart";
import {engineArgs, enginePaths, readPointer, removeQuietly} from "./install";
import {dropBroken, swapped, type Pointer} from "./pointer";
import {systemStats} from "../../scripts/comfy-system-stats.mjs";

export type RollbackState =
  | {state: "working"; step: "stopping" | "switching" | "starting" | "checking" | "restoring"}
  | {state: "done"; engine: string}
  | {state: "failed"; reason: string};

/** The parts that touch the computer, swappable in tests. */
export type RollbackParts = {
  /** The engine answers at this address right now. */
  answers: (origin: string) => Promise<boolean>;
  /** Stops the engine at this address (graceful first). Throws a sentence when it cannot. */
  stop: (origin: string) => Promise<void>;
  start: (install: ComfyInstall, origin: string) => void;
  /** Waits for the started engine; resolves with a plain reason when it is not healthy, undefined when it is. */
  check: (origin: string, install: ComfyInstall) => Promise<string | undefined>;
  startedByApp: (origin: string) => boolean | Promise<boolean>;
};

export type RollbackInput = {root: string; origin: string; log: (line: string) => void; onState?: (state: RollbackState) => void};

export const NOTHING_TO_GO_BACK_TO = "There is no other engine version to go back to.";
const WAIT_MS = 180_000;
/** A reason inside a sentence: no trailing full stop. */
const plain = (reason: string) => reason.replace(/[.\s]+$/, "");

let current: RollbackState | undefined;
let busy = false;
let restartNeeded = false;
/** True when an update was installed but the engine running now (started outside this app) still uses the old runtime. */
export const engineRestartNeeded = () => restartNeeded;
export const rollbackState = () => current;
export const rollbackRunning = () => busy;

/** The runtime `engine` of this engine folder as an install the Start path can run; undefined when its files are gone. */
export function installOf(root: string, engine: string): Extract<ComfyInstall, {kind: "portable"}> | undefined {
  const paths = enginePaths(root, engine), home = path.join(paths.runtime, "ComfyUI");
  return existsSync(path.join(home, "main.py")) && existsSync(paths.python(paths.runtime))
    ? {kind: "portable", home, python: paths.python(paths.runtime), main: path.join(home, "main.py"), args: engineArgs(root, home)} : undefined;
}

const writePointer = (file: string, pointer: Pointer) => writeFileSync(file, JSON.stringify(pointer, null, 2));

/** True when the previous runtime exists on disk and differs from the active one. */
export function canGoBack(root: string): string | undefined {
  const pointer = swapped(readPointer(enginePaths(root, "").state));
  return pointer && installOf(root, pointer.active!) ? pointer.active : undefined;
}

/** Switches back to the previous runtime. Resolves with the new active id; throws a sentence a person can act on.
 *  When the old runtime does not start healthy, the pointer is put back and the runtime that was active starts again. */
export async function rollbackEngine({root, origin, log, onState}: RollbackInput, parts: RollbackParts = LIVE): Promise<string> {
  const before = readPointer(enginePaths(root, "").state), target = swapped(before);
  if (!target) throw new Error(NOTHING_TO_GO_BACK_TO);
  if (!installOf(root, target.active!)) throw new Error("The other engine version is no longer on this computer, so there is nothing to go back to.");
  return switchEngine({root, origin, log, onState}, parts, {write: target, restore: before, what: "go back"});
}

/** After an update install passed its check (engine.json already names the new runtime): the running engine moves to it.
 *  Started by this app: stop it, start the new runtime, check it; when the check fails, the previous runtime is active
 *  again and restarted. Started outside the app: left running, `restartNeeded` says it still runs the old runtime.
 *  Not running at all: nothing to switch (the first-setup chain starts the new active runtime). Resolves with the active id. */
export async function switchAfterUpdate({root, origin, log, onState}: RollbackInput, parts: RollbackParts = LIVE): Promise<string | undefined> {
  const now = readPointer(enginePaths(root, "").state), back = swapped(now);
  if (!now.active || !back) return undefined;
  if (!await parts.answers(origin)) return undefined;
  if (!await parts.startedByApp(origin)) { restartNeeded = true; return undefined; }
  return switchEngine({root, origin, log, onState}, parts, {write: now, restore: back, what: "update"});
}

/** The shared switch: stop, write `write`, start its active runtime, check; on a failed check write `restore` and start that. */
async function switchEngine({root, origin, log, onState}: RollbackInput, parts: RollbackParts, {write, restore, what}: {write: Pointer; restore: Pointer; what: "go back" | "update"}): Promise<string> {
  if (busy) throw new Error("The engine is already being switched.");
  const file = enginePaths(root, "").state, install = installOf(root, write.active!);
  if (!install) throw new Error("The other engine version is no longer on this computer.");
  busy = true;
  const at = (next: RollbackState) => { current = next; onState?.(next); };
  try {
    at({state: "working", step: "stopping"});
    if (await parts.answers(origin)) {
      if (!await parts.startedByApp(origin)) throw new Error("The engine was started outside CreativeField. Close it first, then go back again.");
      await parts.stop(origin);
    }
    at({state: "working", step: "switching"});
    writePointer(file, write);
    log(`== switch to ${write.active} (${what})`);
    at({state: "working", step: "starting"});
    let reason: string | undefined;
    try {
      parts.start(install, origin);
      at({state: "working", step: "checking"});
      reason = await parts.check(origin, install);
    } catch (error) { reason = (error as Error).message; }
    if (!reason) { restartNeeded = false; at({state: "done", engine: write.active!}); return write.active!; }

    // The runtime is not healthy: the one that worked goes back, gets the same check, and the broken one is removed.
    log(`== switch failed: ${reason}`);
    at({state: "working", step: "restoring"});
    try { await parts.stop(origin); } catch { /* it may not have started at all */ }
    writePointer(file, restore);
    const broken = write.active!, working = restore.active!, restored = installOf(root, working);
    const why = `The other engine version did not start properly (${plain(reason)})`;
    let again: string | undefined;
    if (restored) {
      try { parts.start(restored, origin); again = await parts.check(origin, restored); }
      catch (error) { again = (error as Error).message; }
    }
    let failed: string;
    if (!restored) failed = `${why}, and the one that worked before is no longer on this computer. Install the engine again from the setup dialog.`;
    else if (again) failed = `${why}, and the one that worked before did not start again either (${plain(again)}). Start the engine again from the setup dialog; if that fails too, restart the computer.`;
    else {
      // Back on the working runtime: the broken one is deleted and never offered again (an update may download it fresh).
      writePointer(file, dropBroken(restore));
      await removeQuietly(enginePaths(root, broken).runtime, log);
      log(`== back on ${working}; removed ${broken}`);
      failed = `${why}, so CreativeField stayed on the one that works.`;
    }
    if (again) log(`== restore failed: ${again}`);
    at({state: "failed", reason: failed});
    throw new Error(failed);
  } catch (error) {
    if (current?.state === "working") at({state: "failed", reason: (error as Error).message});
    throw error;
  } finally { busy = false; }
}

/** Add-ons that failed to load in the part of the worker log written after byte `from`. The offset is in bytes (a
 *  file size), so the log is cut as bytes: cutting the decoded text at that number skipped new lines whenever older
 *  lines held non-ASCII characters (a user folder with a non-ASCII name like Zoë appears in every start). A log that shrank
 *  (started over) is read from its beginning. */
export function importFailuresSince(logFile: string | undefined, from: number): string[] {
  if (!logFile || !existsSync(logFile)) return [];
  const bytes = readFileSync(logFile);
  const fresh = bytes.subarray(from <= bytes.length ? from : 0).toString("utf8");
  return [...fresh.matchAll(/\(IMPORT FAILED\):\s*(.+)$/gm)].map(match => path.basename(match[1].trim()));
}

/** Ready when ComfyUI lists more than 100 nodes and no add-on failed to load (same rule as the install check). */
async function liveCheck(origin: string, install: ComfyInstall): Promise<string | undefined> {
  const port = new URL(origin).port || "8188", logFile = (() => { try { return path.join(logsFolder(), `comfy-${port}.log`); } catch { return undefined; } })();
  const from = (() => { try { return logFile ? statSync(logFile).size : 0; } catch { return 0; } })();
  const until = Date.now() + WAIT_MS;
  while (Date.now() < until) {
    try {
      const response = await fetch(`${origin}/object_info`, {signal: AbortSignal.timeout(5000)});
      if (response.ok && Object.keys(await response.json() as object).length > 100) {
        const bad = importFailuresSince(logFile, from);
        return bad.length ? `these add-ons did not load: ${bad.join(", ")}` : undefined;
      }
    } catch { /* not up yet */ }
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
  return install.kind === "portable" ? "it did not answer within 3 minutes" : "it did not answer";
}

/** The process of the engine this app may stop: proven by its record. An engine an earlier version started has none
 *  and counts only when it runs from our own engine folder. The address alone proves nothing. */
export async function engineProcess(origin: string, home = homeDir(), folder = engineRoot(), look: Look = lookUp): Promise<number | undefined> {
  return (hasRecord(home, origin) ? ownedEngine(home, origin, look) : engineFromFolder(origin, folder, look)).catch(() => undefined);
}

const answers = async (origin: string) => { try { return (await systemStats(origin, url => fetch(url, {signal: AbortSignal.timeout(2000)}))).ok; } catch { return false; } };

/** Stops only a proven engine; one that answers and is not proven stays, and the switch says so. */
export async function stopEngine(origin: string, deps: {find?: (origin: string) => Promise<number | undefined>; stop?: typeof stopGracefully; answers?: (origin: string) => Promise<boolean>} = {}) {
  const pid = await (deps.find ?? engineProcess)(origin);
  if (pid) await (deps.stop ?? stopGracefully)(origin, pid);
  else if (await (deps.answers ?? answers)(origin)) throw new Error("The engine was started outside CreativeField. Close it first, then go back again.");
}

const LIVE: RollbackParts = {
  answers,
  stop: async origin => {
    if (process.platform !== "win32") throw new Error("Stop the engine yourself on this system, then go back again.");
    await stopEngine(origin);
  },
  start: launchInstall,
  check: liveCheck,
  startedByApp: async origin => !!await engineProcess(origin),
};
