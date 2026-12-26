/* A tool download that was still running when the app closed continues at the next start. The setup
   tells a newcomer "you can close this window"; one who quits the whole app mid-download must come back to a tool
   that finishes by itself, not to a half-installed one.

     none --download starts--> pending (server/pending-install.ts)
     pending --finished | Stop--> none          pending --failed--> pending (tried again at the next start)
     pending --app start--> resuming: start that ComfyUI if it is remembered, ask what it has, download the rest
                            (.part files resume where they stopped)
     resuming --no answer in 3 min--> pending (next start)      --3rd start without finishing--> none
   Every outcome is one line in the server log. */
import type {Pool} from "pg";
import type {CapabilityBundle} from "../src/capabilities/types";
import {launchInstall, savedInstall} from "./comfy-install";
import {beginInstall, installPlan, LOOPBACK_HOSTS, toolNodes} from "./model-install";
import {forgetPending, readPending, writePending} from "./pending-install";
import {probeWorker} from "./workers";

/** Starts a resume may take before the download is given up (a source or disk that fails every time). */
export const MAX_RESUME_STARTS = 3;
const START_WAIT_MS = 180_000;

const LIVE = {
  answers: async (origin: string) => {
    try { return (await fetch(`${origin}/system_stats`, {signal: AbortSignal.timeout(2000)})).ok; } catch { return false; }
  },
  saved: savedInstall, launch: launchInstall, probe: probeWorker, begin: beginInstall,
  pause: (ms: number) => new Promise(resolve => setTimeout(resolve, ms)),
};
export type ResumeParts = typeof LIVE;
export type ResumeOutcome = "none" | "resumed" | "complete" | "gone" | "gave-up" | "waiting";

export async function resumePendingInstall(input: {pool: Pool; catalogue: CapabilityBundle[]; log: (line: string) => void}, parts: ResumeParts = LIVE): Promise<ResumeOutcome> {
  const {pool, catalogue, log} = input;
  const pending = readPending();
  if (!pending) return "none";
  if (pending.starts >= MAX_RESUME_STARTS) {
    forgetPending();
    log(`== download of ${pending.capabilityId} given up after ${pending.starts} starts; Install on the tool starts it again`);
    return "gave-up";
  }
  writePending({...pending, starts: pending.starts + 1});
  const worker = (await pool.query("SELECT * FROM workers WHERE id=$1", [pending.workerId])).rows[0];
  const bundle = catalogue.find(found => found.manifest.id === pending.capabilityId);
  if (!worker || worker.kind === "cloud" || !LOOPBACK_HOSTS.has(new URL(worker.origin).hostname) || !bundle) {
    forgetPending();
    log(`== download of ${pending.capabilityId} not resumed: its ComfyUI or tool no longer exists`);
    return "gone";
  }
  if (!await parts.answers(worker.origin)) {
    const saved = parts.saved(worker.origin);
    if (saved) parts.launch(saved.install, worker.origin);
    const until = Date.now() + START_WAIT_MS;
    while (!await parts.answers(worker.origin)) {
      if (Date.now() > until) { log(`== download of ${pending.capabilityId} waits: ${worker.origin} did not answer; tried again at the next start`); return "waiting"; }
      await parts.pause(3000);
    }
  }
  const inventory = await parts.probe(pool, catalogue, worker);
  const plan = installPlan(bundle, inventory);
  if (!plan.items.length) { forgetPending(); return "complete"; }
  await parts.begin({capabilityId: bundle.manifest.id, workerId: worker.id, title: bundle.manifest.title, origin: worker.origin, items: plan.items, nodes: toolNodes(bundle)});
  log(`== download of ${bundle.manifest.id} resumed: ${(plan.bytes / 1e9).toFixed(1)} GB still to fetch`);
  return "resumed";
}
