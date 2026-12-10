// After "Set it up for me": start the new engine, connect it as this computer's ComfyUI and download the starter
// packs the person picked (masterplan step 5.3: Pictures, Video, or Later = none), so the first session ends on a
// picture instead of an empty studio (first-user walkthrough 2026-12-10, finding 1).
// Runs on the server, so closing the dialog never stops it.
//
//   state        event                                   next
//   (none)       chain runs                              starting
//   starting     the engine answers (started if needed)  connecting
//   starting     no answer within 3 minutes              failed (stall rule; Try again runs the chain again)
//   connecting   worker saved and read; no packs chosen  done (Later: the engine only)
//   connecting   the first tool to fetch is found        downloading {tool, workflow, left}
//   connecting   nothing to fetch (all there / no tool)  done {tool?}
//   downloading  that tool's install job ended (done)    downloading {next workflow, left - 1} | done {tool?}
//   downloading  the install job was stopped             done {tool?} (the person stopped it; the rest waits)
//   downloading  the install job failed                  failed (its plain reason; Try again resumes the files)
//   any step     an error                                failed
//
// Packs are fetched one tool after another through the one install job (model-install.ts beginInstall); each tool
// waits for the previous job to end. `tool` is the picture tool the dialog opens (the pictures pack's lead tool).
import type {Pool} from "pg";
import type {CapabilityBundle} from "../../src/capabilities/types";
import {launchInstall, rememberInstall, type ComfyInstall} from "../comfy-install";
import {newId} from "../crypto";
import {beginInstall, installJob, installPlan} from "../model-install";
import {probeWorker} from "../workers";
import {pickTier, scanHardware} from "./hardware";
import {loadModelCatalog} from "./manifest";
import {leadCandidates, packQueue, pickSlot, PICTURES_PACK} from "./starter-packs";

export type SetupStep =
  | {step: "starting" | "connecting"}
  | {step: "downloading"; tool?: string; workflow: string; left: number}
  | {step: "done"; tool?: string}
  | {step: "failed"; reason: string};
let current: SetupStep | undefined;
export const firstSetup = () => current;

/** The packs picked in the dialog; until someone picks, the pictures pack (the behaviour before the choice). */
let chosen: string[] = [PICTURES_PACK];
export function chooseStarterPacks(ids: string[]) { chosen = [...new Set(ids)]; }
export const chosenStarterPacks = () => chosen;

/** The parts that touch the computer, swappable in tests. */
const LIVE = {
  answers: async (origin: string) => {
    try { return (await fetch(`${origin}/system_stats`, {signal: AbortSignal.timeout(2000)})).ok; } catch { return false; }
  },
  launch: launchInstall, remember: rememberInstall, probe: probeWorker, begin: beginInstall, job: installJob,
  tier: async () => pickTier(await scanHardware(), loadModelCatalog()) as string,
  pause: (ms: number) => new Promise(resolve => setTimeout(resolve, ms)),
};
export type SetupParts = typeof LIVE;

/** Stall rule: no answer from the new ComfyUI within 3 minutes ends the chain with a plain reason (Try again). */
const START_WAIT_MS = 180_000;
/** How often the chain looks whether the running install job ended. The job has its own stall rules
    (model-install.ts: silent downloads resume, at most 50 times; a restart waits at most 3 minutes). */
const JOB_POLL_MS = 3000;

/** The picture tool of the "pictures" starter pack for this computer's tier, e.g. FLUX.2 Klein on a 16 GB card. */
export function starterPicture(tier: string, catalog = loadModelCatalog()): string | undefined {
  return starterPictures(tier, catalog)[0];
}

/** Text-to-picture candidates, best first: this tier's pick, then the picks of the smaller tiers (they fit too). */
export function starterPictures(tier: string, catalog = loadModelCatalog()): string[] {
  return leadCandidates(PICTURES_PACK, tier, catalog);
}

let run = 0;
export async function continueFirstSetup(input: {pool: Pool; catalogue: CapabilityBundle[]; workspaceId: string; origin: string; install?: ComfyInstall; packs?: string[]; log: (line: string) => void}, parts: SetupParts = LIVE) {
  const {pool, catalogue, workspaceId, origin, install, log} = input;
  if (current && current.step !== "done" && current.step !== "failed") return;
  const mine = ++run;
  try {
    if (!install) throw new Error("Some installed files are missing. Try again.");
    current = {step: "starting"};
    if (!await parts.answers(origin)) {
      parts.launch(install, origin);
      const until = Date.now() + START_WAIT_MS;
      while (!await parts.answers(origin)) {
        if (Date.now() > until) throw new Error("CreativeField could not start what it installed. Try again; if it happens again, restart the computer.");
        await parts.pause(3000);
      }
    }
    await parts.remember(origin, install);
    current = {step: "connecting"};
    let worker = (await pool.query("SELECT * FROM workers WHERE workspace_id=$1 AND origin=$2", [workspaceId, origin])).rows[0];
    if (!worker) worker = (await pool.query("INSERT INTO workers(id,workspace_id,name,origin,kind,api_prefix) VALUES($1,$2,$3,$4,'local','/api') RETURNING *", [newId(), workspaceId, "This computer", origin])).rows[0];
    const packs = input.packs ?? chosen;
    if (!packs.length) { current = {step: "done"}; log("== first setup: no starter pack chosen (Later)"); return; }
    const slots = packQueue(await parts.tier(), packs, loadModelCatalog());
    const taken = new Set<string>();
    let tool: string | undefined;
    for (const [index, slot] of slots.entries()) {
      /* Read again before each tool: the previous job may have added files or node packs this one shares. */
      const inventory = await parts.probe(pool, catalogue, worker);
      /* Only a tool whose every missing file has a download address: a tool that downloads gigabytes and still
         cannot run is worse than none (tiers A/B lacked two FLUX.2 Klein sources on 2026-12-10). */
      const plan = (id: string) => { const bundle = catalogue.find(found => found.manifest.id === id); return bundle && {bundle, plan: installPlan(bundle, inventory)}; };
      const id = pickSlot(slot, taken, found => !!plan(found) && !plan(found)!.plan.manual.length);
      if (!id) { log(`== first setup: no tool of ${slot.candidates.join(", ")} can be downloaded for this computer`); continue; }
      taken.add(id);
      if (slot.opens) tool = id;
      const {bundle, plan: needs} = plan(id)!;
      if (!needs.items.length) continue;
      current = {step: "downloading", ...(tool ? {tool} : {}), workflow: id, left: slots.length - index - 1};
      log(`== first setup: ${id}, ${(needs.bytes / 1e9).toFixed(1)} GB`);
      const job = await parts.begin({capabilityId: id, workerId: worker.id, title: bundle.manifest.title, origin, items: needs.items});
      while (parts.job() === job && (job.state === "installing" || job.state === "restarting")) {
        await parts.pause(JOB_POLL_MS);
        if (mine !== run) return;
      }
      if (job.state === "failed" || job.state === "restart") throw new Error(job.error ?? "A download did not finish. Try again.");
      if (job.state === "stopped") { log("== first setup: the download was stopped; the rest waits"); break; }
    }
    current = {step: "done", ...(tool ? {tool} : {})};
  } catch (error) {
    if (mine !== run) return;
    current = {step: "failed", reason: (error as Error).message};
    log(`== first setup failed: ${(error as Error).message}`);
  }
}
