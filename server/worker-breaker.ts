/* A worker that keeps failing, or stops answering, gets no more runs ( pass 1,; user 2026-12-05
   "how do we handle this if you are not there and we ship it and it runs in production").

   Before this, the server sent every next run to a worker whose process was broken (alive, /system_stats 200, every
   render failing with the same NVENC/CUDA error), and a run for a worker that never answered again stayed pending or
   submission_unknown forever. broken-worker.ts restarts a broken worker of this computer; another computer's worker is
   never touched, so the server stops routing to it instead and says so at once.

   The state is derived from what is already stored, so nothing can drift: the worker's last two finished runs that
   reached it (remote_id set; runs this breaker failed never reached it) and its probe record (workers.inventory).
     closed             default; runs are sent as usual
     open (broken)      the last two finished runs both failed with a broken-worker error (isBrokenWorkerFailure).
                        Each pending run of it fails at once with the reason and what to do.
       -> passes        the failed job is gone from the worker's /history: a restart empties it, so a new process runs
       -> half-open     HALF_OPEN_MS after the last broken failure: one run at a time goes through as the trial;
                        a success closes it (the last finished run is then a success), a broken failure opens it again
     restarting         the probe reads it offline but it answered within UNREACHABLE_MS: pending runs wait, with one
                        event "Waiting for <worker> to start again" (submission takes them, run-submission.ts)
     open (unreachable) the probe reads it offline and it last answered more than UNREACHABLE_MS ago: pending runs fail
                        with how long it has been silent; a submission_unknown run fails after UNKNOWN_OFFLINE_MS
       -> closed        the probe reads it online again
   Forbidden: sending a run to a worker broken-worker.ts holds (execution checks that first); touching any process;
   failing a run without a reason the person can act on. Stall rule (CONVE-2997): sign of life = a success, a new
   process, or the probe; limits = HALF_OPEN_MS / UNREACHABLE_MS / UNKNOWN_OFFLINE_MS; freed = the waiting runs. */
import type {Pool} from "pg";
import {isBrokenWorkerFailure} from "./broken-worker";
import {RESTART_WAIT_MS, waitsForWorker} from "../src/capabilities/worker-restart-wait";

export const HALF_OPEN_MS = 10 * 60_000;
export const UNREACHABLE_MS = RESTART_WAIT_MS;
export const UNKNOWN_OFFLINE_MS = 60 * 60_000;

type Run = {id: string; workspace_id: string; state: string; updated_at?: string | Date | null};
type Worker = {id: string; workspace_id: string; name?: string | null; kind?: string | null; enabled?: boolean | null;
  inventory?: {online?: boolean; lastOnlineAt?: string; probeFailures?: number} | null; checked_at?: string | Date | null};
type Finished = {id: string; state: string; error: string | null; remote_id: string; updated_at: string | Date};
/** What the breaker decided for one pending run: send it, let it wait a moment (a trial is in flight), or fail it. */
export type Verdict = {send: true} | {send: false; wait: true} | {send: false; fail: string};

const time = (value: string | Date | null | undefined) => value ? new Date(value).getTime() : NaN;
const label = (worker: Worker) => worker.name?.trim() || "The worker";
/** "for 25 minutes", or "for a long time" when the probe never recorded it online. */
const silence = (ms: number) => !Number.isFinite(ms) ? "for a long time" : `for ${minutes(ms)}`;
const minutes = (ms: number) => ms < 90 * 60_000 ? `${Math.max(1, Math.round(ms / 60_000))} minutes` : `${Math.round(ms / 3_600_000)} hours`;

export function brokenReason(worker: Worker, failure: string): string {
  const words = failure.length > 300 ? `${failure.slice(0, 300)}…` : failure;
  return `${label(worker)} is broken: its last two runs failed the same way, so it gets no more runs for now. Restart its ComfyUI or its computer, then try again. It is tried again by itself once it restarts or in ${HALF_OPEN_MS / 60_000} minutes. Worker: ${words}`;
}
export function unreachableReason(worker: Worker, silentMs: number): string {
  return `${label(worker)} has not answered ${silence(silentMs)}. Start it or check its network, then try again.`;
}
export function unknownOfflineReason(worker: Worker, silentMs: number): string {
  return `${label(worker)} has not answered ${silence(silentMs)}, so whether it ran this cannot be confirmed. Try again once it is back.`;
}

/** How long the worker has been silent, when the probe reads it offline; otherwise undefined. A Comfy Cloud worker
 *  (probed only while the server holds its key) and a disabled one (not probed) keep a stale record, so they are left out. */
export function silentFor(worker: Worker, now: number): number | undefined {
  const inventory = worker.inventory;
  if (!inventory || inventory.online !== false || worker.kind === "cloud" || worker.enabled === false) return undefined;
  if (Number(inventory.probeFailures ?? 0) < 2) return undefined;
  const last = time(inventory.lastOnlineAt);
  return Number.isFinite(last) ? now - last : Infinity;
}

export {waitsForWorker};
export function restartWaitReason(worker: Worker): string {
  return `Waiting for ${worker.name?.trim() || "the worker"} to start again`;
}

type Deps = {now?: () => number};
/** What the worker list and the run loop both see (src/team/state.ts treats broken and unreachable as offline). */
export type BreakerStatus = {state: "closed" | "broken" | "trial" | "unreachable"; reason?: string; failedRunId?: string; failedRemoteId?: string};
const ACTIVE = ["pending", "submitting", "submission_unknown", "queued", "running", "cancel_requested"];

export class WorkerBreaker {
  /** Per worker: the failed run after which a new process was seen, so its history is not asked again. */
  private restarted = new Map<string, string>();
  /** Per worker in half-open: the one trial run given after a failure. Claimed without an await in between, so two
   *  runs checked at the same moment can never both become the trial. */
  private trials = new Map<string, {run: string; after: string}>();
  /** Runs whose wait for a restarting worker was already said (one event per run). */
  private announced = new Set<string>();
  constructor(private readonly deps: Deps = {}) {}

  /** Whether this pending run waits for its worker to start again (develop-routes.ts shows it on the tile). */
  waitingForWorker(runId: string): boolean { return this.announced.has(runId); }

  /** A new process was seen after this failed run (its supervisor restarted it, worker-heartbeat.ts): runs go to it again. */
  markRestarted(worker: {workspace_id: string; id: string}, failedRunId: string) { this.restarted.set(`${worker.workspace_id}:${worker.id}`, failedRunId); }

  /** The worker's last two finished runs that reached it (runs this breaker failed never did); index runs_worker_recent. */
  private async finished(pool: Pool, worker: Worker): Promise<Finished[]> {
    return (await pool.query("SELECT id,state,error,remote_id,updated_at FROM runs WHERE workspace_id=$1 AND worker_id=$2 AND state IN ('succeeded','failed') AND remote_id IS NOT NULL ORDER BY updated_at DESC LIMIT 2",
      [worker.workspace_id, worker.id])).rows as Finished[];
  }

  /** The breaker state from what is stored: one query, no call to the worker. */
  async status(pool: Pool, worker: Worker): Promise<BreakerStatus> {
    const now = (this.deps.now ?? Date.now)();
    const silent = silentFor(worker, now);
    if (silent !== undefined && silent > UNREACHABLE_MS) return {state: "unreachable", reason: unreachableReason(worker, silent)};
    const [last, before] = await this.finished(pool, worker);
    if (!last || !before || last.state !== "failed" || before.state !== "failed" || !isBrokenWorkerFailure(last.error) || !isBrokenWorkerFailure(before.error)) return {state: "closed"};
    if (this.restarted.get(`${worker.workspace_id}:${worker.id}`) === last.id) return {state: "closed"};
    return {state: now - time(last.updated_at) < HALF_OPEN_MS ? "broken" : "trial", reason: brokenReason(worker, last.error ?? ""), failedRunId: last.id, failedRemoteId: last.remote_id};
  }

  /** Decide for one pending run of this worker. `call` reaches the worker (only used to see whether it restarted). */
  async pending(pool: Pool, run: Run, worker: Worker, call: (path: string) => Promise<Response>): Promise<Verdict> {
    const status = await this.status(pool, worker), key = `${worker.workspace_id}:${worker.id}`;
    if (status.state === "closed" && waitsForWorker(worker, (this.deps.now ?? Date.now)())) {
      if (!this.announced.has(run.id)) {
        this.announced.add(run.id);
        // The set lives in memory: after an app restart the run's history may already say it (seen 2026-12-10).
        const said = await pool.query("SELECT 1 FROM run_events WHERE workspace_id=$1 AND run_id=$2 AND detail->>'waiting'='worker' LIMIT 1",
          [run.workspace_id, run.id]).catch(() => ({rowCount: 0}));
        if (!said.rowCount) await pool.query("INSERT INTO run_events(workspace_id,run_id,state,detail) VALUES($1,$2,'pending',$3)",
          [run.workspace_id, run.id, JSON.stringify({waiting: "worker", detail: restartWaitReason(worker)})]).catch(() => undefined);
      }
      return {send: false, wait: true};
    }
    this.announced.delete(run.id);
    if (status.state === "closed") return {send: true};
    if (status.state === "unreachable") return {send: false, fail: status.reason!};
    // Open or half-open. A restart empties the worker's history: the failed job gone means a new process.
    try {
      const response = await call(`/history/${encodeURIComponent(status.failedRemoteId!)}`);
      if (response.ok && !(status.failedRemoteId! in ((await response.json()) as Record<string, unknown>))) {
        this.restarted.set(key, status.failedRunId!);
        return {send: true};
      }
    } catch { /* not answering: the unreachable rule takes over once the probe agrees */ }
    if (status.state === "broken") return {send: false, fail: status.reason!};
    // Half-open: one trial per failure. The others wait for its outcome instead of failing.
    const claimed = this.trials.get(key);
    if (!claimed || claimed.after !== status.failedRunId || claimed.run === run.id) {
      this.trials.set(key, {run: run.id, after: status.failedRunId!});
      return {send: true};
    }
    // A trial that ended without a finished result (cancelled, deleted) frees the claim for the next run.
    const trial = (await pool.query("SELECT state FROM runs WHERE workspace_id=$1 AND id=$2", [worker.workspace_id, claimed.run])).rows[0] as {state: string} | undefined;
    if (trial && ACTIVE.includes(trial.state)) return {send: false, wait: true};
    if (this.trials.get(key) !== claimed) return {send: false, wait: true};   // another run took the freed claim meanwhile
    this.trials.set(key, {run: run.id, after: status.failedRunId!});
    return {send: true};
  }

  /** A submission_unknown run of a worker silent for longer than UNKNOWN_OFFLINE_MS: the reason to fail it with. */
  unknownExpired(run: Run, worker: Worker): string | undefined {
    if (run.state !== "submission_unknown") return undefined;
    const silent = silentFor(worker, (this.deps.now ?? Date.now)());
    return silent !== undefined && silent > UNKNOWN_OFFLINE_MS ? unknownOfflineReason(worker, silent) : undefined;
  }

  /** The one place a run of this breaker fails: only from the state it was read in, with an event for its history. */
  async fail(pool: Pool, run: Run, reason: string): Promise<void> {
    const moved = await pool.query("UPDATE runs SET state='failed',error=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2 AND state=$4 RETURNING id",
      [run.workspace_id, run.id, reason, run.state]);
    if (!moved.rowCount) return;
    await pool.query("INSERT INTO run_events(workspace_id,run_id,state,detail) VALUES($1,$2,'failed',$3)",
      [run.workspace_id, run.id, JSON.stringify({reason: "worker_breaker", error: reason})]);
    console.log(`[worker] run ${run.id} failed without being sent: ${reason}`);
  }

  /** Execution's hook for a pending run: true when the run must not be sent now (it was failed, or waits for a trial). */
  async stopsPending(pool: Pool, run: Run, worker: Worker, call: (path: string) => Promise<Response>): Promise<boolean> {
    const verdict = await this.pending(pool, run, worker, call);
    if (verdict.send) return false;
    if ("fail" in verdict) await this.fail(pool, run, verdict.fail);
    return true;
  }

  /** Execution's hook before reconciling a run: true when it was failed here and needs no reconciling. */
  async closesUnknown(pool: Pool, run: Run, worker: Worker): Promise<boolean> {
    const reason = this.unknownExpired(run, worker);
    if (!reason) return false;
    await this.fail(pool, run, reason);
    return true;
  }
}
export const workerBreaker = new WorkerBreaker();
