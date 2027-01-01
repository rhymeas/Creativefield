/** A worker being started again takes runs; they wait for it (user 2026-12-10: "fix bugs or missing features along
 *  the way if the experience expects it"). The app brings a dead worker of this computer back by itself in about four
 *  minutes (server/worker-revive.ts); before this, the screen read it as offline and the server turned the run away.
 *
 *  One rule for the server (run-submission.ts, worker-breaker.ts) and the screen (src/team/state.ts):
 *    waiting   the probe reads it offline, it answered within RESTART_WAIT_MS, it is enabled and not Comfy Cloud.
 *              Readiness is checked against what its last good probe found (`inventory.lastKnown`, server/workers.ts);
 *              a pending run waits with "Waiting for <worker> to start again".
 *    offline   past RESTART_WAIT_MS: the breaker fails its pending runs with how long it has been silent. */
import type {WorkerInventory} from "./types";

export const RESTART_WAIT_MS = 10 * 60_000;
/** How long an install waits for the ComfyUI it restarted. Also how long a start without a process id counts as
 *  under way (server/worker-restart.ts). */
export const RELAUNCH_WAIT_MS = 3 * 60_000;

type Waitable = {kind?: string | null; enabled?: boolean | null; inventory?: {online?: boolean; lastOnlineAt?: string} | null};

export function waitsForWorker(worker: Waitable, now: number): boolean {
  const inventory = worker.inventory;
  if (!inventory || inventory.online !== false || worker.kind === "cloud" || worker.enabled === false) return false;
  const last = inventory.lastOnlineAt ? new Date(inventory.lastOnlineAt).getTime() : NaN;
  return Number.isFinite(last) && now - last <= RESTART_WAIT_MS;
}

/** The inventory to judge readiness on while the worker is being started again, or undefined when it is not. */
export function inventoryWhileRestarting(worker: Omit<Waitable, "inventory"> & {inventory?: WorkerInventory | null}, now: number): WorkerInventory | undefined {
  const inventory = worker.inventory;
  if (!inventory?.lastKnown || !waitsForWorker(worker, now)) return undefined;
  return {...inventory, ...inventory.lastKnown, online: true, objectInfoChecked: true};
}
