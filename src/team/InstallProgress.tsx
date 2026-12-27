// The server's one install job (server/model-install.ts), followed from any screen: the tool panel (TeamComposer) and
// the picture screen (ImageStudio) share this, so a download started anywhere, also by the first-start setup
// (server/engine/first-setup.ts), shows its progress where the person is. Finished: the ComfyUI that received the
// files is checked again, so the tool becomes ready without a reload.
import {useEffect, useRef, useState} from "react";
import {workspacePath, type Call} from "./api";
import {InstallNotice, type InstallJob} from "./InstallNotice";
import {installStatus} from "./install-words";

/** Subscribes to install updates over SSE, falling back only when EventSource errors or is unavailable. */
export function subscribeInstallJob(
  workspaceId: string,
  onUpdate: (update: InstallJob | {state: "idle"}) => void,
  onFallback: () => void,
): () => void {
  if (typeof EventSource === "undefined") {
    onFallback();
    return () => undefined;
  }
  const source = new EventSource(`/api/v1${workspacePath(workspaceId, "install/stream")}`);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    source.close();
  };
  const onInstall = (event: MessageEvent) => {
    if (closed) return;
    try {
      onUpdate(JSON.parse(String(event.data)) as InstallJob | {state: "idle"});
    } catch {
      // Ignore malformed frames and keep the stream open.
    }
  };
  const onAccessDenied = () => { close(); };
  const onError = () => {
    if (closed) return;
    close();
    onFallback();
  };
  source.addEventListener("install", onInstall as EventListener);
  source.addEventListener("access-denied", onAccessDenied as EventListener);
  source.addEventListener("error", onError as EventListener);
  return () => {
    source.removeEventListener("install", onInstall as EventListener);
    source.removeEventListener("access-denied", onAccessDenied as EventListener);
    source.removeEventListener("error", onError as EventListener);
    close();
  };
}

/** Follows the install job over SSE, falling back to polling only if EventSource is unavailable or errors. "idle"
    (the app restarted) clears the job, so no screen keeps a frozen download; `onDone` runs once when one finishes.
    Returns the unfollow. */
export function followInstallJob(call: Call, workspaceId: string, onJob: (job?: InstallJob) => void, onDone: (job: InstallJob) => void | Promise<void>) {
  let live = true, fallback = false, timer: ReturnType<typeof setTimeout> | undefined, lastState: InstallJob["state"] | undefined;
  const handle = async (update: InstallJob | {state: "idle"}) => {
    if (!live) return false;
    const found = update.state === "idle" ? undefined : update as InstallJob;
    const prev = lastState;
    lastState = found?.state;
    onJob(found);
    if (found?.state === "done" && prev !== "done") {
      await call(workspacePath(workspaceId, `workers/${found.workerId}/probe`), "POST").catch(() => undefined);
      await onDone(found);
    }
    return found?.state === "installing" || found?.state === "restarting";
  };
  /* Without the stream the polling never ends, only slows: a later Install or a resumed download still shows. */
  const poll = async () => {
    if (!live) return;
    const next = await call<InstallJob | {state: "idle"}>(workspacePath(workspaceId, "install"), "GET").catch(() => undefined);
    if (!live) return;
    if (!next) { timer = setTimeout(() => void poll(), 3000); return; }
    const running = await handle(next);
    if (live) timer = setTimeout(() => void poll(), running ? 2000 : 5000);
  };
  const unsubscribe = subscribeInstallJob(
    workspaceId,
    next => { void handle(next); },
    () => {
      if (!live || fallback) return;
      fallback = true;
      void poll();
    },
  );
  return () => { live = false; unsubscribe(); if (timer) clearTimeout(timer); };
}

export function useInstallJob(call: Call, workspaceId: string, active: boolean, onDone: (job: InstallJob) => void | Promise<void>) {
  const [job, setJob] = useState<InstallJob>();
  const done = useRef(onDone);
  done.current = onDone;
  const callRef = useRef(call);
  callRef.current = call;
  useEffect(() => {
    if (!active) return;
    return followInstallJob(((...args) => callRef.current(...args)) as Call, workspaceId, setJob, found => done.current(found));
  }, [active, workspaceId]);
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
export function InstallProgress({call, workspaceId, capabilityId, onDone, onLine, onStopped, onJob}: {call: Call; workspaceId: string; capabilityId: string; onDone: () => void; onLine?: (line?: string) => void; /** This tool's download needs the person: its own notice is shown. */ onStopped?: (stopped: boolean) => void; /** The one install job, whichever tool it is for. */ onJob?: (job?: InstallJob) => void}) {
  const {job, setJob, stop} = useInstallJob(call, workspaceId, true, onDone);
  const mine = jobFor(job, capabilityId);
  const line = downloadLine(mine);
  const report = useRef(onLine);
  report.current = onLine;
  useEffect(() => { report.current?.(line); }, [line]);
  useEffect(() => () => report.current?.(undefined), []);
  const waits = !!mine && mine.state !== "installing";
  useEffect(() => { onStopped?.(waits); }, [waits]);
  useEffect(() => { onJob?.(job); }, [job]);
  if (!mine) return null;
  const retry = () => void call<InstallJob>(workspacePath(workspaceId, "install"), "POST", {capabilityId: mine.capabilityId, workerId: mine.workerId}).then(setJob).catch(() => undefined);
  const check = () => void call(workspacePath(workspaceId, `workers/${mine.workerId}/probe`), "POST").then(onDone).catch(() => undefined);
  return <InstallNotice inline call={call} workspaceId={workspaceId} job={mine} onStop={stop} onRetry={retry} onCheck={check}/>;
}
