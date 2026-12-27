/* The memory a workflow needs to load, learned from its own runs on this computer, and what a run does when it is not
   there (, user 2026-12-04: "a product that works for everyone, not just optimized on my pc").

   Windows' commit limit (RAM + page file), not free RAM, decides whether a model loads: ComfyUI reserves a model's
   weights up front, and once programs have reserved the whole limit Windows refuses the next one. The worker then
   fails with "hostbuf_file_reader_read failed" while the task manager still shows free RAM (MiniMax H3 Image and Qwen
   Image 2.1 runs, 2026-12-04). The 10 % floor in memory-guard.ts cannot see that one H3 load reserves about 30 GB.

   One pending run on a worker of this computer:
     pending  -- the worker is short of memory while it runs a job of ours  -->  pending, nothing said
     pending  -- our own job holds the graphics card, or an older run waits for memory -->  pending (the 3 minutes do
                                                                                        not count this time)
     pending  -- free commit >= floor and >= its need (or its models are already loaded) -->  submitted
     pending  -- not enough free -->  waiting: idle workers unload, the run says how much it waits for, and the runs
                                      of this computer behind it wait too (no other computer and no cloud run)
     waiting  -- enough free -->  submitted
     waiting  -- the card is taken -->  pending
     waiting  -- 3 minutes, or a need this computer can never free -->  submitted on the floor alone (never stuck)
     submitted -- no job reached the worker -->  the worker holds what it held before
     running  -- the worker reports an error -->  its models do not count as loaded
     running  -- computer memory failure, first time -->  pending again, worker freed, reason in the run
     running  -- computer memory failure, second time -->  failed, with what helps
   Learning: a run's base is the reserved total when it is let through; the usage sampler (usage.ts) reads the commit
   charge while it runs, and the growth is stored in run_usage.commit_growth. A workflow's need is the median of its
   recent cold loads. A load that fails within seconds grows nothing anyone can see (2026-12-04, run 2308c3de: H3 Image
   failed twice with 15 GB free), so a memory failure teaches a lower bound instead: the model needs more than half as
   much again as was free when that run started. Its retry, and later runs of the workflow, wait for that.

   Free RAM has its own need (, user rule: at least 4 GB stays free). A run starts only when free RAM >=
   max(the floor, min(4 GB + need, 40 % of RAM)). The need is what the workflow's runs with the same cold/warm state on
   this much RAM took (run_usage.ram_growth); until one is learned, a cold load is estimated from its model files on disk
   (start-room.ts), else only the floor holds it. The same 3 minutes apply: then the floor alone decides.

   A run's models count as loaded (warm) from just before it is sent; a light pack (background removal) never changes
   what counts as loaded. */
import type {Pool} from "pg";
import type {CommitState} from "./commit-charge";
import {KEEP_FREE_BYTES} from "../src/capabilities/hardware";
import {isComputerMemoryFailure} from "../src/capabilities/memory-rescue";

const GB = 1e9;
const gb = (bytes: number) => (bytes / GB).toFixed(1);
/** A run waits this long at most for its need; then only the floor holds it (the retry still guards the start). */
export const NEED_WAIT_MS = 3 * 60_000;
/** A load that failed for memory needs at least this much more than was free when it started. */
export const FAILED_LOAD_FACTOR = 1.5;
/** Recent cold loads a need is taken from. */
const SAMPLES = 7;

/** A workflow's need: the median of its recent cold loads (growth of 1 GB or more), so one program loading at the same
 *  time does not decide it. Runs whose models were already loaded grow by about nothing and are left out. With fewer
 *  than three cold loads the smallest counts: a first load that ran beside another program measured 51 GB for
 *  Ideogram 4.6 edit, whose later loads grew 18-19 GB, and held its next run with 48 GB free. A failed load
 *  still raises the need (afterError). */
export function needFrom(growths: readonly (number | null | undefined)[]): number {
  const cold = growths.filter((g): g is number => typeof g === "number" && g >= GB).sort((a, b) => a - b);
  return cold.length >= 3 ? cold[Math.floor(cold.length / 2)] : cold[0] ?? 0;
}

/** Whether a run may start as far as its own need goes. Unknown commit (not Windows), no need, models already loaded,
 *  3 minutes of waiting or a need above 80 % of the whole limit (it can never be free here) never hold it. */
export function needMet(state: CommitState | null, need: number, warm: boolean, waitedMs: number): boolean {
  if (!state || warm || need <= 0 || waitedMs >= NEED_WAIT_MS || need > state.limit * 0.8) return true;
  return state.free >= need * 1.1;
}

/** "Waiting for 30.2 GB of memory to load this model: 12.4 of 80 GB free (RAM + page file)." */
export function needNote(state: CommitState, need: number): string {
  return `Waiting for ${gb(need * 1.1)} GB of memory to load this model: ${gb(state.free)} of ${Math.round(state.limit / GB)} GB free (RAM + page file). Idle models are unloaded first; closing other programs or a larger page file helps.`;
}

/** The reason a run ends with after its retry also ran out of computer memory. */
export function memoryFailureReason(failure: string): string {
  return `This computer ran out of memory (RAM + page file) while loading the model, twice. Close other programs or enlarge the Windows page file, then try again. Worker: ${failure}`;
}

/** The most one run's need can ask to have free, as a share of the computer's RAM. */
export const RAM_NEED_CAP = 0.4;
/** Free RAM a run with a known need waits for on top of today's floor; 0 asks for nothing more than the floor. */
export function ramWanted(total: number, need: number, waitedMs = 0): number {
  return need > 0 && waitedMs < NEED_WAIT_MS ? Math.min(KEEP_FREE_BYTES + need, total * RAM_NEED_CAP) : 0;
}
/** "Waiting for free memory. This needs about 14 GB and 9 GB is free. ..." in the GB the task manager shows. */
export function ramSentence(wanted: number, free: number): string {
  return `Waiting for free memory. This needs about ${Math.ceil(wanted / 2 ** 30)} GB and ${Math.floor(free / 2 ** 30)} GB is free. Close a program you don't need, or just wait. It starts by itself.`;
}
/** What the RAM side of room() is told: the floor's verdict, a reading of this computer's RAM, and a first guess. */
export type RamGate = {
  /** Why today's floor holds the run, or undefined when it does not. */
  held?: string;
  read: () => Promise<{total: number; free: number} | null>;
  /** Size on disk of the model files the workflow loads; 0 when unknown. */
  estimate: () => Promise<number>;
};

type Run = {id: string; workspace_id: string; capability_id: string; created_at?: string | Date};

/** What this server remembers between ticks: each running run's commit samples, which workflow each worker last
 *  finished (its models are loaded), how long each run has waited, and each workflow's need (read once a minute). */
export class CommitBook {
  private samples = new Map<string, {base: number; peak: number}>();
  private warm = new Map<string, string>();
  private waitingSince = new Map<string, number>();
  private notes = new Map<string, {text: string; at: number; created: number}>();
  /** Running light packs (gpu-lane.ts): they sit beside the big model and never replace it as what a worker holds. */
  private light = new Set<string>();
  private needs = new Map<string, {at: number; need: number}>();
  private ramNeeds = new Map<string, {at: number; need: number}>();
  /** RAM in use while each let-through run runs: the lowest seen and the most it grew from there, so memory freed after
   *  it was let through (idle engines unloading for it) does not hide what it took. */
  private ram = new Map<string, {low: number; growth: number; cold: boolean; sampled: boolean}>();
  private startFree = new Map<string, number>();
  private floors = new Map<string, number>();
  /** Runs whose load failed for memory: their models are not loaded, whichever of the sampler and the error is seen first. */
  private failedLoads = new Set<string>();
  constructor(private readonly now = () => Date.now()) {}

  /** One reading of the reserved total (limit - free) while a run runs. The first reading is its base. */
  sample(runId: string, used: number) {
    const current = this.samples.get(runId);
    this.samples.set(runId, current ? {base: current.base, peak: Math.max(current.peak, used)} : {base: used, peak: used});
  }
  /** A run is about to be sent to its worker: its models count as loaded there from now. Returns how to take that back
   *  when no job reached the worker. */
  starting(runId: string, workerId: string, capabilityId: string, light = false): () => void {
    this.failedLoads.delete(runId);this.waitingSince.delete(runId);
    if (light) { this.light.add(runId); return () => { this.light.delete(runId); }; }
    const before = this.warm.get(workerId);this.warm.set(workerId, capabilityId);
    return () => {
      if (this.warm.get(workerId) !== capabilityId) return;
      if (before === undefined) this.warm.delete(workerId);else this.warm.set(workerId, before);
    };
  }
  /** The worker reported an error for this run: its models do not count as loaded. A light pack leaves the big model. */
  loadFailed(runId: string, workerId: string) { if (!this.light.has(runId)) this.unloaded(workerId);this.failedLoads.add(runId); }
  /** The run stopped running: its growth (or undefined when never sampled), and unless it failed or is a light pack its
   *  workflow is what the worker holds now. */
  finished(runId: string, workerId: string, capabilityId: string): number | undefined {
    const s = this.samples.get(runId);this.samples.delete(runId);   // startFree stays: the error may be read after this
    const light = this.light.delete(runId);
    if (!this.failedLoads.delete(runId) && !light) this.warm.set(workerId, capabilityId);
    return s ? Math.max(0, s.peak - s.base) : undefined;
  }
  sampleRam(runId: string, used: number) {
    const s = this.ram.get(runId);
    if (!s) return;
    if (!s.cold && !s.sampled) s.low = used;   // let through behind the run that loads its models: that load is not its own
    s.low = Math.min(s.low, used);s.growth = Math.max(s.growth, used - s.low);s.sampled = true;
  }
  /** What a finished run took, once: nothing when it was never let through here or never sampled. */
  ramFinished(runId: string): {growth: number; cold: boolean} | undefined {
    const s = this.ram.get(runId);this.ram.delete(runId);
    return s?.sampled ? {growth: s.growth, cold: s.cold} : undefined;
  }
  /** The worker's models were unloaded (idle unload, memory relief, a failed load). */
  unloaded(workerId: string) { this.warm.delete(workerId); }
  note(runId: string) { return this.notes.get(runId)?.text; }
  /** The run waits for something else now (the graphics card): its 3 minutes start again when that is free. */
  forgetWait(runId: string) { this.waitingSince.delete(runId);this.notes.delete(runId); }
  /** An older run of this computer was held for memory in the last minute: it goes first. */
  olderWaits(run: Run): boolean {
    const t = this.now(), created = new Date(run.created_at ?? 0).getTime();
    return [...this.notes].some(([id, note]) => id !== run.id && t - note.at < 60_000 && note.created < created);
  }
  /** A run waited for memory in the last minute: idle workers on this computer unload at once (memory pressure).
   *  A run checked again refreshes it; one cancelled or started elsewhere lets it lapse by itself. */
  waiting(): boolean {
    const t = this.now();
    for (const [runId, note] of this.notes) { if (t - note.at < 60_000) return true; this.notes.delete(runId); this.waitingSince.delete(runId); }
    return false;
  }

  /** Learned from cold loads, raised to what a memory failure of this workflow showed it needs at least. */
  async need(pool: Pool, capabilityId: string): Promise<number> {
    const floor = this.floors.get(capabilityId) ?? 0, cached = this.needs.get(capabilityId);
    if (cached && this.now() - cached.at < 60_000) return Math.max(cached.need, floor);
    const rows = (await pool.query(`SELECT u.commit_growth AS g FROM run_usage u JOIN runs r ON r.workspace_id=u.workspace_id AND r.id=u.run_id
      WHERE r.capability_id=$1 AND u.commit_growth IS NOT NULL ORDER BY u.created_at DESC LIMIT ${SAMPLES}`, [capabilityId]).catch(() => ({rows: []}))).rows;
    const need = needFrom(rows.map((row: {g: string | number}) => Number(row.g)));
    this.needs.set(capabilityId, {at: this.now(), need});
    return Math.max(need, floor);
  }

  /** The RAM this workflow took in earlier runs that started the same way on this much RAM; before the first one, the
   *  size of its model files for a cold load (a warm one has them loaded already). */
  async ramNeed(pool: Pool, capabilityId: string, cold: boolean, total: number, estimate: () => Promise<number>): Promise<number> {
    const key = `${capabilityId}|${cold}|${total}`, cached = this.ramNeeds.get(key);
    if (cached && this.now() - cached.at < 60_000) return cached.need;
    const rows = (await pool.query(`SELECT u.ram_growth AS ram FROM run_usage u JOIN runs r ON r.workspace_id=u.workspace_id AND r.id=u.run_id
      WHERE r.capability_id=$1 AND u.cold=$2 AND u.ram_total=$3 AND u.ram_growth IS NOT NULL AND r.state='succeeded' ORDER BY u.created_at DESC LIMIT ${SAMPLES}`,
      [capabilityId, cold, total]).catch(() => ({rows: []}))).rows;
    const taken = rows.map((row: {ram: string | number}) => Number(row.ram)).sort((a, b) => a - b);
    const need = !cold ? taken[Math.floor(taken.length / 2)] ?? 0 : taken.length ? needFrom(taken) : await estimate().catch(() => 0);
    this.ramNeeds.set(key, {at: this.now(), need});
    return need;
  }

  /** May this pending run start on a worker of this computer? Records why not (the run's note) and how long it waited.
   *  `models` names a workflow's model set (modelFamily in gpu-lane.ts): a workflow sharing the set of the one the worker
   *  ran last (Ideogram create and edit) finds its models loaded too. */
  async room(pool: Pool, run: Run, workerId: string, read: () => Promise<CommitState | null>, models: (capabilityId: string) => string = id => id, gate?: RamGate): Promise<boolean> {
    const state = await read().catch(() => null);
    const need = state ? await this.need(pool, run.capability_id) : 0;
    const since = this.waitingSince.get(run.id) ?? this.now();
    const last = this.warm.get(workerId);
    const warm = last !== undefined && (last === run.capability_id || models(last) === models(run.capability_id)), waited = this.now() - since;
    const ram = gate ? await gate.read().catch(() => null) : null;
    let hold = gate?.held ?? (needMet(state, need, warm, waited) ? undefined : needNote(state!, need));
    if (hold === undefined && ram && waited < NEED_WAIT_MS) {
      const wanted = ramWanted(ram.total, await this.ramNeed(pool, run.capability_id, !warm, ram.total, gate!.estimate), waited);
      if (ram.free < wanted) hold = ramSentence(wanted, ram.free);
    }
    if (hold === undefined) {
      this.notes.delete(run.id);   // the clock stops only when the run is sent (starting): the card may still refuse it
      if (ram) this.ram.set(run.id, {low: ram.total - ram.free, growth: 0, cold: !warm, sampled: false});
      if (state) {
        this.samples.set(run.id, {base: state.limit - state.free, peak: state.limit - state.free});
        this.startFree.delete(run.id);this.startFree.set(run.id, state.free);
        if (this.startFree.size > 200) this.startFree.delete(this.startFree.keys().next().value!);   // the oldest starts
      }
      return true;
    }
    this.waitingSince.set(run.id, since);this.notes.set(run.id, {text: hold, at: this.now(), created: new Date(run.created_at ?? 0).getTime()});
    return false;
  }

  /** A run on this computer stopped with an error. A first computer-memory failure frees the worker and puts the run
   *  back to pending, where it waits for its need; anything else, or a second one, gives the error to fail it with. */
  async afterError(pool: Pool, run: Run, workerId: string, failure: string | undefined, here: boolean, free: () => Promise<unknown>):
    Promise<{retried: true} | {retried: false; error?: string}> {
    if (!here || !isComputerMemoryFailure(failure)) return {retried: false, error: failure};
    this.unloaded(workerId);this.failedLoads.add(run.id);   // free() below empties the worker, light pack or not
    const startFree = this.startFree.get(run.id);this.startFree.delete(run.id);
    if (startFree !== undefined) this.floors.set(run.capability_id, Math.max(this.floors.get(run.capability_id) ?? 0, startFree * FAILED_LOAD_FACTOR));
    await free().catch(() => undefined);
    const tried = Number((await pool.query("SELECT count(*)::int AS n FROM run_events WHERE workspace_id=$1 AND run_id=$2 AND state='retry_scheduled' AND detail->>'reason'='computer_memory'",
      [run.workspace_id, run.id])).rows[0]?.n ?? 0);
    if (tried >= 1) return {retried: false, error: memoryFailureReason(failure!)};
    const moved = await pool.query("UPDATE runs SET state='pending',remote_id=NULL,error=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2 AND state IN ('queued','running') RETURNING id",
      [run.workspace_id, run.id, "The computer ran out of memory while loading the model; models were unloaded and the run starts again once there is room."]);
    if (!moved.rowCount) return {retried: false, error: failure};
    await pool.query("INSERT INTO run_events(workspace_id,run_id,state,detail) VALUES($1,$2,'retry_scheduled',$3)",
      [run.workspace_id, run.id, JSON.stringify({reason: "computer_memory", error: failure})]);
    console.log(`[memory] run ${run.id} (${run.capability_id}) ran out of computer memory while loading; worker ${workerId} freed, run queued again`);
    return {retried: true};
  }
}
export const commitBook = new CommitBook();
