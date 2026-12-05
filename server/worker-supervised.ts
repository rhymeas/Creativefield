/* What the server knows about each worker's supervisor, in memory ( pass 2). Kept apart from
   worker-heartbeat.ts so broken-worker.ts can use it without an import cycle.

   - noteHeartbeat: every accepted heartbeat (worker-heartbeat.ts).
   - supervised: a supervisor reported within SUPERVISED_MS; then it, not the server, restarts that worker.
   - requestRestart: broken-worker.ts asks for a restart after a broken failure; the next heartbeat answer carries it.
   - restartedSince: the supervisor's restart counter moved past the request and it runs again: the request is done. */
export const SUPERVISED_MS = 2 * 60_000;

type Seen = {at: number; restarts: number; state: string};
type Request = {after: string; reason: string; restartsBefore: number};
const seen = new Map<string, Seen>();
const origins = new Map<string, string>();   // normalised origin -> worker id
const requests = new Map<string, Request>();

const normal = (origin: string) => origin.replace(/\/$/, "").toLowerCase();
export function noteHeartbeat(workerId: string, beat: {restarts: number; state: string}, now = Date.now(), origin?: string) {
  seen.set(workerId, {at: now, restarts: beat.restarts, state: beat.state});
  if (origin) origins.set(normal(origin), workerId);
}
/** By address, for worker-restart.ts and worker-revive.ts: a supervisor reported recently, in any state. One that gave
 *  up still owns the worker: the server does not restart it either, so a bricked driver is not restarted all night. */
export function supervisedOrigin(origin: string, now = Date.now()): boolean {
  const id = origins.get(normal(origin)), last = id ? seen.get(id) : undefined;
  return !!last && now - last.at < SUPERVISED_MS;
}
export function supervised(workerId: string, now = Date.now()): boolean {
  const last = seen.get(workerId);
  return !!last && now - last.at < SUPERVISED_MS && last.state !== "given_up";
}
export function requestRestart(workerId: string, after: string, reason: string) {
  requests.set(workerId, {after, reason, restartsBefore: seen.get(workerId)?.restarts ?? 0});
}
export function pendingRestart(workerId: string): {after: string; reason: string} | undefined {
  const request = requests.get(workerId);
  return request && {after: request.after, reason: request.reason};
}
export function restartedSince(workerId: string): boolean {
  const request = requests.get(workerId), last = seen.get(workerId);
  if (!request || !last || last.restarts <= request.restartsBefore || last.state !== "running") return false;
  requests.delete(workerId);
  return true;
}
/** For tests: forget everything. */
export function forgetSupervisors() { seen.clear(); requests.clear(); origins.clear(); }
