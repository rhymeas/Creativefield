// Install one tool from wherever it is missing (a Canvas block, the picture screen): what it needs, where the files go, one button. The
// download itself is the server's one install job, followed like everywhere else (InstallProgress.tsx).
import {useEffect, useState} from "react";
import {Button, Dialog, Meta, Notice, StatusText} from "../ds";
import type {CapabilityManifestV2, Readiness} from "../capabilities/types";
import type {ModelTerms} from "../capabilities/model-terms";
import {workspacePath, type Call, type Worker, type Workspace} from "./api";
import {roomFor, sizeText, staysLine, type Drive} from "./computer-line";
import {DriveChoice} from "./DriveChoice";
import {InstallNotice, type InstallJob} from "./InstallNotice";
import {downloadLine, InstallProgress, jobFor, useInstallJob} from "./InstallProgress";
import {ModelTermsLine} from "./ModelTerms";
import {gapText, installTarget, missingFiles, toolName} from "./tool-gap";

type Plan = {bytes: number; stays?: number; terms?: ModelTerms[]; files: number; manual: string[]; drive: string | null; drives: Drive[]};

function ToolInstallDialog({tool, worker, call, workspaceId, onClose, onStarted}: {tool: CapabilityManifestV2; worker: Worker; call: Call; workspaceId: string; onClose: () => void; onStarted: (job: InstallJob) => void}) {
  const [plan, setPlan] = useState<Plan>(), [drive, setDrive] = useState<string>(), [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    call<Plan>(workspacePath(workspaceId, `install/plan?capabilityId=${encodeURIComponent(tool.id)}&workerId=${worker.id}`), "GET").then(next => { if (live) setPlan(next); }, cause => { if (live) setError((cause as Error).message); });
    return () => { live = false; };
  }, [tool.id, worker.id]);
  const where = drive ?? plan?.drive ?? undefined, place = plan?.drives.find(found => found.path === where);
  const possible = !!plan?.files && !plan.manual.length && (!place || roomFor(place, plan.bytes));
  const start = async () => {
    setBusy(true); setError("");
    try { onStarted(await call<InstallJob>(workspacePath(workspaceId, "install"), "POST", {capabilityId: tool.id, workerId: worker.id, ...(drive ? {drive} : {})})); }
    catch (cause) { setError((cause as Error).message); setBusy(false); }
  };
  return <Dialog open title={`Install ${toolName(tool)}`} onClose={onClose}
    footer={<><Button variant="ghost" onClick={onClose}>Not now</Button><Button variant="primary" disabled={busy || !possible} onClick={() => void start()}>{busy ? "Starting…" : "Install"}</Button></>}>
    {!plan && !error && <Meta>Checking what is missing…</Meta>}
    {plan && plan.files > 0 && <Meta>{plan.bytes ? [`Downloads ${sizeText(plan.bytes)}.`, staysLine(plan.bytes, plan.stays), "You can keep working meanwhile."].filter(Boolean).join(" ") : "Adds a small extension to ComfyUI and restarts it."}</Meta>}
    <ModelTermsLine terms={plan?.terms}/>
    {plan && <DriveChoice drives={plan.drives} drive={where} bytes={plan.bytes} choosable onDrive={setDrive}/>}
    {plan && !!plan.manual.length && <Notice inline priority={10} title="One part has to be added by hand" details={plan.manual.join("\n")}>CreativeField has no download for it. Models shows where it belongs.</Notice>}
    {plan && !plan.files && !plan.manual.length && <Meta>Nothing is missing any more. Try the tool again.</Meta>}
    {error && <Notice inline priority={10} title="Install did not start">{error}</Notice>}
  </Dialog>;
}

/** Install for the blocks of one board: the action a missing tool shows, its progress line, and the dialog. */
export function useToolInstall({call, workspace, workers, canInstall}: {call: Call; workspace: Workspace; workers: readonly Worker[]; canInstall: boolean}) {
  const [asked, setAsked] = useState<CapabilityManifestV2>(), [started, setStarted] = useState<CapabilityManifestV2>();
  const worker = canInstall && workspace.role === "admin" ? installTarget(workers) : undefined;
  const {job, setJob} = useInstallJob(call, workspace.id, !!worker, () => undefined);
  const mine = started && jobFor(job, started.id);
  const retry = () => { if (mine) void call<InstallJob>(workspacePath(workspace.id, "install"), "POST", {capabilityId: mine.capabilityId, workerId: mine.workerId}).then(setJob).catch(() => undefined); };
  return {
    /** What a block that lacks `tool` says: the download while it runs, else the gap with Install. */
    message(problem: {text: string; install?: CapabilityManifestV2} | null) {
      const tool = problem?.install;
      if (!problem || !tool || !worker) return null;
      const line = downloadLine(jobFor(job, tool.id));
      return line ? {tone: "info" as const, text: line} : {tone: "error" as const, text: problem.text, action: {label: "Install", onClick: () => setAsked(tool)}};
    },
    dialog: <>
      {asked && worker && <ToolInstallDialog tool={asked} worker={worker} call={call} workspaceId={workspace.id} onClose={() => setAsked(undefined)} onStarted={next => { setJob(next); setStarted(asked); setAsked(undefined); }}/>}
      {mine && <InstallNotice job={mine} call={call} workspaceId={workspace.id} onRetry={retry} onCheck={() => void call(workspacePath(workspace.id, `workers/${mine.workerId}/probe`), "POST").catch(() => undefined)}/>}
    </>,
  };
}

/** The picture screen's place for its tool's files: missing (says so, with Install) -> dialog -> downloading (a line at
 *  Generate) -> stopped or failed (InstallNotice) -> ready (nothing). Without it a new computer showed a grey Generate
 *  and a file name (2026-12-22). It stays at Generate: the problem bar sits closed in the Jobs menu. `onLine` gets the sentence for the footer. */
export function ToolInstallSlot({call, workspace, tool, readiness, workers, onDone, onLine}: {call: Call; workspace: Workspace; tool: CapabilityManifestV2; readiness?: Readiness | null; workers: readonly Worker[]; onDone: () => void; onLine: (line?: string) => void}) {
  const [asked, setAsked] = useState(false), [round, setRound] = useState(0), [line, setLine] = useState<string>();
  const worker = workspace.role === "admin" ? installTarget(workers) : undefined;
  const [stopped, setStopped] = useState(false);
  const missing = !!worker && !line && !stopped && missingFiles(readiness);
  const text = line ?? (missing ? gapText(tool, "files") : undefined);
  useEffect(() => { onLine(text); }, [text]);
  return <>
    <InstallProgress key={round} call={call} workspaceId={workspace.id} capabilityId={tool.id} onDone={onDone} onLine={setLine} onStopped={setStopped}/>
    {line && <StatusText tone="active">{line}</StatusText>}
    {missing && <Notice inline title={`${toolName(tool)} is not on this computer yet`} actions={<Button variant="secondary" onClick={() => setAsked(true)}>Install</Button>}>It downloads once. After that it runs here, as often as you like.</Notice>}
    {asked && worker && <ToolInstallDialog tool={tool} worker={worker} call={call} workspaceId={workspace.id} onClose={() => setAsked(false)} onStarted={() => { setAsked(false); setRound(value => value + 1); }}/>}
  </>;
}
