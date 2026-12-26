// Setup files on the Models screen (, server/setup-file.ts): Save setup downloads this computer's models
// and add-ons as one .cfsetup file; Load setup (or dropping the file on the screen) shows what it needs here, then
// installs it with the one install job, whose progress is the InstallNotice in the problem place.
// States: idle -> saving -> idle | reading -> planned (dialog) -> installing (notice) -> done | failed | stopped.
import {useCallback, useEffect, useRef, useState, type ReactNode} from "react";
import {Button, chooseDeviceFiles, Dialog, InfoButton, Meta, Notice, StatusText} from "../ds";
import {downloadBlob} from "../film-studio/download";
import type {ModelTerms} from "../capabilities/model-terms";
import {workspacePath, type Call} from "./api";
import {ModelTermsLine} from "./ModelTerms";
import {InstallNotice, type InstallJob} from "./InstallNotice";
import {subscribeInstallJob} from "./InstallProgress";

type Line = {kind: "model" | "node"; name: string; bytes: number; reason?: string};
type Plan = {name: string; present: number; install: Line[]; yours: Line[]; refused: Line[]; bytes: number; terms?: ModelTerms[]};

const gb = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(0.1, bytes / 1e6).toFixed(1)} MB`;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const fileName = (name: string) => `${name.replace(/[^\w -]+/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "creativefield"}.cfsetup`;
const listOf = (lines: Line[]) => lines.map(line => `${line.name}${line.bytes ? ` (${gb(line.bytes)})` : ""}${line.reason ? `: ${line.reason}` : ""}`).join("\n");

export function isSetupFile(file: File) { return /\.cfsetup$/i.test(file.name) || file.type === "application/json"; }

/** Save / Load setup for one ComfyUI on this computer: the toolbar buttons, the plan dialog and the install notice. */
export function useSetupFile({workspaceId, workerId, call, onInstalled}: {workspaceId: string; workerId: string; call: Call; onInstalled: () => void}) {
  const [busy, setBusy] = useState<"" | "saving" | "reading" | "starting">("");
  const [problem, setProblem] = useState<{title: string; text: string} | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [job, setJob] = useState<InstallJob | null>(null);
  const setup = useRef<unknown>(null);
  const installed = useRef(onInstalled);
  installed.current = onInstalled;

  const lastState = useRef<InstallJob["state"] | undefined>(undefined);
  const handle = useCallback((update: InstallJob | {state: "idle"}) => {
    if (update.state === "idle" || (update as InstallJob).capabilityId !== "setup") return false;
    const found = update as InstallJob;
    const prev = lastState.current;
    lastState.current = found.state;
    setJob(found);
    if (found.state === "done" && prev !== "done") installed.current();
    return found.state === "installing" || found.state === "restarting";
  }, []);
  const poll = useCallback(async () => {
    const next = await call<InstallJob | {state: "idle"}>(workspacePath(workspaceId, "install"), "GET").catch(() => undefined);
    if (!next) return false;
    return handle(next);
  }, [call, workspaceId, handle]);
  useEffect(() => {
    lastState.current = undefined;
    let live = true, fallback = false, timer: number | undefined;
    const runPoll = async () => {
      const running = await poll();
      if (live && running) timer = window.setTimeout(() => void runPoll(), 2000);
    };
    const unsubscribe = subscribeInstallJob(
      workspaceId,
      next => { if (live) handle(next); },
      () => {
        if (!live || fallback) return;
        fallback = true;
        void runPoll();
      },
    );
    return () => { live = false; unsubscribe(); if (timer !== undefined) window.clearTimeout(timer); };
  }, [workspaceId, handle, poll]);

  async function save() {
    setBusy("saving"); setProblem(null);
    try {
      const file = await call<{name: string}>(workspacePath(workspaceId, `setup/export?workerId=${encodeURIComponent(workerId)}`), "GET", undefined, {timeoutMs: 5 * 60_000});
      downloadBlob(new Blob([JSON.stringify(file, null, 1)], {type: "application/json"}), fileName(file.name));
    } catch (cause) { setProblem({title: "The setup was not saved", text: (cause as Error).message}); }
    finally { setBusy(""); }
  }

  async function read(file: File) {
    setBusy("reading"); setProblem(null);
    try {
      let parsed: unknown;
      try { parsed = JSON.parse(await file.text()); } catch { throw new Error(`${file.name} is not a setup file.`); }
      setPlan(await call<Plan>(workspacePath(workspaceId, "setup/plan"), "POST", {workerId, setup: parsed}, {timeoutMs: 2 * 60_000}));
      setup.current = parsed;
    } catch (cause) { setProblem({title: "The setup could not be read", text: (cause as Error).message}); }
    finally { setBusy(""); }
  }
  const load = async () => { const [file] = await chooseDeviceFiles({accept: ".cfsetup,application/json"}); if (file) await read(file); };

  async function install() {
    setBusy("starting"); setProblem(null);
    try { setJob(await call<InstallJob>(workspacePath(workspaceId, "setup/install"), "POST", {workerId, setup: setup.current}, {timeoutMs: 2 * 60_000})); setPlan(null); }
    catch (cause) { setProblem({title: "The setup did not start installing", text: (cause as Error).message}); }
    finally { setBusy(""); }
  }
  const stop = () => void call<InstallJob>(workspacePath(workspaceId, "install/stop"), "POST").then(setJob).catch(() => undefined);

  const actions: ReactNode = <>
    <Button variant="secondary" disabled={!!busy} onClick={() => void save()}>{busy === "saving" ? "Saving…" : "Save setup"}</Button>
    <Button variant="secondary" disabled={!!busy} onClick={() => void load()}>{busy === "reading" ? "Reading…" : "Load setup"}</Button>
  </>;

  const total = plan ? plan.present + plan.install.length + plan.yours.length + plan.refused.length : 0;
  const models = plan?.install.filter(line => line.kind === "model") ?? [], nodes = plan?.install.filter(line => line.kind === "node") ?? [];
  const overlay: ReactNode = <>
    {problem && <Notice priority={35} title={problem.title} actions={<Button variant="secondary" onClick={() => setProblem(null)}>Close</Button>}>{problem.text}</Notice>}
    {job && !(job.state === "done") && <InstallNotice call={call} workspaceId={workspaceId} job={job} onStop={stop} onRetry={() => void install()} onCheck={() => void poll()} />}
    <Dialog open={!!plan} title={`Load setup “${plan?.name ?? ""}”`} onClose={() => setPlan(null)} footer={<>
      <Button variant="ghost" onClick={() => setPlan(null)}>Cancel</Button>
      <Button variant="primary" disabled={!plan?.install.length || !!busy} onClick={() => void install()}>{busy === "starting" ? "Starting…" : plan?.install.length ? "Install" : "Nothing to install"}</Button>
    </>}>
      {plan && <>
        <StatusText tone={plan.install.length ? "active" : "ok"}>{plan.present} of {total} already on this computer</StatusText>
        {!!plan.install.length && <div className="cf-setup__line">
          <Meta parts={[`Installs ${[models.length && `${count(models.length, "file")} (${gb(plan.bytes)})`, nodes.length && count(nodes.length, "add-on")].filter(Boolean).join(" and ")}`]} />
          <InfoButton title="What installs"><Meta parts={plan.install.map(line => `${line.name}${line.bytes ? ` · ${gb(line.bytes)}` : ""}`)} /></InfoButton>
        </div>}
        <ModelTermsLine terms={plan.terms}/>
        {!!plan.yours.length && <Notice inline priority={5} title={`${count(plan.yours.length, "item")} ${plan.yours.length === 1 ? "stays" : "stay"} with you`} details={listOf(plan.yours)}>They have no public download. Copy them from the computer that made the setup into the same folders.</Notice>}
        {!!plan.refused.length && <Notice inline priority={6} title={`${count(plan.refused.length, "item")} not installed by itself`} details={listOf(plan.refused)}>Add-ons from sources CreativeField does not know, and file formats that can run code, are left to you.</Notice>}
      </>}
    </Dialog>
  </>;
  return {actions, overlay, read, busy: busy === "reading" ? "Reading the setup…" : undefined};
}
