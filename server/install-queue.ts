// Installs that wait their turn (model-install.ts runs one job at a time). One order for everything that installs: a
// tool's Install, the Film Studio, a setup file, the first setup, the resume at app start and the optional files.
//
//   free --claim--> held (from before the first await until the job ends, or the start gave up) --release--> next in line
//   waiting --Remove--> gone (nothing starts)
//
// A waiting install computes what it needs only when its turn comes. The line itself is kept in memory; what has to
// come back after the app was closed is kept by server/pending-install.ts.
import type {InstallItem, InstallJob} from "./model-install";

export const OFFLINE = "ComfyUI is not answering. Start it, then press Try again.";
export const REMOVED_WORKER = "That ComfyUI was removed, so nothing was installed. Connect one, then press Install again.";

type Files = readonly Pick<InstallItem, "kind" | "name">[];
export type Asked = {capabilityId: string; workerId: string; title: string; items: Files; /** The drive the person chose. */ drive?: string};
/** `adopted`: a job holds the turn now and releases it when it ends. `stopped` and `removed`: the person said so
    while the job was still being prepared. */
export type Turn = {asked?: Asked; adopted: boolean; stopped?: boolean; removed?: boolean; release: () => void};
type Waiting = Asked & {start: (turn: Turn) => Promise<unknown>; failed: (error: Error) => void; removed?: () => void};
type Which = {capabilityId: string; workerId: string; title?: string; items?: Files};

let holder: Turn | undefined, starting: {entry: Waiting; turn: Turn} | undefined, changed = () => {};
const line: Waiting[] = [];

const within = (some: Files, all: Files) => some.every(item => all.some(found => found.kind === item.kind && found.name === item.name));

/** `wanted` is the install `known` already stands for: the same tool on the same ComfyUI. A setup file is told apart by
    its name and, where both say their files, by those too: two files of one name are two installs. */
export const sameInstall = (known: Which, wanted: Which) => known.capabilityId === wanted.capabilityId && known.workerId === wanted.workerId
  && (known.capabilityId !== "setup" || (!known.title || !wanted.title || known.title === wanted.title)
    && (!known.items?.length || !wanted.items?.length || within(wanted.items, known.items)));

export const onQueueChange = (listener: () => void) => { changed = listener; };
/** Installs that have not become the running job yet, first come first. */
export const waitingInstalls = (): Asked[] => starting && !starting.turn.adopted && !starting.turn.removed ? [starting.entry, ...line] : [...line];
/** What is being prepared or runs right now. */
export const holding = () => holder?.asked;

/** The turn, when nothing runs or prepares to; taken before the caller's first await, so two can never both pass. */
export function claimTurn(asked?: Asked): Turn | undefined {
  if (holder) return undefined;
  const turn: Turn = {asked, adopted: false, release: () => { if (holder !== turn) return; holder = undefined; void next(); }};
  return holder = turn;
}

/** The person pressed Stop: the running job no longer stands for its tool, so Continue can be asked for right away. */
export function forgetRunning() { if (holder) { holder.stopped = true; holder.asked = undefined; } }

/** Asked for already. Files another install happens to fetch do not count: if that one fails, this one must still run. */
export function alreadyAsked(asked: Asked) {
  return [...(holder?.asked ? [holder.asked] : []), ...waitingInstalls()].some(found => sameInstall(found, asked));
}

export function joinLine(entry: Waiting) {
  line.push(entry);
  void next();
  changed();
}

/** The person removes one waiting install; false when none waits (it runs already, or it is gone). */
export function leaveLine(which: Which) {
  let left = false;
  if (starting && !starting.turn.adopted && !starting.turn.removed && sameInstall(starting.entry, which)) {
    /* Still being prepared: it no longer stands for its tool, so the next press is not swallowed. */
    starting.turn.removed = left = true;
    starting.turn.asked = undefined;
  } else {
    const at = line.findIndex(entry => sameInstall(entry, which));
    if (at >= 0) { line.splice(at, 1)[0].removed?.(); left = true; }
  }
  changed();
  return left;
}

/** Runs `start` at this caller's turn and hands its result back: for the app's own chains, which wait for it.
    Removed by the person while it waited: undefined, as when there is nothing to fetch. */
export function inTurn<T>(asked: Asked, start: (turn: Turn) => Promise<T>): Promise<T | undefined> {
  return new Promise<T | undefined>((resolve, reject) => {
    let own: Turn | undefined;
    joinLine({...asked, start: turn => (own = turn, start(turn)).then(resolve),
      failed: error => own?.removed ? resolve(undefined) : reject(error), removed: () => resolve(undefined)});
  });
}

async function next() {
  if (!line.length) return;
  const turn = claimTurn(line[0]);
  if (!turn) return;
  const current = starting = {entry: line.shift()!, turn};
  try { await current.entry.start(turn); }
  catch (error) { current.entry.failed(error as Error); }
  finally {
    if (starting === current) starting = undefined;
    if (!turn.adopted) turn.release();
    changed();
  }
}

const OPEN = ["failed", "stopped", "restart"];

/** The next job takes the place of the last one; a failed, stopped or restart-waiting one stays beside it until its
    tool is installed again or lacks nothing any more, so it never vanishes unseen. */
export function carryOver(previous: InstallJob | undefined, job: InstallJob): InstallJob {
  const open = previous && OPEN.includes(previous.state) ? [{...previous, earlier: undefined, waiting: undefined}] : [];
  const earlier = [...open, ...(previous?.earlier ?? [])].filter(old => !sameInstall(old, job));
  return earlier.length ? {...job, earlier} : job;
}

/** The entries that still need the person. */
export const openEntries = (job: InstallJob | undefined) => job ? [job, ...(job.earlier ?? [])].filter(found => OPEN.includes(found.state)) : [];

/** Takes out the open entries `gone` names. A running job is never one of them, and stays the same object. */
export function dropEntries(job: InstallJob | undefined, gone: (entry: InstallJob) => boolean): InstallJob | undefined {
  if (!job) return job;
  const out = new Set(openEntries(job).filter(gone));
  if (!out.size) return job;
  const earlier = (job.earlier ?? []).filter(old => !out.has(old));
  if (!out.has(job)) { job.earlier = earlier.length ? earlier : undefined; return job; }
  const [first, ...rest] = earlier;
  return first && {...first, ...(rest.length ? {earlier: rest} : {}), waiting: job.waiting};
}
