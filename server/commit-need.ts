/* The memory a workflow needs to load, learned from its own runs on this computer, and what a run does when it is not
   there (, user 2026-12-04: "a product that works for everyone, not just optimized on my pc").

   Windows' commit limit (RAM + page file), not free RAM, decides whether a model loads: ComfyUI reserves a model's
   weights up front, and once programs have reserved the whole limit Windows refuses the next one. The worker then
   fails with "hostbuf_file_reader_read failed" while the task manager still shows free RAM (MiniMax H3 Image and Qwen
   Image 2.1 runs, 2026-12-04). The 10 % floor in memory-guard.ts cannot see that one H3 load reserves about 30 GB.

   One pending run on a worker of this computer:
     pending  -- free commit >= floor and >= its need (or its models are already loaded) -->  submitted
     pending  -- not enough free -->  waiting: idle workers unload, the run says how much it waits for
     waiting  -- enough free -->  submitted
     waiting  -- 10 minutes, or a need this computer can never free -->  submitted on the floor alone (never stuck)
     running  -- computer memory failure, first time -->  pending again, worker freed, reason in the run
     running  -- computer memory failure, second time -->  failed, with what helps
   Learning: a run's base is the reserved total when it is let through; the usage sampler (usage.ts) reads the commit
   charge while it runs, and the growth is stored in run_usage.commit_growth. A workflow's need is the median of its
   recent cold loads. A load that fails within seconds grows nothing anyone can see (2026-12-04, run 2308c3de: H3 Image
   failed twice with 15 GB free), so a memory failure teaches a lower bound instead: the model needs more than half as
   much again as was free when that run started. Its retry, and later runs of the workflow, wait for that. */
import type {Pool} from "pg";
import type {CommitState} from "./commit-charge";
import {isComputerMemoryFailure} from "../src/capabilities/memory-rescue";

const GB = 1e9;
const gb = (bytes: number) => (bytes / GB).toFixed(1);
/** A run waits this long at most for its need; then only the floor holds it (the retry still guards the start). */
export const NEED_WAIT_MS = 10 * 60_000;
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
 *  10 minutes of waiting or a need above 80 % of the whole limit (it can never be free here) never hold it. */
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

type Run = {id: string; workspace_id: string; capability_id: string};

/** What this server remembers between ticks: each running run's commit samples, which workflow each worker last
 *  finished (its models are loaded), how long each run has waited, and each workflow's need (read once a minute). */
export class CommitBook {
  private samples = new Map<string, {base: number; peak: number}>();
  private warm = new Map<string, string>();
  private waitingSince = new Map<string, number>();
  private notes = new Map<string, {text: string; at: number}>();
  private needs = new Map<string, {at: number; need: number}>();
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
  /** The run stopped running: its growth (or undefined when never sampled), and its workflow is now loaded on the worker. */
  finished(runId: string, workerId: string, capabilityId: string): number | undefined {
    const s = this.samples.get(runId);this.samples.delete(runId);   // startFree stays: the error may be read after this
    if (!this.failedLoads.delete(runId)) this.warm.set(workerId, capabilityId);
    return s ? Math.max(0, s.peak - s.base) : undefined;
  }
  /** The worker's models were unloaded (idle unload, memory relief, a failed load). */
  unloaded(workerId: string) { this.warm.delete(workerId); }
  note(runId: string) { return this.notes.get(runId)?.text; }
  /** A run waited for its need in the last minute: idle workers on this computer unload at once (memory pressure).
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

  /** May this pending run start on a worker of this computer? Records why not (the run's note) and how long it waited.
   *  `models` names a workflow's model set (modelFamily in gpu-lane.ts): a workflow sharing the set of the one the worker
   *  ran last (Ideogram create and edit) finds its models loaded too. */
  async room(pool: Pool, run: Run, workerId: string, read: () => Promise<CommitState | null>, models: (capabilityId: string) => string = id => id): Promise<boolean> {
    const state = await read().catch(() => null);
    const need = state ? await this.need(pool, run.capability_id) : 0;
    const since = this.waitingSince.get(run.id) ?? this.now();
    const last = this.warm.get(workerId);
    if (needMet(state, need, last !== undefined && (last === run.capability_id || models(last) === models(run.capability_id)), this.now() - since)) {
      this.waitingSince.delete(run.id);this.notes.delete(run.id);
      if (state) {
        this.samples.set(run.id, {base: state.limit - state.free, peak: state.limit - state.free});
        this.startFree.delete(run.id);this.startFree.set(run.id, state.free);
        if (this.startFree.size > 200) this.startFree.delete(this.startFree.keys().next().value!);   // the oldest starts
      }
      return true;
    }
    this.waitingSince.set(run.id, since);this.notes.set(run.id, {text: needNote(state!, need), at: this.now()});
    return false;
  }

  /** A run on this computer stopped with an error. A first computer-memory failure frees the worker and puts the run
   *  back to pending, where it waits for its need; anything else, or a second one, gives the error to fail it with. */
  async afterError(pool: Pool, run: Run, workerId: string, failure: string | undefined, here: boolean, free: () => Promise<unknown>):
    Promise<{retried: true} | {retried: false; error?: string}> {
    if (!here || !isComputerMemoryFailure(failure)) return {retried: false, error: failure};
    this.unloaded(workerId);this.failedLoads.add(run.id);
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
