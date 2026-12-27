// Which open install entries (failed, stopped, restart) have nothing left to do on their ComfyUI: another download
// brought the file, the person added it, or the restarted ComfyUI now has what it needed. The Film Studio is judged
// where its editor is asked (film-studio-install.ts).
import type {CapabilityBundle, WorkerInventory} from "../src/capabilities/types";
import {capabilityReadiness} from "../src/capabilities/readiness";
import type {InstallJob} from "./model-install";

export type SettleWorker = {origin: string; inventory?: WorkerInventory | null};
export type SettleRow = SettleWorker & {id: string};

/** The add-on folders whose nodes the running ComfyUI has loaded. */
async function loadedPacks(origin: string): Promise<Set<string>> {
  try {
    const response = await fetch(`${origin}/object_info`, {signal: AbortSignal.timeout(10_000)});
    const nodes = Object.values(await response.json() as Record<string, {python_module?: string}>);
    return new Set(nodes.flatMap(node => /^custom_nodes\.(.+)$/.exec(node?.python_module ?? "")?.[1] ?? []));
  } catch { return new Set(); }
}

/** `live`: a running ComfyUI may be asked, which can take 10 s when it hangs: only after a job and on Check again. */
export async function lacksNothing(entry: InstallJob, worker: SettleWorker, catalogue: CapabilityBundle[], live = true) {
  /* A setup file's add-ons are folders: after the restart the ComfyUI says which of them it loaded. */
  if (entry.capabilityId === "setup") {
    if (entry.state !== "restart" || !live) return false;
    const packs = await loadedPacks(worker.origin);
    return entry.items.every(item => item.kind !== "node" || packs.has(item.name));
  }
  const bundle = catalogue.find(found => found.manifest.id === entry.capabilityId);
  const route = bundle?.manifest.routes.find(found => found.execution === "local_comfy");
  return !!bundle && !!route && !!worker.inventory?.online && capabilityReadiness(bundle.manifest, route.id, worker.inventory).state === "ready";
}

/** The open entries with nothing left to do. With its ComfyUI still there, an entry is judged by that one only: a
    failure or Stop stays even when another ComfyUI has the tool. Without it, the entry goes; "That ComfyUI was
    removed" stays until the next press (model-install.ts installOrWait) or until another ComfyUI has the tool. */
export async function finishedEntries(entries: InstallJob[], workers: SettleRow[], catalogue: CapabilityBundle[], live: boolean) {
  const done = new Set<InstallJob>();
  for (const entry of entries) {
    const own = workers.find(worker => worker.id === entry.workerId);
    if (own) { if (await lacksNothing(entry, own, catalogue, live)) done.add(entry); continue; }
    if (!entry.gone) { done.add(entry); continue; }
    if (entry.capabilityId === "setup") continue;
    for (const other of workers) if (await lacksNothing(entry, other, catalogue, false)) { done.add(entry); break; }
  }
  return done;
}
