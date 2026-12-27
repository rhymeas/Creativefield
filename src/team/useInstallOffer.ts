// What a tool screen says about its missing files: the Install offer for what is really still to fetch, or the
// download that already brings them (server/install-coming.ts).
import {useEffect, useRef, useState} from "react";
import type {ModelTerms} from "../capabilities/model-terms";
import {workspacePath, type Call} from "./api";
import {WAITING_WORDS, waitingEntry, waitingLine} from "./install-words";
import type {InstallJob} from "./install-job";
import {downloadLine} from "./InstallProgress";

export type InstallPlanView = {bytes: number; files: number; manual: string[]; terms?: ModelTerms[]; /** Where the files would go. */ drive?: string | null;
  /** The part of bytes and files a running or queued download brings anyway. */
  coming?: {files: number; bytes: number; now: boolean}};

/** `line`: a download covers this tool, so it shows that and no Install. `offer`: what Install would still fetch. */
export function installOffer(plan: InstallPlanView | undefined, job: InstallJob | undefined, capabilityId: string, workerId?: string): {line?: string; /** The line is this tool's own waiting install. */ waiting?: boolean; /** The ComfyUI that waiting install is for. */ waitingOn?: string; offer?: {bytes: number; files: number; manual: number}} {
  const own = job?.capabilityId === capabilityId ? downloadLine(job) : undefined;
  if (own) return {line: own};
  const waits = waitingLine(job, capabilityId);
  if (waits) return {line: waits, waiting: true, waitingOn: waitingEntry(job, capabilityId, workerId)?.workerId};
  if (!plan?.files) return {};
  const coming = plan.coming ?? {files: 0, bytes: 0, now: false};
  if (coming.files >= plan.files && !plan.manual.length) {
    if (coming.now) return {line: downloadLine(job) ?? "Downloading"};
    return {line: WAITING_WORDS};
  }
  return {offer: {bytes: plan.bytes - coming.bytes, files: plan.files - coming.files, manual: plan.manual.length}};
}

/** How often the plan is read again while the screen shows a download line. */
export const PLAN_RECHECK_MS = 4000;

/** Reads the plan now and, for as long as `waiting` (a download line stands where Install would), again every few
    seconds: the job alone does not say that the setup behind it ended. Returns the unfollow. */
export function followInstallPlan(read: () => Promise<InstallPlanView>, waiting: () => boolean, onPlan: (plan: InstallPlanView) => void) {
  let live = true, timer: ReturnType<typeof setTimeout> | undefined;
  const once = () => read().then(plan => { if (live) onPlan(plan); }).catch(() => {});
  const next = () => { timer = setTimeout(async () => { if (waiting()) await once(); if (live) next(); }, PLAN_RECHECK_MS); };
  void once();
  next();
  return () => { live = false; clearTimeout(timer); };
}

/** The install plan of one tool on this computer's ComfyUI, read again when the install job moves on. */
export function useInstallOffer({call, workspaceId, workerId, capabilityId, needsFiles, missing, job}: {call: Call; workspaceId: string; workerId?: string; capabilityId: string; needsFiles: boolean; missing?: number; job?: InstallJob}) {
  const [found, setFound] = useState<{key: string; plan: InstallPlanView}>();
  const waiting = useRef(false);
  const key = `${workerId}|${capabilityId}`;
  useEffect(() => {
    if (!workerId || !needsFiles) { setFound(undefined); return; }
    return followInstallPlan(() => call<InstallPlanView>(workspacePath(workspaceId, `install/plan?capabilityId=${encodeURIComponent(capabilityId)}&workerId=${workerId}`), "GET"),
      () => waiting.current, plan => setFound({key, plan}));
  }, [workerId, capabilityId, needsFiles, missing, job?.capabilityId, job?.state]);
  const plan = needsFiles && found?.key === key ? found.plan : undefined;
  const shown = installOffer(plan, job, capabilityId, workerId);
  waiting.current = !!shown.line;
  return {terms: plan?.terms, ...(plan?.drive ? {drive: plan.drive} : {}), ...shown};
}
