// The setup's Film Studio step (first-setup.ts): a chosen starter pack marked `filmStudio` (engine/model-catalog.json)
// also brings the editor, through the one install job Film Studio's own Install uses (film-studio-install.ts). It runs
// after the downloads and never fails them. Interrupted by closing the app, only the setup's own queue takes it up
// again (setup-queue.ts), which looks for the person's own editor first; the pending-install resume does not.
//
//   state        when                                                  shows
//   not needed   no such pack, downloads stopped, or the editor is     nothing
//                there and current
//   waiting      another install runs first                            the setup's step; Film Studio waits in Jobs
//   installing   the install job runs, then ComfyUI restarts           the setup's step and the job's progress
//   done         the editor is in                                      nothing
//   failed       the job failed, could not start or ComfyUI did not    the setup ends done; Jobs has the reason with
//                restart                                               Try again, Film Studio the reason with Install
//   refused      the person's own H3 Editor is there                   the same, and their copy is left as it is
//
// Stall rules are the editor install's own: a silent download resumes (model-install.ts download), Python packages and
// checks have time limits (own-packs.ts installRequirements, film-studio-pack.ts), a restart waits at most 3 minutes.
import type {Pool} from "pg";
import {beginFilmStudio, FILM_STUDIO, filmStudioAsked, filmStudioItems, LIVE_PROBES} from "../film-studio-install";
import {inTurn, REMOVED_WORKER} from "../install-queue";
import {comfyFolders, type beginInstall, type InstallJob, type installJob, type noteFailedInstall} from "../model-install";
import {forgetPending} from "../pending-install";
import {filmStudioByHand} from "./film-studio-pack";

export const OWN_EDITOR = "Your ComfyUI has its own H3 Editor, so the setup left it as it is. Press Install to use CreativeField's; yours is kept, and a linked comfyui-h3-editor folder stays in use.";

/** there: nothing to do. byHand: the person's own editor, which only their own Install press replaces. */
export type EditorFound = "there" | "byHand" | "missing";

export async function findEditor(origin: string): Promise<EditorFound> {
  if (await LIVE_PROBES.adapted(origin) && await LIVE_PROBES.current(origin)) return "there";
  const {customNodes} = await comfyFolders(origin);
  return customNodes && filmStudioByHand(customNodes) ? "byHand" : "missing";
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

/** `starting`: called when there is something to do, so the setup shows its step. */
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
      if (found === "byHand") throw new Error(OWN_EDITOR);
      const started = await beginFilmStudio(pool, workerId, origin, turn, parts.begin);
      /* The job noted itself for the pending-install resume, which would replace an editor without a press. */
      forgetPending(FILM_STUDIO, workerId);
      return started;
    });
    if (!job || replaced() || !await jobEnded(job, parts, replaced)) return;
    /* A failed job stays listed with its reason (install-queue.ts carryOver): nothing more to note. */
    if (job.state !== "done") log(`== first setup: ${FILM_STUDIO} not added: ${job.error ?? job.state}`);
  } catch (error) {
    if (!replaced()) leave((error as Error).message);
  }
}
