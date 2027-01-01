// The setup's Film Studio step (first-setup.ts): on a card that can run its film model (model-catalog.json `film`),
// every chosen starter pack this card is offered also brings the editor
// (its models stay with the Everything pack; Film Studio offers them when they are missing), through the one install
// job Film Studio's own Install uses (film-studio-install.ts). It runs
// after the downloads and never fails them. Interrupted by closing the app, only the setup's own queue takes it up
// again (setup-queue.ts), which looks for the person's own editor first; the pending-install resume does not.
//
//   state        when                                                  shows
//   not needed   no pack (Later), a card that cannot run the film     nothing
//                model, downloads stopped, or an editor of
//                any kind is there (ours, current or older,
//                or the person's own): setup replaces none.
//                Film Studio offers Update or Install
//   waiting      another install runs first                            the setup's step; Film Studio waits in Jobs
//   installing   the install job runs, then ComfyUI restarts           the setup's step and the job's progress; the
//                                                                      restart waits for this app's running job, at
//                                                                      most RESTART_WAIT_MS, then is left out; also
//                                                                      left out when Stop came during the wait. The
//                                                                      setup's tool installs wait the same way
//   done         the editor is in                                      nothing
//   failed       the job failed, could not start or ComfyUI did not    the setup ends done; Jobs has the reason with
//                restart                                               Try again, Film Studio the reason with Install
//
// Stall rules: the wait before the restart has the limit above. The rest are the editor install's own: a silent
// download resumes (model-install.ts download), Python packages and checks have time limits (own-packs.ts installRequirements, film-studio-pack.ts), a restart waits at most 3 minutes.
import type {Pool} from "pg";
import {RESTART_WAIT_MS} from "../../src/capabilities/worker-restart-wait";
import {beginFilmStudio, FILM_STUDIO, filmStudioAsked, filmStudioItems, LIVE_PROBES} from "../film-studio-install";
import {inTurn, REMOVED_WORKER} from "../install-queue";
import {comfyFolders, type beginInstall, type InstallJob, type installJob, type noteFailedInstall} from "../model-install";
import {forgetPending} from "../pending-install";
import {ownWork} from "../worker-restart";
import {hasFilmStudio} from "./film-studio-pack";

/** there: an editor of any kind sits in one of ComfyUI's folders, or ours answers. Only the person's own press
    ("Install" or "Update Film Studio") replaces it: it may have been made or changed by hand. */
export type EditorFound = "there" | "missing";

export async function findEditor(origin: string): Promise<EditorFound> {
  if (await LIVE_PROBES.adapted(origin)) return "there";
  return (await comfyFolders(origin)).all("custom_nodes").some(folder => hasFilmStudio(folder)) ? "there" : "missing";
}

export const STILL_BUSY = "A picture or video is still being made in ComfyUI, so it was not restarted. Restart ComfyUI when it is done.";

export const STOPPED_BEFORE_RESTART = "Stopped, so ComfyUI was not restarted. Restart ComfyUI to use what was installed.";

/** Before one of the setup's installs restarts ComfyUI: a render of this app there would be lost, so it is waited for. */
/** `held`: told while it waits, so the screens say what the restart waits for. */
export async function beforeSetupRestart(origin: string, signal: AbortSignal, held?: (held: boolean) => void) {
  const until = Date.now() + RESTART_WAIT_MS;
  let waiting = false;
  try {
    while (await ownWork(origin)) {
      if (signal.aborted) break;
      if (Date.now() >= until) throw new Error(STILL_BUSY);
      if (!waiting) held?.(waiting = true);
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
  } finally { if (waiting) held?.(false); }
  if (signal.aborted) throw new Error(STOPPED_BEFORE_RESTART);
}

/** The parts of the setup chain (first-setup.ts) this step uses. */
type Parts = {begin: typeof beginInstall; job: typeof installJob; pause: (ms: number) => Promise<unknown>;
  editor: (origin: string) => Promise<EditorFound>; failed: typeof noteFailedInstall;
  removed?: (pool: Pool, workerId: string) => Promise<boolean>};

/** Looks until the job ended; false when the setup it belongs to was replaced meanwhile. The job has its own stall
    rules (model-install.ts: silent downloads resume, at most 50 times; a restart waits at most 3 minutes). */
export async function jobEnded(job: InstallJob, parts: Pick<Parts, "job" | "pause">, replaced: () => boolean) {
  while (parts.job() === job && (job.state === "installing" || job.state === "restarting")) {
    await parts.pause(3000);
    if (replaced()) return false;
  }
  return true;
}

/** `starting`: called when there is something to do, so the setup shows its step. The ended job, if one ran. */
export async function addFilmStudio(input: {pool: Pool; workerId: string; origin: string; parts: Parts; replaced: () => boolean; starting: () => void; log: (line: string) => void}) {
  const {pool, workerId, origin, parts, replaced, starting, log} = input, asked = filmStudioAsked(workerId);
  const leave = (reason: string) => { parts.failed(asked, reason); log(`== first setup: ${FILM_STUDIO} not added: ${reason}`); };
  try {
    if (await parts.editor(origin) === "there") return;
    starting();
    const job = await inTurn({...asked, items: filmStudioItems()}, async turn => {
      if (await parts.removed?.(pool, workerId)) throw new Error(REMOVED_WORKER);
      /* Looked at again: the person's own Install may have run while this one waited. */
      const found = await parts.editor(origin);
      if (replaced() || found === "there") return undefined;
      const started = await beginFilmStudio(pool, workerId, origin, turn, parts.begin, (signal, held) => beforeSetupRestart(origin, signal, held));
      /* The job noted itself for the pending-install resume, which would replace an editor without a press. */
      forgetPending(FILM_STUDIO, workerId);
      return started;
    });
    if (!job || replaced() || !await jobEnded(job, parts, replaced)) return;
    /* A failed job stays listed with its reason (install-queue.ts carryOver): nothing more to note. */
    if (job.state !== "done") log(`== first setup: ${FILM_STUDIO} not added: ${job.error ?? job.state}`);
    return job;
  } catch (error) {
    if (!replaced()) leave((error as Error).message);
  }
}
