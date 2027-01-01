/* Optional speed-ups for tools that are already ready. A tool's optional files (the word search helper:
   sam3serve and sam3-q4_0.ggml) come with its Install, but a tool that was ready before they existed never shows
   Install again, so it would keep its slower route for ever. At each app start, after a resumed download had its
   turn, every ready tool on a running ComfyUI on this computer gets what it still lacks of its optional files for
   this system, one tool after another through the one install job (model-install.ts beginInstall).

     start --resume left nothing running--> for each local ComfyUI that answers, each ready tool:
       plan has only optional files --> download them, wait for the job --> next tool
       job stopped by the person --> the rest waits for the next start
   Never starts a ComfyUI, never touches a tool that is not ready (that one shows Install), never a cloud worker.
   Every download is one line in the server log. */
import type {Pool} from "pg";
import type {CapabilityBundle, WorkerInventory} from "../src/capabilities/types";
import {capabilityReadiness} from "../src/capabilities/readiness";
import path from "node:path";
import {fileState} from "./model-files";
import {inTurn} from "./install-queue";
import {beginInstall, comfyFolders, installJob, installPlan, LOOPBACK_HOSTS, type InstallItem, type InstallJob} from "./model-install";
import {probeWorker} from "./workers";
import {systemStats} from "../scripts/comfy-system-stats.mjs";

const LIVE = {
  answers: async (origin: string) => {
    try { return (await systemStats(origin, url => fetch(url, {signal: AbortSignal.timeout(2000)}))).ok; } catch { return false; }
  },
  probe: probeWorker, begin: beginInstall, job: installJob,
  /* A file already in the ComfyUI folder that a ComfyUI started before its pack listed that kind does not show yet
     (it does after a restart): left out, so the job never runs empty at every start. */
  onDisk: async (origin: string, item: InstallItem) => {
    const folders = await comfyFolders(origin).catch(() => undefined);
    const folder = folders && (folders.first(item.location ?? "") ?? (folders.base && path.join(folders.base, "models", item.location ?? "")));
    return !!folder && fileState(path.join(folder, item.name), item.bytes) === "usable";
  },
  pause: (ms: number) => new Promise(resolve => setTimeout(resolve, ms)),
};
export type TopUpParts = typeof LIVE;
const JOB_POLL_MS = 3000;

/** The optional files a ready tool still lacks on this worker; none when the tool is not ready or lacks only manual files. */
export function optionalTopUp(bundle: CapabilityBundle, inventory: WorkerInventory, platform?: string) {
  const route = bundle.manifest.routes.find(found => found.execution === "local_comfy");
  if (!route || !(route.requirements ?? []).some(need => need.optional)) return undefined;
  if (capabilityReadiness(bundle.manifest, route.id, inventory).state !== "ready") return undefined;
  const plan = installPlan(bundle, inventory, platform);
  const optional = new Set((route.requirements ?? []).filter(need => need.optional).map(need => need.name));
  if (!plan.items.length || plan.manual.length || plan.items.some(item => item.kind !== "model" || !optional.has(item.name))) return undefined;
  return plan;
}

export async function topUpOptionalFiles(input: {pool: Pool; catalogue: CapabilityBundle[]; log: (line: string) => void; platform?: string}, parts: TopUpParts = LIVE): Promise<number> {
  const {pool, catalogue, log} = input;
  const rows = (await pool.query("SELECT * FROM workers WHERE kind<>'cloud'")).rows as {id: string; workspace_id: string; origin: string; api_prefix: string; kind: string; inventory?: WorkerInventory}[];
  const seen = new Set<string>();
  let started = 0;
  for (const worker of rows) {
    if (seen.has(worker.origin) || !LOOPBACK_HOSTS.has(new URL(worker.origin).hostname)) continue;
    seen.add(worker.origin);
    if (!await parts.answers(worker.origin)) continue;
    for (const bundle of catalogue) {
      /* Read again before each tool: the previous download may have brought files this one shares. */
      const lacking = async () => {
        const plan = optionalTopUp(bundle, await parts.probe(pool, catalogue, worker), input.platform);
        const found: InstallItem[] = [];
        for (const item of plan?.items ?? []) if (!await parts.onDisk(worker.origin, item)) found.push(item);
        return found;
      };
      let items = await lacking();
      if (!items.length) continue;
      const asked = {capabilityId: bundle.manifest.id, workerId: worker.id, title: bundle.manifest.title};
      let job: InstallJob | undefined, removed = false;
      try {
        job = await inTurn({...asked, items}, async turn => {
          removed = !(await pool.query("SELECT id FROM workers WHERE id=$1", [worker.id])).rows.length;
          if (removed) return undefined;
          items = await lacking();
          return items.length ? parts.begin({...asked, origin: worker.origin, items, turn}) : undefined;
        });
      } catch (error) { log(`== optional files for ${bundle.manifest.id} wait: ${(error as Error).message}`); return started; }
      if (removed) { log(`== optional files: ${worker.origin} was removed, nothing is downloaded for it`); break; }
      if (!job) continue;
      const bytes = items.reduce((sum, item) => sum + item.bytes, 0);
      started++;
      log(`== optional files for ${bundle.manifest.id}: ${(bytes / 1e9).toFixed(2)} GB (${items.map(item => item.name).join(", ")})`);
      while (parts.job() === job && (job.state === "installing" || job.state === "restarting")) await parts.pause(JOB_POLL_MS);
      if (job.state === "stopped") { log("== optional files: the download was stopped; the rest waits for the next start"); return started; }
      if (job.state === "failed") log(`== optional files for ${bundle.manifest.id} failed: ${job.error ?? "unknown"}; tried again at the next start`);
    }
  }
  return started;
}
