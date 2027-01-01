/* "Try any model": the one status of each trial, its allowed transitions and where trials are kept.
   server/model-trial.ts drives the work; this file owns the state, so the catalogue (server/workflow-imports.ts) can
   read which packs are under trial without importing the routes.

   | State       | Events -> next                                                          |
   |-------------|-------------------------------------------------------------------------|
   | (none)      | try -> downloading                                                      |
   | downloading | downloaded -> setting_up; fail -> failed; stop -> failed ("Stopped")    |
   | setting_up  | ready -> testing; fail -> failed                                        |
   | testing     | passed -> trying; fail -> failed; remove -> removing (run canceled first)|
   | trying      | remove -> removing                                                      |
   | failed      | try -> downloading; remove -> removing                                  |
   | removing    | removed -> (gone); fail -> failed                                       |
   Forbidden: two trials downloading, setting up or testing at once (one job, like install); removing while downloading
   or setting up; a restart mid-download, set-up or removal ends in failed ("Stopped by a restart"), a test run keeps
   being watched. Trials are kept in one JSON file under the storage root and survive a restart. */
import {existsSync, readFileSync} from "node:fs";
import {mkdir, rename, writeFile} from "node:fs/promises";
import path from "node:path";
import {localFolder} from "./paths";

export type TrialState = "downloading" | "setting_up" | "testing" | "trying" | "failed" | "removing";
export type TrialEvent = "try" | "downloaded" | "ready" | "passed" | "fail" | "stop" | "remove" | "removed";

/** One model file of the template, with what the trial knows about it. `ours` marks a file this trial downloaded itself
 *  (it did not exist before), the only kind Remove may delete. */
export type TrialFile = {name: string; directory: string; url: string; bytes: number; done: number; path?: string; ours?: boolean;
  /** Set once our own download made the file: only such a file is ever deleted. */ written?: boolean};

/** What the API returns (contract shared with the UI). */
export type Trial = {name: string; title: string; workerId: string; state: TrialState; bytes: number; done: number;
  file?: string; packId?: string; testRunId?: string; testAssetId?: string; error?: string};

/** What is kept: the public trial plus the workspace, the files and the pack row. */
export type TrialRecord = Trial & {workspaceId: string; files: TrialFile[]; projectId?: string; updatedAt: string};

const NEXT: Record<TrialState | "none", Partial<Record<TrialEvent, TrialState | "none">>> = {
  none: {try: "downloading"},
  downloading: {downloaded: "setting_up", fail: "failed", stop: "failed"},
  setting_up: {ready: "testing", fail: "failed"},
  testing: {passed: "trying", fail: "failed", remove: "removing"},
  trying: {remove: "removing"},
  failed: {try: "downloading", remove: "removing"},
  removing: {removed: "none", fail: "failed"},
};

export class TrialTransitionError extends Error {}

/** The next state, or an error for a forbidden step. "none" means the trial is gone. */
export function nextTrialState(from: TrialState | "none", event: TrialEvent): TrialState | "none" {
  const next = NEXT[from][event];
  if (!next) throw new TrialTransitionError(`A trial that is ${from === "none" ? "not started" : from.replace("_", " ")} cannot ${event}.`);
  return next;
}

/** States that hold the one trial job; a second trial cannot start while one of these runs. */
export const BUSY_STATES: readonly TrialState[] = ["downloading", "setting_up", "testing"];
/** States in which the trial's pack is in the catalogue and goes first in its tasks. */
export const MARKED_STATES: readonly TrialState[] = ["testing", "trying"];

export function publicTrial(record: TrialRecord): Trial {
  const {name, title, workerId, state, bytes, done, file, packId, testRunId, testAssetId, error} = record;
  return {name, title, workerId, state, bytes, done, ...(file ? {file} : {}), ...(packId ? {packId} : {}), ...(testRunId ? {testRunId} : {}),
    ...(testAssetId ? {testAssetId} : {}), ...(error ? {error} : {})};
}

/** A trial left mid-work by a restart: downloads, set-ups and removals failed with a plain reason; a test run stays
 *  "testing" (the run itself survives the restart and is watched again). */
export function afterRestart(record: TrialRecord): TrialRecord {
  if (record.state === "downloading" || record.state === "setting_up" || record.state === "removing")
    return {...record, state: "failed", error: "Stopped by a restart. Try again continues where it stopped.", file: undefined};
  return record;
}

/** A file path kept before folders were checked may lie on a network share: it is forgotten, so nothing there is looked
 *  at or deleted. */
function onThisDisk(record: TrialRecord): TrialRecord {
  for (const file of record.files ?? []) if (file.path !== undefined && !localFolder(file.path)) { delete file.path; delete file.ours; delete file.written; }
  return record;
}

export class TrialStore {
  private records = new Map<string, TrialRecord>();
  private writing: Promise<void> = Promise.resolve();
  constructor(readonly file?: string) {
    if (!file || !existsSync(file)) return;
    try {
      const list = JSON.parse(readFileSync(file, "utf8")) as TrialRecord[];
      for (const record of Array.isArray(list) ? list : []) if (record?.workspaceId && record.name) this.records.set(this.key(record.workspaceId, record.name), afterRestart(onThisDisk(record)));
    } catch { /* A damaged file starts empty; downloaded files stay on disk and are found again as installed. */ }
  }
  private key(workspaceId: string, name: string) { return `${workspaceId}/${name}`; }
  get(workspaceId: string, name: string) { return this.records.get(this.key(workspaceId, name)); }
  list(workspaceId?: string) { return [...this.records.values()].filter(record => !workspaceId || record.workspaceId === workspaceId); }
  /** The trial that holds the one job, if any (any workspace: there is one GPU and one disk). */
  busy() { return this.list().find(record => BUSY_STATES.includes(record.state)); }
  /** Pack ids under trial in a workspace: the catalogue marks them `trial: true`. */
  markedPackIds(workspaceId: string) { return this.list(workspaceId).filter(record => MARKED_STATES.includes(record.state) && record.packId).map(record => record.packId!); }
  put(record: TrialRecord) { record.updatedAt = new Date().toISOString(); this.records.set(this.key(record.workspaceId, record.name), record); this.save(); return record; }
  /** Moves a trial through one event; throws for a forbidden step. Returns undefined when the trial is gone. */
  step(record: TrialRecord, event: TrialEvent, patch: Partial<TrialRecord> = {}): TrialRecord | undefined {
    const next = nextTrialState(record.state, event);
    if (next === "none") { this.records.delete(this.key(record.workspaceId, record.name)); this.save(); return undefined; }
    Object.assign(record, patch, {state: next});
    if (next !== "failed") delete record.error;
    return this.put(record);
  }
  /** Starts (or restarts) a trial: a new record, or the failed one again. */
  start(record: TrialRecord) {
    const existing = this.get(record.workspaceId, record.name);
    nextTrialState(existing?.state ?? "none", "try");
    return this.put(record);
  }
  /** Writes the file in the background, one write at a time, through a temporary file. Progress is not written per
   *  chunk: callers save on state changes, and `flushProgress` persists done counters now and then. */
  save() {
    if (!this.file) return;
    const file = this.file, data = JSON.stringify(this.list(), null, 1);
    this.writing = this.writing.then(async () => {
      await mkdir(path.dirname(file), {recursive: true});
      await writeFile(`${file}.tmp`, data);
      await rename(`${file}.tmp`, file);
    }).catch(error => console.warn(`Model trials could not be saved: ${(error as Error).message}`));
  }
  flushed() { return this.writing; }
}

/** The store the server uses; set once at start (server/model-trial.ts), read by the catalogue. */
let shared = new TrialStore();
export const trialStore = () => shared;
export function useTrialStore(store: TrialStore) { shared = store; }
