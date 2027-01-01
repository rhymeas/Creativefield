// Why no ComfyUI can run a tool right now, told apart so the words are true (issue 2, section 5): "not answering" only
// when the ComfyUI check failed and nothing is starting it again; when one answers, the tool's files or node packs are
// missing and Install brings them.
import {capabilityReadiness} from "../capabilities/readiness";
import {waitsForWorker} from "../capabilities/worker-restart-wait";
import type {CapabilityManifestV2, Readiness} from "../capabilities/types";
import {workerReadiness} from "./state";
import {setupRunning} from "./setup-running";
import type {Worker} from "./api";

/** none: no ComfyUI is connected at all. */
export type ToolGap = "offline" | "restarting" | "files" | "none";

/** An unreachable ComfyUI that had everything for this tool when it last answered. */
export const hadIt = (manifest: CapabilityManifestV2, worker: Worker) => !!worker.inventory?.lastKnown
  && capabilityReadiness(manifest, "local", {...worker.inventory, ...worker.inventory.lastKnown, online: true, objectInfoChecked: true}).state === "ready";

/** Its check failed. For some minutes after that a run still waits for it and is judged on its last probe
 *  (worker-restart-wait.ts), but what it lacks cannot be installed: to the person it is not answering. */
export const notAnswering = (manifest: CapabilityManifestV2, worker: Worker) =>
  workerReadiness(manifest, worker).state === "offline" || waitsForWorker(worker, Date.now());

/** The app (an install, the reviver, a frozen-worker restart) or the worker's supervisor is starting it again: there is
 *  nothing to press. The server ends the first after the restart wait limit, a supervisor by running or giving up. */
export const restartingByApp = (worker: Worker) => !!worker.being_started || worker.supervisor?.state === "restarting" || worker.supervisor?.state === "starting";

export const RESTARTING = {title: "Restarting ComfyUI", text: "This takes about a minute."};

export function toolGap(manifest: CapabilityManifestV2, workers: readonly Worker[]): ToolGap {
  const enabled = workers.filter(worker => worker.enabled);
  if (!enabled.length) return "none";
  const away = enabled.filter(worker => notAnswering(manifest, worker));
  const had = away.filter(worker => hadIt(manifest, worker));
  if (away.length < enabled.length && !had.length) return "files";
  /* Where one of them had the tool, only those count: another one being restarted does not bring it back. */
  return (had.length ? had : away).some(restartingByApp) ? "restarting" : "offline";
}

/** The tool's name without its note in brackets. */
export const toolName = (manifest: Pick<CapabilityManifestV2, "title">) => manifest.title.split(" (")[0];

/** The gap in one line. While CreativeField is being set up, that is the one thing to say. */
export const gapText = (manifest: Pick<CapabilityManifestV2, "title">, gap: ToolGap) =>
  setupRunning() ?? (gap === "files" ? `${toolName(manifest)} needs files that are not installed yet`
  : gap === "restarting" ? `${RESTARTING.title}. ${RESTARTING.text.slice(0, -1)}`
  : gap === "none" ? `${toolName(manifest)} needs ComfyUI, and none is connected yet`
  : `${toolName(manifest)} cannot run because ComfyUI is not answering. Start it, then try again`);

/** The ComfyUI on this computer that Install fills: one that answers. */
export const installTarget = (workers: readonly Worker[]) =>
  workers.find(worker => worker.enabled && worker.inventory?.online && /^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(worker.origin));

/** ComfyUI answers and only files or node packs are missing: the case Install solves. */
export const missingFiles = (readiness?: Pick<Readiness, "state" | "missing"> | null) =>
  (readiness?.state === "download_required" || readiness?.state === "install_required") && readiness.missing.length > 0;
