// The server's one install job (server/model-install.ts), followed from any screen: the tool panel (TeamComposer) and
// the picture screen (ImageStudio) share this, so a download started anywhere, also by the first-start setup
// (server/engine/first-setup.ts), shows its progress where the person is. Finished: the ComfyUI that received the
// files is checked again, so the tool becomes ready without a reload.
import {useEffect, useRef, useState} from "react";
import {workspacePath, type Call} from "./api";
import {InstallNotice, type InstallJob} from "./InstallNotice";
import {installStatus} from "./install-words";

/** Polls the install job every 2 s while it runs; `onDone` runs once when it finishes. */
export function useInstallJob(call: Call, workspaceId: string, active: boolean, onDone: (job: InstallJob) => void | Promise<void>) {
  const [job, setJob] = useState<InstallJob>();
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!active) return;
    let live = true, timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const next = await call<InstallJob | {state: "idle"}>(workspacePath(workspaceId, "install"), "GET").catch(() => undefined);
      if (!live || !next || next.state === "idle") return;
      const found = next as InstallJob;
      setJob(found);
      if (found.state === "done") {
        await call(workspacePath(workspaceId, `workers/${found.workerId}/probe`), "POST").catch(() => undefined);
        await done.current(found);
      }
      if (found.state === "installing" || found.state === "restarting") timer = setTimeout(() => void poll(), 2000);
    };
    void poll();
    return () => { live = false; if (timer) clearTimeout(timer); };
  }, [active, workspaceId, job?.state]);
  const stop = () => void call(workspacePath(workspaceId, "install/stop"), "POST").then(() => setJob(current => current && {...current, state: "stopped"})).catch(() => undefined);
  return {job, setJob, stop};
}

/** This tool's unfinished job, if the one install job is for it. */
export const jobFor = (job: InstallJob | undefined, capabilityId: string) => job && job.capabilityId === capabilityId && job.state !== "done" ? job : undefined;

/** The footer line while the tool's files download, in plain words; undefined otherwise. */
export function downloadLine(job: InstallJob | undefined) {
  const status = installStatus(job);
  return status && `Downloading what this tool needs · ${status.line}`;
}

/** A download that stopped or failed for one tool, as a problem with its way out; a running one is a job in the Jobs
    menu instead. `onLine` gets a plain line for the tool's own footer while the files download
    ("Downloading what this tool needs · File 1 of 3 · 4.1 of 17.3 GB · about 3 min left"). */
export function InstallProgress({call, workspaceId, capabilityId, onDone, onLine}: {call: Call; workspaceId: string; capabilityId: string; onDone: () => void; onLine?: (line?: string) => void}) {
  const {job, setJob, stop} = useInstallJob(call, workspaceId, true, onDone);
  const mine = jobFor(job, capabilityId);
  const line = downloadLine(mine);
  const report = useRef(onLine);
  report.current = onLine;
  useEffect(() => { report.current?.(line); }, [line]);
  useEffect(() => () => report.current?.(undefined), []);
  if (!mine) return null;
  const retry = () => void call<InstallJob>(workspacePath(workspaceId, "install"), "POST", {capabilityId: mine.capabilityId, workerId: mine.workerId}).then(setJob).catch(() => undefined);
  const check = () => void call(workspacePath(workspaceId, `workers/${mine.workerId}/probe`), "POST").then(onDone).catch(() => undefined);
  return <InstallNotice job={mine} onStop={stop} onRetry={retry} onCheck={check}/>;
}
