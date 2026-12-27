// Which of a tool's missing files are already on their way: in the running install job (model-install.ts), in an
// install that waits its turn (install-queue.ts) or still to come in the first setup (engine/first-setup.ts). Decided by the files themselves, so two tools that share their
// models never offer the same download twice.
import {waitingInstalls} from "./install-queue";
import type {InstallItem, InstallJob} from "./model-install";

const key = (item: Pick<InstallItem, "kind" | "name">) => `${item.kind}:${item.name}`;
let queued: {workerId: string; keys: Set<string>} | undefined;

/** The first setup says what it will still fetch; an empty list when it ends. */
export function noteSetupFiles(workerId: string, items: readonly Pick<InstallItem, "kind" | "name">[]) {
  queued = items.length ? {workerId, keys: new Set(items.map(key))} : undefined;
}

/** The share of `items` (a tool's install plan on this worker) that is coming anyway. `now`: the running download
    holds some of it. A stopped, failed or restart-waiting job brings nothing, also not what the first setup still has
    behind it; an install waiting in line starts whatever happens to the one before. */
export function comingFiles(items: readonly InstallItem[], job: InstallJob | undefined, workerId: string) {
  const broken = job?.state === "failed" || job?.state === "stopped" || job?.state === "restart";
  const running = job && job.workerId === workerId && (job.state === "installing" || job.state === "restarting")
    ? new Set(job.items.map(key)) : undefined;
  const later = !broken && queued?.workerId === workerId ? queued.keys : undefined;
  const waiting = new Set(waitingInstalls().filter(entry => entry.workerId === workerId).flatMap(entry => entry.items.map(key)));
  const found = items.filter(item => running?.has(key(item)) || later?.has(key(item)) || waiting.has(key(item)));
  return {files: found.length, bytes: found.reduce((sum, item) => sum + item.bytes, 0), now: found.some(item => running?.has(key(item)))};
}
