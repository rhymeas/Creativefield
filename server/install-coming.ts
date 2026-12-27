// Which of a tool's missing files are already on their way: in the running install job (model-install.ts) or still
// queued in the first setup (engine/first-setup.ts). Decided by the files themselves, so two tools that share their
// models never offer the same download twice.
import type {InstallItem, InstallJob} from "./model-install";

const key = (item: Pick<InstallItem, "kind" | "name">) => `${item.kind}:${item.name}`;
let queued: {workerId: string; keys: Set<string>} | undefined;

/** The first setup says what it will still fetch; an empty list when it ends. */
export function noteSetupFiles(workerId: string, items: readonly Pick<InstallItem, "kind" | "name">[]) {
  queued = items.length ? {workerId, keys: new Set(items.map(key))} : undefined;
}

/** The share of `items` (a tool's install plan on this worker) that is coming anyway. `now`: the running download
    holds some of it. A stopped, failed or restart-waiting job brings nothing, also not what is queued behind it. */
export function comingFiles(items: readonly InstallItem[], job: InstallJob | undefined, workerId: string) {
  const broken = job?.state === "failed" || job?.state === "stopped" || job?.state === "restart";
  const running = job && job.workerId === workerId && (job.state === "installing" || job.state === "restarting")
    ? new Set(job.items.map(key)) : undefined;
  const later = !broken && queued?.workerId === workerId ? queued.keys : undefined;
  const found = items.filter(item => running?.has(key(item)) || later?.has(key(item)));
  return {files: found.length, bytes: found.reduce((sum, item) => sum + item.bytes, 0), now: found.some(item => running?.has(key(item)))};
}
