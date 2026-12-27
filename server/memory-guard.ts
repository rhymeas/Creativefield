import {readFileSync} from "node:fs";
import path from "node:path";
import os from "node:os";
import {keepFreeShare} from "../src/capabilities/hardware";
import type {CommitState} from "./commit-charge";
export {commitState} from "./commit-charge";
import {commitBook} from "./commit-need";
export {commitBook} from "./commit-need";
/* Memory guard for ComfyUI workers. It never touches how ComfyUI is started: it only reads /system_stats and /queue
   and calls /free. Runs start only while enough system RAM is free, and models are unloaded after a quiet spell.
   A Comfy Cloud worker keeps its own memory, so the guard sends it nothing at all. */

/** Share of system RAM that must stay free before a run starts. Operators with a dedicated machine can lower or
    raise it with COMFYFIELD_MIN_FREE_RAM_SHARE (0.02–0.95); anything else falls back to the 15 % default. */
export function minFreeRamShare(raw: string | undefined = process.env.COMFYFIELD_MIN_FREE_RAM_SHARE): number {
  const value = Number(raw);
  return raw !== undefined && raw.trim() !== "" && Number.isFinite(value) && value >= 0.02 && value <= 0.95 ? value : 0.15;
}
export const MIN_FREE_RAM_SHARE = minFreeRamShare();
/** True while this computer has less free memory than it must keep (4 GB, see keepFreeShare): idle workers unload at once. */
export function ramBelowFloor(free = os.freemem(), total = os.totalmem()): boolean {
  return total > 0 && free / total < keepFreeShare(total, 0);
}
/** How long a worker may sit idle before its models are unloaded. An operator can keep models
    warm for a recording session with COMFYFIELD_IDLE_UNLOAD_MINUTES (1–1440); anything else
    falls back to five minutes. */
export function idleUnloadMs(raw: string | undefined = process.env.COMFYFIELD_IDLE_UNLOAD_MINUTES): number {
  const minutes = Number(raw);
  return raw !== undefined && raw.trim() !== "" && Number.isFinite(minutes) && minutes >= 1 && minutes <= 1440 ? minutes * 60_000 : 5 * 60_000;
}
export const IDLE_UNLOAD_MS = idleUnloadMs();
/** Workers whose models stay loaded while idle (COMFYFIELD_KEEP_WARM_WORKERS: comma list of worker ids), so the next
    run skips a cold load (Ideogram 4.6: 40-53 s cold, 9-13 s warm). The PC stays usable: memory pressure still unloads
    them at once, and the GPU lane still frees them when another local model needs the graphics card. */
/** Every worker stays loaded while idle as long as this share of RAM is still free (COMFYFIELD_KEEP_WARM_MIN_FREE,
    0.1-0.9, default 0.35): the next run, whatever the model (a trial too), skips the cold load. Below it, an idle worker
    unloads after the idle window as before. ComfyUI releases the graphics card by itself when idle; weights wait in RAM. */
export function keepWarmMinFree(raw: string | undefined = process.env.COMFYFIELD_KEEP_WARM_MIN_FREE): number {
  const value = Number(raw);
  return raw !== undefined && raw.trim() !== "" && Number.isFinite(value) && value >= 0.1 && value <= 0.9 ? value : 0.35;
}
export function keepWarmWorkers(raw: string | undefined = process.env.COMFYFIELD_KEEP_WARM_WORKERS): Set<string> {
  return new Set((raw ?? "").split(",").map(id => id.trim()).filter(Boolean));
}
/** Share of the Windows commit limit (RAM + page file) that must stay free (commit-charge.ts). Below it no run starts
    on this computer and idle workers here unload at once instead of after the idle window. COMFYFIELD_MIN_FREE_COMMIT_SHARE
    (0.02–0.5) changes it; anything else falls back to 10 %. */
export function minFreeCommitShare(raw: string | undefined = process.env.COMFYFIELD_MIN_FREE_COMMIT_SHARE): number {
  const value = Number(raw);
  return raw !== undefined && raw.trim() !== "" && Number.isFinite(value) && value >= 0.02 && value <= 0.5 ? value : 0.1;
}
export const MIN_FREE_COMMIT_SHARE = minFreeCommitShare();
/** True when programs have reserved so much that Windows is close to refusing allocations. Unknown is not low. */
export function commitLow(state: CommitState | null | undefined, min = MIN_FREE_COMMIT_SHARE): boolean {
  return !!state && state.free / state.limit < min;
}
/** "76.2 of 80 GB reserved by programs, needs 8.0 GB free" */
export function commitWaitNote(state: CommitState, min = MIN_FREE_COMMIT_SHARE): string {
  const gb = (bytes: number) => (bytes / 1e9).toFixed(1);
  return `${gb(state.limit - state.free)} of ${Math.round(state.limit / 1e9)} GB reserved by programs, needs ${gb(state.limit * min)} GB free`;
}
/** Reads this computer's commit state; passed only for a worker on this computer. */
export type CommitRead = () => Promise<CommitState | null>;

type Call = (path: string, init?: RequestInit) => Promise<Response>;
/** A local ComfyUI answers /system_stats and /free. Comfy Cloud keeps its own memory,
 *  so the guard asks it nothing and never sends it /free. */
export type WorkerKind = "local" | "cloud";

/** Free share of system RAM (0..1), or null when the worker does not report it (then the gate stays open). */
export async function freeRamShare(call: Call, kind: WorkerKind = "local"): Promise<number | null> {
  const ram = await freeRam(call, kind);
  return ram && ram.free / ram.total;
}
export async function freeRam(call: Call, kind: WorkerKind): Promise<{total: number; free: number} | null> {
  if (kind === "cloud") return null;
  const res = await call("/system_stats");
  if (!res.ok) return null;
  const sys = ((await res.json()) as any)?.system;
  const total = Number(sys?.ram_total), free = Number(sys?.ram_free);
  return total > 0 && Number.isFinite(free) ? {total, free} : null;
}

/** What the wait is about, in numbers a person can act on: "5.9 of 64 GB free, needs 9.6 GB". */
export function memoryWaitNote(total: number, free: number, min = MIN_FREE_RAM_SHARE): string {
  const gb = (bytes: number) => (bytes / 1e9).toFixed(1);
  return `${gb(free)} of ${Math.round(total / 1e9)} GB free, needs ${gb(total * keepFreeShare(total, min))} GB`;
}
export async function ramNote(call: Call, kind: WorkerKind = "local", min = MIN_FREE_RAM_SHARE, commit?: CommitRead): Promise<string | undefined> {
  if (kind === "cloud") return undefined;
  try {
    const reserved = commit ? await commit() : null;
    if (reserved && commitLow(reserved)) return commitWaitNote(reserved);
    const res = await call("/system_stats");
    if (!res.ok) return undefined;
    const sys = ((await res.json()) as any)?.system;
    const total = Number(sys?.ram_total), free = Number(sys?.ram_free);
    return total > 0 && Number.isFinite(free) ? memoryWaitNote(total, free, min) : undefined;
  } catch { return undefined; }
}

export async function hasRoomToStart(call: Call, min = MIN_FREE_RAM_SHARE, kind: WorkerKind = "local", commit?: CommitRead): Promise<boolean> {
  try {
    if (kind !== "cloud" && commit && commitLow(await commit().catch(() => null))) return false;
    const ram = await freeRam(call, kind); return ram === null || ram.free / ram.total > keepFreeShare(ram.total, min);
  }
  catch { return true; /* an unreachable worker is handled by submit itself */ }
}

async function queueBusy(call: Call): Promise<boolean> {
  const res = await call("/queue");
  if (!res.ok) return true;
  const q = (await res.json()) as any;
  return (q.queue_running?.length ?? 0) + (q.queue_pending?.length ?? 0) > 0;
}

/** A waiting app run is not an active worker job. Release only an idle worker's
 * caches, otherwise cached models can hold the RAM gate closed indefinitely. */
export async function freeIdleWorkerForMemory(call:Call,kind:WorkerKind="local"):Promise<"busy"|"freed"|"unavailable">{
  if(kind==="cloud")return "unavailable";
  try{
    const response=await call("/queue");if(!response.ok)return "unavailable";
    const queue=await response.json() as {queue_running?:unknown;queue_pending?:unknown};
    if(!Array.isArray(queue.queue_running)||!Array.isArray(queue.queue_pending))return "unavailable";
    if(queue.queue_running.length||queue.queue_pending.length)return "busy";
    const freed=await call("/free",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({unload_models:true,free_memory:true})});
    return freed.ok?"freed":"unavailable";
  }catch{return "unavailable";}
}

/** Tracks when each worker last had work and unloads its models once it has been empty for the idle window. */
export class IdleUnloader {
  private lastBusy = new Map<string, number>();
  private unloaded = new Map<string, number>();
  constructor(private readonly idleMs = IDLE_UNLOAD_MS, private readonly now = () => Date.now(), private readonly keepWarm = keepWarmWorkers(), private readonly warmMinFree = keepWarmMinFree()) {}
  /** `hasOwnRuns` is true while ComfyField itself still has an unfinished run on this worker. `pressure` (commit nearly
      used up on this computer, or less than 4 GB of its memory free) unloads an idle worker at once instead of after the idle window, and says so in the log.
      Under pressure an idle worker is freed again once a minute even after an earlier unload: a job sent to it by
      another program between two checks refills it unseen (2026-12-04: 25 GB held while an H3 load failed,). */
  async check(workerId: string, call: Call, hasOwnRuns: boolean, kind: WorkerKind = "local", pressure = false): Promise<"busy" | "idle" | "unloaded"> {
    if (kind === "cloud") return "idle";
    const t = this.now();
    if (hasOwnRuns || (await queueBusy(call))) { this.lastBusy.set(workerId, t); this.unloaded.delete(workerId); return "busy"; }
    const since = this.lastBusy.get(workerId) ?? (this.lastBusy.set(workerId, t), t);
    if (!pressure && this.keepWarm.has(workerId)) return "idle";
    const freedAt = this.unloaded.get(workerId);
    if ((!pressure && t - since < this.idleMs) || (freedAt !== undefined && (!pressure || t - freedAt < 60_000))) return "idle";
    if (!pressure && ((await freeRamShare(call, kind).catch(() => null)) ?? 0) >= this.warmMinFree) return "idle";  // room left: stay warm
    const res = await call("/free", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ unload_models: true, free_memory: true }) });
    if (!res.ok) return "idle";
    this.unloaded.set(workerId, t);commitBook.unloaded(workerId);
    if (pressure && (t - since < this.idleMs || freedAt !== undefined)) console.log(`[memory] memory nearly used up: unloaded idle worker ${workerId} now instead of after the idle window`);
    return "unloaded";
  }
}

/** MiniMax H3 32B text encoders in order of preference (native-workflows/h3-text-encoders.json,). The
    INT4/INT8 hybrid needs 10 GB less RAM and runs stills and clips 15-35 % faster; a worker without it keeps INT8. */
export const H3_ENCODERS: string[] = (() => {
  try { return JSON.parse(readFileSync(path.resolve("native-workflows", "h3-text-encoders.json"), "utf8")).order; }
  catch { return []; }
})();

type ApiGraph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
/** A graph whose CLIPLoader names an H3 32B encoder runs on the first one in H3_ENCODERS the worker has installed.
    `installed` is the worker's CLIPLoader list (/object_info/CLIPLoader); without it the graph stays as it is. */
export function preferInstalledEncoder<G extends ApiGraph>(graph: G, installed: string[] | null | undefined, order: string[] = H3_ENCODERS): G {
  if (!installed?.length) return graph;
  const pick = order.find((name) => installed.includes(name));
  if (!pick) return graph;
  for (const node of Object.values(graph)) {
    const name = node.class_type === "CLIPLoader" ? node.inputs.clip_name : undefined;
    if (typeof name === "string" && order.includes(name)) node.inputs.clip_name = pick;
  }
  return graph;
}
