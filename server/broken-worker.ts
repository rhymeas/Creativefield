/* A worker whose process broke restarts by itself (, user 2026-12-05 "yes, build the automatic worker restart").

   Seen 2026-12-04 on the HyperFlow worker :8309: after an earlier out-of-memory there, every ReCaVSR upscale failed at
   avcodec_open2("hevc_nvenc") until someone restarted the worker by hand (run cbd972fb failed, ea92eb52 after the
   restart succeeded). Unloading models does not help such a process; only a new one does. Try again alone failed the
   same way every time.

   One run on a worker of this computer (memory failures go first to commit-need.ts, which unloads and retries):
     running  -- broken-worker failure, first time for this run  -->  pending; worker held; worker restarted
     held     -- the worker answers /system_stats again          -->  released; the run starts again
     held     -- not restarted, and the worker still answers    -->  released at once (a live ComfyUI busy with another
                                                                      job: runs queue there; a broken one fails the run
                                                                      a second time)
     held     -- anything else without an answer (script failed, -->  still held: nothing answers there, and a run sent
                 no launch, ComfyUI gone, supervisor silent)          now is lost (submission_unknown)
     held     -- no answer after RESTART_WAIT_MS, and the start -->  the run fails with its reason, released
                 script failed or the monitor still reads it online
     held     -- no answer after RESTART_WAIT_MS, recorded      -->  released; the run stays pending with the others, and
                 offline by the monitor                              worker-breaker.ts sends them once it answers, or ends
                                                                      them 10 min after its last answer
     running  -- broken-worker failure, second time for this run -->  failed, with what was tried
   Held means no pending run of that worker is sent to it. The restart itself is worker-restart.ts (this computer only,
   once per worker in 15 minutes), and never while another job runs or waits on that worker: it would end that job. Stall rule (CONVE-2997): sign of life = the worker's /system_stats; limit =
   RESTART_WAIT_MS; then the hold ends and the run that broke it fails or is left to the breaker's own limit, so nothing
   waits forever. */
import type {Pool} from "pg";
import {commitBook} from "./commit-need";
import {restartFrozenWorker,SCRIPT_FAILED,watchScript} from "./worker-restart";
import {requestRestart, restartedSince, supervised} from "./worker-supervised";
import {systemStats} from "../scripts/comfy-system-stats.mjs";

/** The worker's words for a process that stays broken until it is restarted: the hardware video encoder no longer
 *  opens (the CUDA context behind it is gone), or CUDA reports a sticky error that ends every later kernel. */
export const isBrokenWorkerFailure = (error?: string | null) =>
  !!error && /avcodec_open2\(\s*["']?\w*nvenc|OpenEncodeSessionEx failed|CUDA error: (an illegal memory access|unspecified launch failure|misaligned address)|cudaErrorIllegalAddress|cudaErrorLaunchFailure|CUBLAS_STATUS_EXECUTION_FAILED/i.test(error);

/** How long a held worker may take to answer again after its restart. */
export const RESTART_WAIT_MS = 5 * 60_000;
const POLL_MS = 3_000;

export function brokenWorkerReason(failure: string): string {
  return `The worker broke and was restarted, and the run failed the same way again. Restart ComfyUI by hand or the computer, then try again. Worker: ${failure}`;
}

export function brokenWorkerSilentReason(): string {
  return `The worker broke and has not answered for ${RESTART_WAIT_MS / 60_000} minutes. Start ComfyUI again, then try again.`;
}

type Run = {id: string; workspace_id: string; capability_id: string};
type Worker = {id: string; origin: string};
type Deps = {restart?: (origin: string) => Promise<string>; answers?: (origin: string) => Promise<boolean>; busy?: (origin: string) => Promise<boolean>;
  supervisor?: {supervised: (id: string) => boolean; ask: (id: string, after: string, reason: string) => void; restarted: (id: string) => boolean};
  wait?: (ms: number) => Promise<unknown>; now?: () => number};

const answersAt = async (origin: string) => {
  try { return (await systemStats(origin, url => fetch(url, {signal: AbortSignal.timeout(3_000)}))).ok; } catch { return false; }
};
/** Another job runs or waits on the worker: a restart would end it, so this run is not worth that. A queue that cannot
 *  be read counts as busy: a ComfyUI blocked by a running job times out too. Only a refused connection (nothing
 *  listens) has no job to protect. The failed job itself has already left the queue. */
const busyAt = async (origin: string) => {
  try {
    const queue = await (await fetch(`${origin}/queue`, {signal: AbortSignal.timeout(5_000)})).json() as {queue_running?: unknown[]; queue_pending?: unknown[]};
    return (queue.queue_running?.length ?? 0) + (queue.queue_pending?.length ?? 0) > 0;
  } catch (error) { return (error as {cause?: {code?: string}}).cause?.code !== "ECONNREFUSED"; }
};

/** The monitor still reads the worker online, so a pending run would be sent there now. */
const readsOnline = async (pool: Pool, run: Run, worker: Worker) =>
  (await pool.query("SELECT inventory FROM workers WHERE workspace_id=$1 AND id=$2", [run.workspace_id, worker.id])).rows[0]?.inventory?.online !== false;

export class BrokenWorkers {
  private held = new Map<string, Promise<void>>();
  constructor(private readonly deps: Deps = {}) {}

  /** No pending run is sent to this worker while it restarts. */
  holding(workerId: string): boolean { return this.held.has(workerId); }

  /** The restart of a held worker, finished (for tests and logs). */
  settled(workerId: string): Promise<void> { return this.held.get(workerId) ?? Promise.resolve(); }

  /** A run on this computer stopped with an error that is not a memory failure. A first broken-worker failure holds the
   *  worker, puts the run back to pending and restarts the worker; a second one gives the error to fail the run with. */
  async afterError(pool: Pool, run: Run, worker: Worker, failure: string | undefined, here: boolean):
    Promise<{retried: true} | {retried: false; error?: string}> {
    if (!here || !isBrokenWorkerFailure(failure)) return {retried: false, error: failure};
    const tried = Number((await pool.query("SELECT count(*)::int AS n FROM run_events WHERE workspace_id=$1 AND run_id=$2 AND state='retry_scheduled' AND detail->>'reason'='broken_worker'",
      [run.workspace_id, run.id])).rows[0]?.n ?? 0);
    if (tried >= 1) return {retried: false, error: brokenWorkerReason(failure!)};
    const moved = await pool.query("UPDATE runs SET state='pending',remote_id=NULL,error=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2 AND state IN ('queued','running') RETURNING id",
      [run.workspace_id, run.id, "The worker broke; the run starts again once it answers."]);
    if (!moved.rowCount) return {retried: false, error: failure};
    await pool.query("INSERT INTO run_events(workspace_id,run_id,state,detail) VALUES($1,$2,'retry_scheduled',$3)",
      [run.workspace_id, run.id, JSON.stringify({reason: "broken_worker", error: failure})]);
    commitBook.unloaded(worker.id);
    if (!this.held.has(worker.id)) this.held.set(worker.id, this.restart(pool, worker, run).catch(error => console.error(`[worker] the restart wait for ${worker.origin} ended with an error: ${error instanceof Error ? error.message : String(error)}`)));
    return {retried: true};
  }

  private async restart(pool: Pool, worker: Worker, run: Run) {
    const restart = this.deps.restart ?? restartFrozenWorker, answers = this.deps.answers ?? answersAt, busy = this.deps.busy ?? busyAt;
    const wait = this.deps.wait ?? (ms => new Promise(resolve => setTimeout(resolve, ms))), now = this.deps.now ?? Date.now;
    const supervisor = this.deps.supervisor ?? {supervised, ask: requestRestart, restarted: restartedSince};
    try {
      const until = now() + RESTART_WAIT_MS;
      let scriptFailed = () => false;
      if (supervisor.supervised(worker.id)) {
        // Its supervisor owns restarts (worker-supervised.ts): ask it, and hold until it reports a restart.
        supervisor.ask(worker.id, run.id, "The worker broke on a run (broken-worker.ts).");
        console.log(`[worker] run ${run.id} (${run.capability_id}) hit a broken worker at ${worker.origin}: restart asked of its supervisor`);
        while (now() < until && !supervisor.restarted(worker.id)) await wait(POLL_MS);
      } else {
        const outcome = await busy(worker.origin) ? "not restarted: another job runs or waits on it"
          : await restart(worker.origin).catch(error => `not restarted: ${error instanceof Error ? error.message : String(error)}`);
        console.log(`[worker] run ${run.id} (${run.capability_id}) hit a broken worker at ${worker.origin}: ${outcome}`);
        /* A script that failed at once comes back as the restart's error: ComfyUI was stopped. */
        const failedAtOnce = outcome.includes(SCRIPT_FAILED), failedLater = watchScript(worker.origin);
        scriptFailed = () => failedAtOnce || failedLater();
        await wait(POLL_MS);   // an old or dying process may still answer for a moment while it stops
        /* Nothing was restarted and ComfyUI is alive: its runs go on at once. */
        if (!outcome.startsWith("restarted") && !failedAtOnce && await answers(worker.origin)) return;
      }
      let back = await answers(worker.origin);
      while (!back && now() < until) { await wait(POLL_MS); back = await answers(worker.origin); }
      /* A worker recorded offline gets no run: it waits there, and the breaker ends it (worker-breaker.ts). */
      const fail = !back && (scriptFailed() || await readsOnline(pool, run, worker));
      if (fail) await this.failWaiting(pool, run, scriptFailed() ? `${SCRIPT_FAILED} Then try again.` : brokenWorkerSilentReason());
      console.log(`[worker] ${worker.origin} ${back ? "answers again; its runs go on" : `gave no answer in ${RESTART_WAIT_MS / 60_000} min; ${fail ? "the run that broke it failed" : "its runs wait for it"}`}`);
    } finally {
      this.held.delete(worker.id);
    }
  }

  /** The held run is not sent to a ComfyUI that never answered again. */
  private async failWaiting(pool: Pool, run: Run, reason: string) {
    const moved = await pool.query("UPDATE runs SET state='failed',error=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2 AND state='pending' RETURNING id", [run.workspace_id, run.id, reason]);
    if (moved.rowCount) await pool.query("INSERT INTO run_events(workspace_id,run_id,state,detail) VALUES($1,$2,'failed',$3)", [run.workspace_id, run.id, JSON.stringify({reason: "broken_worker", error: reason})]);
  }
}
export const brokenWorkers = new BrokenWorkers();

/** A job its worker no longer has (not queued, running or in history: ComfyUI restarted, for example the supervisor
 *  ending a job on a dead card, supervisor-machine.mjs) runs once more by itself instead of failing; a second loss
 *  fails it. Never on a cloud worker: a second paid render needs the person's go. */
export async function retryLostJob(pool: Pool, run: Run, kind: string): Promise<boolean> {
  if (kind === "cloud") return false;
  const tried = Number((await pool.query("SELECT count(*)::int AS n FROM run_events WHERE workspace_id=$1 AND run_id=$2 AND state='retry_scheduled' AND detail->>'reason'='lost_job'",
    [run.workspace_id, run.id])).rows[0]?.n ?? 0);
  if (tried >= 1) return false;
  const moved = await pool.query("UPDATE runs SET state='pending',remote_id=NULL,error=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2 AND state IN ('queued','running') RETURNING id",
    [run.workspace_id, run.id, "The worker restarted and lost this job; it starts again by itself."]);
  if (!moved.rowCount) return false;
  await pool.query("INSERT INTO run_events(workspace_id,run_id,state,detail) VALUES($1,$2,'retry_scheduled',$3)", [run.workspace_id, run.id, JSON.stringify({reason: "lost_job"})]);
  console.log(`[runs] ${run.id} (${run.capability_id}): its worker lost the job (restarted); it runs once more`);
  return true;
}

/** Every error of a run on a worker: a memory failure first (unload and retry, commit-need.ts), then a broken worker
 *  (restart and retry, above); anything else, or a second time, fails the run with the error returned. */
export async function afterWorkerError(pool: Pool, run: Run, worker: Worker, failure: string | undefined, here: boolean, free: () => Promise<unknown>) {
  const memory = await commitBook.afterError(pool, run, worker.id, failure, here, free);
  if (memory.retried || memory.error !== failure) return memory;
  return brokenWorkers.afterError(pool, run, worker, failure, here);
}
