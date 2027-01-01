// Install one tool from wherever it is missing (a Canvas block, the picture screen): what it needs, where the files go, one button. The
// download itself is the server's one install job, followed like everywhere else (InstallProgress.tsx).
import {useEffect, useState} from "react";
import {Button, Dialog, Meta, Notice} from "../ds";
import type {CapabilityManifestV2, Readiness} from "../capabilities/types";
import type {ModelTerms} from "../capabilities/model-terms";
import {workspacePath, type Call, type Worker, type Workspace} from "./api";
import {workersChanged} from "./canvas/start-comfy";
import {driveName, roomFor, sizeText, staysLine, type Drive} from "./computer-line";
import {DriveChoice} from "./DriveChoice";
import {InstallNotice, type InstallJob} from "./InstallNotice";
import {checkAgain, downloadLine, InstallLine, InstallProgress, jobFor, useInstallJob} from "./InstallProgress";
import {ModelTermsLine} from "./ModelTerms";
import {diskShort, installStatus, press, waitingLine} from "./install-words";
import {plainProblem} from "./problems";
import {gapText, installTarget, missingFiles, toolName} from "./tool-gap";
import {useInstallOffer} from "./useInstallOffer";

type Plan = {bytes: number; stays?: number; terms?: ModelTerms[]; files: number; manual: string[]; drive: string | null; drives: Drive[]};

export function ToolInstallDialog({tool, what, worker, call, workspaceId, onClose, onStarted}: {tool: CapabilityManifestV2; what?: string; worker: Worker; call: Call; workspaceId: string; onClose: () => void; onStarted: (job: InstallJob) => void}) {
  const [plan, setPlan] = useState<Plan>(), [drive, setDrive] = useState<string>(), [busy, setBusy] = useState(false), [error, setError] = useState(""), [planFailed, setPlanFailed] = useState(""), [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    setPlanFailed("");
    call<Plan>(workspacePath(workspaceId, `install/plan?capabilityId=${encodeURIComponent(tool.id)}&workerId=${worker.id}`), "GET").then(next => { if (live) setPlan(next); }, cause => { if (live) setPlanFailed((cause as Error).message); });
    return () => { live = false; };
  }, [tool.id, worker.id, round]);
  const where = drive ?? plan?.drive ?? undefined, place = plan?.drives.find(found => found.path === where);
  const possible = !!plan?.files && !plan.manual.length && (!place || roomFor(place, plan.bytes));
  const start = async () => {
    setBusy(true); setError("");
    try { onStarted(await call<InstallJob>(workspacePath(workspaceId, "install"), "POST", {capabilityId: tool.id, workerId: worker.id, ...(drive ? {drive} : {})})); }
    catch (cause) { setError((cause as Error).message); setBusy(false); }
  };
  return <Dialog open title={`Install ${what ? `the ${what}` : toolName(tool)}`} onClose={onClose}
    footer={<><Button variant="ghost" onClick={onClose}>Not now</Button><Button variant="primary" disabled={busy || !possible} onClick={() => void start()}>{busy ? "Starting…" : "Install"}</Button></>}>
    {!plan && !planFailed && <Meta>Checking what is missing…</Meta>}
    {planFailed && <Notice inline priority={10} title="Could not check what is missing" details={planFailed} actions={<Button variant="secondary" onClick={() => setRound(value => value + 1)}>Try again</Button>}>{plainProblem(planFailed).text}</Notice>}
    {plan && plan.files > 0 && <Meta>{plan.bytes ? [`Downloads ${sizeText(plan.bytes)}.`, staysLine(plan.bytes, plan.stays), "You can keep working meanwhile."].filter(Boolean).join(" ") : "Adds a small extension to ComfyUI and restarts it."}</Meta>}
    <ModelTermsLine terms={plan?.terms}/>
    {plan && <DriveChoice drives={plan.drives} drive={where} bytes={plan.bytes} choosable onDrive={setDrive}/>}
    {plan && !!place && !roomFor(place, plan.bytes) && <Notice inline tone="info" title="Not enough free space" actions={<Button variant="secondary" onClick={() => setRound(value => value + 1)}>Check again</Button>}>{diskShort({bytes: plan.bytes, drive: place.path, drives: plan.drives})}</Notice>}
    {plan && !!plan.manual.length && <Notice inline tone="info" priority={10} title="One part has to be added by hand" details={plan.manual.join("\n")} actions={<Button variant="secondary" onClick={() => { location.hash = "catalogue"; onClose(); }}>Open Models</Button>}>CreativeField has no download for it. Models shows where it belongs.</Notice>}
    {plan && !plan.files && !plan.manual.length && <Meta>Nothing is missing any more. Try the tool again.</Meta>}
    {error && <Notice inline priority={10} title="Install did not start" details={error} actions={<Button data-once variant="secondary" disabled={busy || !possible} onClick={() => void start()}>Try again</Button>}>{plainProblem(error).text}</Notice>}
  </Dialog>;
}

/** Install for the blocks of one board: the action a missing tool shows, its progress line, and the dialog. */
export function useToolInstall({call, workspace, workers, canInstall}: {call: Call; workspace: Workspace; workers: readonly Worker[]; canInstall: boolean}) {
  const [asked, setAsked] = useState<CapabilityManifestV2>(), [started, setStarted] = useState<CapabilityManifestV2>();
  const worker = canInstall && workspace.role === "admin" ? installTarget(workers) : undefined;
  const {job, setJob} = useInstallJob(call, workspace.id, !!worker, workersChanged);
  const mine = started && jobFor(job, started.id, worker?.id);
  const [failure, setFailure] = useState("");
  const retry = () => mine && press(async () => setJob(await call<InstallJob>(workspacePath(workspace.id, "install"), "POST", {capabilityId: mine.capabilityId, workerId: mine.gone && worker?.id || mine.workerId}))).then(setFailure);
  const check = () => mine && press(async () => setJob(await checkAgain(call, workspace.id, mine.workerId))).then(setFailure);
  return {
    /** What a block that lacks `tool` says: the download while it runs, else the gap with Install. */
    message(problem: {text: string; install?: CapabilityManifestV2} | null) {
      const tool = problem?.install;
      if (!problem || !tool || !worker) return null;
      const downloading = downloadLine(jobFor(job, tool.id, worker.id)), waits = waitingLine(job, tool.id);
      if (!downloading && waits) return {tone: "info" as const, text: waits};
      const line = downloading;
      return line ? {tone: "info" as const, text: line} : {tone: "error" as const, text: problem.text, action: {label: "Install", onClick: () => setAsked(tool)}};
    },
    dialog: <>
      {asked && worker && <ToolInstallDialog tool={asked} worker={worker} call={call} workspaceId={workspace.id} onClose={() => setAsked(undefined)} onStarted={next => { setJob(next); setStarted(asked); setAsked(undefined); }}/>}
      {mine && <InstallNotice job={mine} call={call} workspaceId={workspace.id} failure={failure} onRetry={retry} onCheck={check}/>}
    </>,
  };
}

/** "It downloads once, about 12 GB to drive D." Size and place as far as they are known. */
export const downloadsOnce = (bytes?: number, drive?: string | null) => `It downloads once${bytes ? `, ${sizeText(bytes)}${drive ? ` to ${driveName(drive)}` : ""}` : ""}.`;

/** The picture screen's place for its tool's files: missing (says so, with Install) -> dialog -> downloading (a line at
 *  Generate) -> stopped or failed (InstallNotice) -> ready (nothing). Without it a new computer showed a grey Generate
 *  and a file name (2026-12-22). It stays at Generate: the problem bar sits closed in the Jobs menu. `onLine` gets the sentence for the footer. */
export function ToolInstallSlot({call, workspace, tool, what, readiness, workers, onDone, onLine, onDismiss, why}: {call: Call; workspace: Workspace; tool: CapabilityManifestV2; /** What the tool brings, in plain words, where its own name says nothing (the Film Studio). */ what?: string; readiness?: Readiness | null; workers: readonly Worker[]; onDone: () => void; onLine: (line?: string) => void; /** The notice can be closed; the caller remembers that. */ onDismiss?: () => void; /** What the caller knows about the gap: its own words, and the file names behind Details. */ why?: {title?: string; text?: string; details?: string}}) {
  const [asked, setAsked] = useState(false), [round, setRound] = useState(0), [line, setLine] = useState<string>();
  const worker = workspace.role === "admin" ? installTarget(workers) : undefined;
  const [stopped, setStopped] = useState(false), [job, setJob] = useState<InstallJob>();
  const needsFiles = !!worker && missingFiles(readiness);
  /* Files another download already brings are not offered a second time (useInstallOffer.ts). */
  const coming = useInstallOffer({call, workspaceId: workspace.id, workerId: worker?.id, capabilityId: tool.id, needsFiles, missing: readiness?.missing?.length, job});
  const shown = line ?? coming.line;
  const missing = needsFiles && !shown && !stopped;
  const text = shown ?? (missing ? gapText(tool, "files") : undefined);
  useEffect(() => { onLine(text); }, [text]);
  return <>
    <InstallProgress key={round} call={call} workspaceId={workspace.id} capabilityId={tool.id} workerId={worker?.id} onDone={onDone} onLine={setLine} onStopped={setStopped} onJob={setJob}/>
    {shown && <InstallLine line={shown} progress={line ? installStatus(jobFor(job, tool.id, worker?.id))?.progress : undefined}/>}
    {missing && <Notice inline tone="info" title={why?.title ?? `${what ? `The ${what}` : toolName(tool)} is not on this computer yet`} details={why?.details} actions={<><Button variant="secondary" onClick={() => setAsked(true)}>Install</Button>{onDismiss && <Button variant="ghost" onClick={onDismiss}>Not now</Button>}</>}>{why?.text ? `${why.text} ` : ""}{downloadsOnce(coming.offer?.bytes, coming.drive)} After that it runs here, as often as you like.</Notice>}
    {asked && worker && <ToolInstallDialog tool={tool} what={what} worker={worker} call={call} workspaceId={workspace.id} onClose={() => setAsked(false)} onStarted={() => { setAsked(false); setRound(value => value + 1); }}/>}
  </>;
}
