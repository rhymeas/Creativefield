/* A tool download that was still running when the app closed continues at the next start. The setup
   tells a newcomer "you can close this window"; one who quits the whole app mid-download must come back to a tool
   that finishes by itself, not to a half-installed one.

     none --download starts--> pending (server/pending-install.ts)
     pending --finished | Stop--> none          pending --failed--> pending (tried again at the next start)
     Every entry of the list is resumed in its order; each counts its own starts, and waits its turn like any install.
     pending --app start--> resuming: start that ComfyUI if it is remembered, ask what it has, download the rest
                            (.part files resume where they stopped)
     resuming --no answer in 3 min--> pending (next start)      --3rd start without finishing--> none
   Every outcome is one line in the server log. */
import type {Pool} from "pg";
import type {CapabilityBundle} from "../src/capabilities/types";
import {launchInstall, savedInstall} from "./comfy-install";
import {LaunchRefused} from "./engine/extra-models";
import {FILM_STUDIO, filmStudioStatus, startFilmStudioInstall} from "./film-studio-install";
import {beginSetupResume, resumeFirstSetup} from "./engine/first-setup";
import {FILM_DEMO, loadFilmDemos, startFilmDemo} from "./film-demos";
import {alreadyAsked, inTurn, OFFLINE, REMOVED_WORKER} from "./install-queue";
import {beginInstall, installPlan, LOOPBACK_HOSTS, noteFailedInstall, toolNodes} from "./model-install";
import {topUpOptionalFiles} from "./optional-topup";
import {forgetPending, listPending, readPending, writePending, type PendingInstall} from "./pending-install";
import {probeWorker} from "./workers";
import {systemStats} from "../scripts/comfy-system-stats.mjs";

/** Starts a resume may take before the download is given up (a source or disk that fails every time). */
export const MAX_RESUME_STARTS = 3;
const START_WAIT_MS = 180_000;
export const GAVE_UP = "The download did not finish after three tries, so it no longer continues by itself. Press Try again.";

const LIVE = {
  answers: async (origin: string) => {
    try { return (await systemStats(origin, url => fetch(url, {signal: AbortSignal.timeout(2000)}))).ok; } catch { return false; }
  },
  saved: savedInstall, launch: launchInstall, probe: probeWorker, begin: beginInstall,
  /* The Film Studio installs its own way; false when its editor is there already. */
  film: async (pool: Pool, workspaceId: string) => {
    if ((await filmStudioStatus(pool, workspaceId, true)).state === "ready") return false;
    await startFilmStudioInstall(pool, workspaceId);
    return true;
  },
  /* An example film project; false when it is there already. */
  demos: () => loadFilmDemos(),
  demo: async (pool: Pool, workspaceId: string, demoId: string, workerId: string) => await startFilmDemo({pool, workspaceId, demoId, workerId}) !== "ready",
  pause: (ms: number) => new Promise(resolve => setTimeout(resolve, ms)),
};
export type ResumeParts = typeof LIVE;
export type ResumeOutcome = "none" | "resumed" | "complete" | "gone" | "gave-up" | "waiting";

type Input = {pool: Pool; catalogue: CapabilityBundle[]; log: (line: string) => void};

export async function resumePendingInstall(input: Input, parts: ResumeParts = LIVE): Promise<ResumeOutcome> {
  const turns: Promise<ResumeOutcome>[] = [], silent = new Set<string>();
  const failed = (pending: PendingInstall) => (error: Error): ResumeOutcome => {
    input.log(`== download of ${pending.capabilityId} waits: ${error.message}; tried again at the next start`);
    return "waiting";
  };
  /* The entries of one ComfyUI are prepared one after the other, so they join the line in their order; one that does
     not answer holds up only its own. */
  const chains = new Map<string, Promise<unknown>>();
  for (const pending of listPending()) {
    const prepared = (chains.get(pending.workerId) ?? Promise.resolve()).then(() => prepare(pending, input, parts, silent).catch(failed(pending)));
    chains.set(pending.workerId, prepared);
    turns.push(prepared.then(found => typeof found === "string" ? found : found().catch(failed(pending))));
  }
  const outcomes = await Promise.all(turns);
  return outcomes.includes("resumed") ? "resumed" : outcomes.at(-1) ?? "none";
}

/** Checks one entry and reaches its ComfyUI: the outcome, or what joins the line. */
async function prepare(listed: PendingInstall, {pool, catalogue, log}: Input, parts: ResumeParts, silent: Set<string>): Promise<ResumeOutcome | (() => Promise<ResumeOutcome>)> {
  const {capabilityId, workerId} = listed;
  /* Read again: since the app started, the person may have pressed (all starts back) or taken it away. */
  const pending = readPending(capabilityId, workerId);
  if (!pending) return "none";
  const forget = () => forgetPending(capabilityId, workerId);
  const count = () => { const now = readPending(capabilityId, workerId) ?? pending; writePending({...now, starts: now.starts + 1}); };
  const couldNot = (title: string, error: Error) => noteFailedInstall({capabilityId, workerId, title, drive: pending.drive}, error.message, true);
  /* The person may have acted while this was prepared: Stop or Remove took the entry away, or their own press does it. */
  const taken = (): ResumeOutcome | undefined => !readPending(capabilityId, workerId) ? "none"
    : alreadyAsked({capabilityId, workerId, title: bundle?.manifest.title ?? "", items: []}) ? "resumed" : undefined;
  const find = async () => {
    const worker = (await pool.query("SELECT * FROM workers WHERE id=$1", [workerId])).rows[0];
    return worker && worker.kind !== "cloud" && LOOPBACK_HOSTS.has(new URL(worker.origin).hostname) ? worker : undefined;
  };
  const worker = await find();
  const bundle = catalogue.find(found => found.manifest.id === capabilityId);
  const demo = capabilityId.startsWith(FILM_DEMO) ? parts.demos().find(found => FILM_DEMO + found.id === capabilityId) : undefined;
  if (!worker || (!bundle && !demo && capabilityId !== FILM_STUDIO)) {
    forget();
    log(`== download of ${capabilityId} not resumed: its ComfyUI or tool no longer exists`);
    return "gone";
  }
  const title = bundle?.manifest.title ?? demo?.title ?? "Film Studio";
  if (pending.starts >= MAX_RESUME_STARTS) {
    const skip = taken();
    if (skip) return skip;
    forget();
    couldNot(title, new Error(GAVE_UP));
    log(`== download of ${capabilityId} given up after ${pending.starts} starts; Install on the tool starts it again`);
    return "gave-up";
  }
  if (!silent.has(worker.origin) && !await parts.answers(worker.origin)) {
    const saved = parts.saved(worker.origin);
    try {
      if (saved) parts.launch(saved.install, worker.origin);
    } catch (error) {
      /* This app may not start it by itself: the person reads why, and the download waits for the next start. */
      if (!(error instanceof LaunchRefused)) throw error;
      const skip = taken();
      if (skip) return skip;
      count();
      couldNot(title, error);
      log(`== download of ${capabilityId} waits: ${error.message}`);
      return "waiting";
    }
    const until = Date.now() + START_WAIT_MS;
    while (!await parts.answers(worker.origin)) {
      if (Date.now() > until) { silent.add(worker.origin); break; }
      await parts.pause(3000);
    }
  }
  if (silent.has(worker.origin)) {
    const skip = taken();
    if (skip) return skip;
    count();
    couldNot(title, new Error(OFFLINE));
    log(`== download of ${capabilityId} waits: ${worker.origin} did not answer; tried again at the next start`);
    return "waiting";
  }
  if (!bundle) return async () => {
    const skip = taken();
    if (skip) return skip;
    count();
    const start = demo ? parts.demo(pool, worker.workspace_id, demo.id, workerId) : parts.film(pool, worker.workspace_id);
    const started = await start.catch(error => { couldNot(title, error as Error); throw error; });
    if (!started) { forget(); return "complete"; }
    log(demo ? `== download of ${capabilityId} resumed` : "== install of the Film Studio resumed");
    return "resumed";
  };
  const read = async (at: typeof worker) => installPlan(bundle, await parts.probe(pool, catalogue, at));
  const plan = await read(worker);
  if (!plan.items.length) { forget(); return "complete"; }
  const asked = {capabilityId, workerId, title: bundle.manifest.title};
  return async () => {
    const skip = taken();
    if (skip) return skip;
    let bytes = 0, nothingLeft = false;
    const job = await inTurn({...asked, items: plan.items}, async turn => {
      try {
        /* Its turn may be long after the start: the ComfyUI is looked up and read again. Only now does it count. */
        const drive = readPending(capabilityId, workerId)?.drive;
        count();
        const now = await find();
        if (!now) throw new Error(REMOVED_WORKER);
        if (!await parts.answers(now.origin)) throw new Error(OFFLINE);
        const fresh = await read(now);
        bytes = fresh.bytes;
        if (!fresh.items.length) { nothingLeft = !turn.removed; return undefined; }
        return await parts.begin({...asked, origin: now.origin, items: fresh.items, nodes: toolNodes(bundle), turn, ...(drive ? {drive} : {})});
      } catch (error) {
        if (!turn.removed) couldNot(asked.title, error as Error);
        throw error;
      }
    });
    /* Removed while it waited: the entry is gone already, and a new press may have written its own. */
    if (!job) { if (nothingLeft) forget(); return nothingLeft ? "complete" : "none"; }
    log(`== download of ${capabilityId} resumed: ${(bytes / 1e9).toFixed(1)} GB still to fetch`);
    return "resumed";
  };
}

const START = {resume: resumePendingInstall, starter: resumeFirstSetup, topUp: topUpOptionalFiles};

/** What goes on at the app start: the kept downloads, then the rest of the starter packs; with nothing left running,
    ready tools get the optional files they lack. A ComfyUI that did not answer never skips the starter packs. */
export async function resumeDownloads(input: Input & {onUpdate?: () => void}, parts = START) {
  const endResume = beginSetupResume();
  try {
    const outcome = await parts.resume(input);
    if (await parts.starter(input) || outcome === "resumed" || outcome === "waiting") return;
  } finally {
    if (endResume) { endResume(); input.onUpdate?.(); }
  }
  await parts.topUp(input);
}
