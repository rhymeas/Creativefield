// The server's one install job (server/model-install.ts), followed from any screen: the tool panel (TeamComposer) and
// the picture screen (ImageStudio) share this, so a download started anywhere, also by the first-start setup
// (server/engine/first-setup.ts), shows its progress where the person is. Finished: the ComfyUI that received the
// files is checked again, so the tool becomes ready without a reload.
import {useContext, useEffect, useRef, useState} from "react";
import {ProblemContext, Progress, StatusText} from "../ds";
import {workspacePath, type Call, type Worker} from "./api";
import {FILM_DEMO} from "./install-job";
import {InstallNotice, type InstallJob} from "./InstallNotice";
import {press, toolLine} from "./install-words";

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
  let live = true, fallback = false, timer: ReturnType<typeof setTimeout> | undefined, last: InstallJob | undefined;
  const finished = async (done: InstallJob) => {
    await call(workspacePath(workspaceId, `workers/${done.workerId}/probe`), "POST").catch(() => undefined);
    await onDone(done);
  };
  const handle = async (update: InstallJob | {state: "idle"}) => {
    if (!live) return false;
    const found = update.state === "idle" ? undefined : update as InstallJob;
    const prev = last;
    last = found;
    onJob(found);
    /* The next one can take over between two readings: the one that ran and is not kept as failed, stopped or waiting
       for a restart finished. */
    if (prev && found && !sameJob(prev, found) && (prev.state === "installing" || prev.state === "restarting")
      && !found.earlier?.some(old => sameJob(old, prev))) await finished({...prev, state: "done"});
    if (found?.state === "done" && (prev?.state !== "done" || !sameJob(prev, found))) await finished(found);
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

const sameJob = (a: InstallJob, b: InstallJob) => a.capabilityId === b.capabilityId && a.workerId === b.workerId && a.title === b.title;

/** What Stop sends: the install it means (server/model-install.ts), so it never stops the one that started after it. */
export const stopBody = ({capabilityId, workerId, title}: Pick<InstallJob, "capabilityId" | "workerId" | "title">) => ({capabilityId, workerId, title});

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
  const stop = () => {
    if (job) void call(workspacePath(workspaceId, "install/stop"), "POST", stopBody(job)).then(() => setJob(current => current && sameJob(current, job) ? {...current, state: "stopped"} : current)).catch(() => undefined);
  };
  return {job, setJob, stop};
}

/** This tool's unfinished job: the running one, or an earlier one that still needs the person on this screen's ComfyUI
    (`workerId`); a removed ComfyUI's is said on any. */
export const jobFor = (job: InstallJob | undefined, capabilityId: string, workerId?: string) => {
  const found = [job, ...(job?.earlier ?? [])].find(old => old?.capabilityId === capabilityId
    && (!workerId || old.workerId === workerId || old.gone || old.state === "installing" || old.state === "restarting"));
  /* Asked again and waiting its turn: the waiting line stands for it, not the old stop. */
  if (found?.state !== "installing" && job?.waiting?.some(entry => entry.capabilityId === capabilityId && (!found || found.gone || entry.workerId === found.workerId))) return undefined;
  return found?.state === "done" ? undefined : found;
};

const found = (update: InstallJob | {state: "idle"} | undefined) => !update || update.state === "idle" ? undefined : update as InstallJob;

/** Try again and Continue, the same from the tool and from Jobs. Film Studio and the example films start their own way.
    A removed ComfyUI's install goes to the screen's one (`workerId`), else the one on this computer. Answers the new
    job where the server gives one. */
export async function retryInstall(call: Call, workspaceId: string, entry: Pick<InstallJob, "capabilityId" | "workerId" | "gone">, workerId?: string): Promise<InstallJob | undefined> {
  const own = entry.capabilityId === "film-studio" ? "film-studio/install"
    : entry.capabilityId.startsWith(FILM_DEMO) ? `film-studio/demos/${entry.capabilityId.slice(FILM_DEMO.length)}` : undefined;
  if (own) { await call(workspacePath(workspaceId, own), "POST"); return undefined; }
  const target = !entry.gone ? entry.workerId : workerId ?? (await call<Worker[]>(workspacePath(workspaceId, "workers"), "GET"))
    .find(worker => worker.enabled && /^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(worker.origin))?.id ?? entry.workerId;
  return call<InstallJob>(workspacePath(workspaceId, "install"), "POST", {capabilityId: entry.capabilityId, workerId: target});
}

/** Check again: the ComfyUI is read again, then the install says what is still open. */
export async function checkAgain(call: Call, workspaceId: string, workerId: string) {
  await call(workspacePath(workspaceId, `workers/${workerId}/probe`), "POST");
  return found(await call<InstallJob | {state: "idle"}>(workspacePath(workspaceId, "install?check=1"), "GET"));
}

/** Takes a waiting install out of the line. */
export const removeWaiting = async (call: Call, workspaceId: string, which: {capabilityId: string; workerId: string; title?: string}) =>
  found(await call<InstallJob | {state: "idle"}>(workspacePath(workspaceId, "install/remove"), "POST", which));

/* The installs a screen says at its tool right now: Jobs lists those without opening a second card for them. */
const atTool: string[] = [];
const watching = new Set<() => void>();
const toolKey = (job: InstallJob) => `${job.capabilityId}:${job.workerId}`;
export const shownAtTool = (job: InstallJob) => atTool.includes(toolKey(job));
const tell = () => watching.forEach(listener => listener());

/** For a screen that shows `job`'s problem at its tool. */
export function useShownAtTool(job?: InstallJob) {
  /* A kept screen that is hidden says nothing to the person (ds ProblemScope): then the card stays. */
  const inFront = !!useContext(ProblemContext).setTray;
  const key = inFront && job && job.state !== "installing" ? toolKey(job) : undefined;
  useEffect(() => {
    if (!key) return;
    atTool.push(key); tell();
    return () => { atTool.splice(atTool.indexOf(key), 1); tell(); };
  }, [key]);
}

/** Draws the caller again when a tool screen starts or stops showing an install. */
export function useToolScreens() {
  const [, setRound] = useState(0);
  useEffect(() => {
    const changed = () => setRound(round => round + 1);
    watching.add(changed); changed();
    return () => { watching.delete(changed); };
  }, []);
}

function ShownAtTool({job}: {job: InstallJob}) {
  useShownAtTool(job);
  return null;
}

/** The tool's one download or waiting line. Cancel is in the Jobs menu. */
export function InstallLine({line, progress}: {line: string; /** The measured share (0 to 1) of a running download: it gets the bar. */ progress?: number}) {
  /* Progress writes the percentage itself. */
  return progress === undefined ? <StatusText tone="active">{line}</StatusText> : <Progress label={line.replace(/ · \d+%$/, "")} value={Math.floor(progress * 100)}/>;
}

/** The footer line while the tool's files download; undefined otherwise. */
export const downloadLine = toolLine;

/** A download that stopped or failed for one tool, as a problem with its way out; a running one is a job in the Jobs
    menu instead. `onLine` gets a plain line for the tool's own footer while the files download
    ("Downloading · 12%"). */
export function InstallProgress({call, workspaceId, capabilityId, workerId, onDone, onLine, onStopped, onJob}: {call: Call; workspaceId: string; capabilityId: string; /** The ComfyUI this screen installs into. */ workerId?: string; onDone: () => void; onLine?: (line?: string) => void; /** This tool's download needs the person: its own notice is shown. */ onStopped?: (stopped: boolean) => void; /** The one install job, whichever tool it is for. */ onJob?: (job?: InstallJob) => void}) {
  const {job, setJob, stop} = useInstallJob(call, workspaceId, true, onDone);
  const mine = jobFor(job, capabilityId, workerId);
  const line = downloadLine(mine);
  const report = useRef(onLine);
  report.current = onLine;
  useEffect(() => { report.current?.(line); }, [line]);
  useEffect(() => () => report.current?.(undefined), []);
  const waits = !!mine && mine.state !== "installing";
  useEffect(() => { onStopped?.(waits); }, [waits]);
  useEffect(() => { onJob?.(job); }, [job]);
  const [failure, setFailure] = useState("");
  if (!mine) return null;
  const retry = () => press(async () => { const next = await retryInstall(call, workspaceId, mine, workerId); if (next) setJob(next); }).then(setFailure);
  const check = () => press(async () => { setJob(await checkAgain(call, workspaceId, mine.workerId)); onDone(); }).then(setFailure);
  return <><ShownAtTool job={mine}/><InstallNotice inline call={call} workspaceId={workspaceId} job={mine} failure={failure} onStop={stop} onRetry={retry} onCheck={check}/></>;
}
