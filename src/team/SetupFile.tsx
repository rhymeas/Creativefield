// Setup files on the Models screen (, server/setup-file.ts): Save setup downloads this computer's models
// and add-ons as one .cfsetup file; Load setup (or dropping the file on the screen) shows what it needs here, then
// installs it with the one install job, whose progress is the InstallNotice in the problem place.
// States: idle -> saving -> idle | reading -> planned (dialog) -> installing (notice) -> done | failed | stopped.
import {useEffect, useRef, useState, type ReactNode} from "react";
import {Button, chooseDeviceFiles, Dialog, InfoButton, Meta, Notice, StatusText} from "../ds";
import {downloadBlob} from "../film-studio/download";
import type {ModelTerms} from "../capabilities/model-terms";
import {workspacePath, type Call} from "./api";
import {ModelTermsLine} from "./ModelTerms";
import {InstallNotice, type InstallJob} from "./InstallNotice";
import {checkAgain, followInstallJob, InstallLine, nextStarted, removeWaiting} from "./InstallProgress";
import {press, waitingLine} from "./install-words";
import {plainProblem} from "./problems";

type Line = {kind: "model" | "node"; name: string; bytes: number; reason?: string};
type Plan = {name: string; present: number; install: Line[]; yours: Line[]; refused: Line[]; bytes: number; terms?: ModelTerms[]};

const gb = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(0.1, bytes / 1e6).toFixed(1)} MB`;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const fileName = (name: string) => `${name.replace(/[^\w -]+/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "creativefield"}.cfsetup`;
const listOf = (lines: Line[]) => lines.map(line => `${line.name}${line.bytes ? ` (${gb(line.bytes)})` : ""}${line.reason ? `: ${line.reason}` : ""}`).join("\n");

function listsAll(file: unknown, entry: InstallJob) {
  const {models = [], nodes = []} = (file ?? {}) as {models?: {name: string}[]; nodes?: {name: string}[]};
  return entry.items.every(item => [...models, ...nodes].some(found => found.name === item.name));
}

export function isSetupFile(file: File) { return /\.cfsetup$/i.test(file.name) || file.type === "application/json"; }

/** What the setup-file place shows for the install job: every setup entry that needs the person (a second setup file
    does not hide the first one's failure), and the line while one waits. Nothing when the server is idle. */
export function setupView(job: InstallJob | undefined) {
  const waits = job?.waiting?.filter(entry => entry.capabilityId === "setup") ?? [];
  const open = [job, ...(job?.earlier ?? [])].filter((entry): entry is InstallJob => entry?.capabilityId === "setup" && entry.state !== "done"
    && (entry.state === "installing" || !waits.some(found => found.title === entry.title)));
  return {open, waits, line: waitingLine(job, "setup")};
}

/** Save / Load setup for one ComfyUI on this computer: the toolbar buttons, the plan dialog and the install notice. */
export function useSetupFile({workspaceId, workerId, call, onInstalled}: {workspaceId: string; workerId: string; call: Call; onInstalled: () => void}) {
  const [busy, setBusy] = useState<"" | "saving" | "reading" | "starting">("");
  const [problem, setProblem] = useState<{title: string; text: string; again: () => void} | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [job, setJob] = useState<InstallJob>();
  /** Why the last Try again, Check again or Install did not work, at that button. */
  const [failure, setFailure] = useState("");
  const setup = useRef<unknown>(null);
  /** The loaded files with the title their install carries, so Try again sends the right one. */
  const loaded = useRef<{title: string; file: unknown}[]>([]);
  const installed = useRef(onInstalled);
  installed.current = onInstalled;
  useEffect(() => followInstallJob(call, workspaceId, setJob, done => { if (done.capabilityId === "setup") installed.current(); }), [call, workspaceId]);

  async function save() {
    setBusy("saving"); setProblem(null);
    try {
      const file = await call<{name: string}>(workspacePath(workspaceId, `setup/export?workerId=${encodeURIComponent(workerId)}`), "GET", undefined, {timeoutMs: 5 * 60_000});
      downloadBlob(new Blob([JSON.stringify(file, null, 1)], {type: "application/json"}), fileName(file.name));
    } catch (cause) { setProblem({title: "The setup was not saved", text: (cause as Error).message, again: () => void save()}); }
    finally { setBusy(""); }
  }

  async function read(file: File) {
    setBusy("reading"); setProblem(null);
    try {
      let parsed: unknown;
      try { parsed = JSON.parse(await file.text()); } catch { throw new Error(`${file.name} is not a setup file.`); }
      setPlan(await call<Plan>(workspacePath(workspaceId, "setup/plan"), "POST", {workerId, setup: parsed}, {timeoutMs: 2 * 60_000}));
      setup.current = parsed;
    } catch (cause) { setProblem({title: "The setup could not be read", text: (cause as Error).message, again: () => void read(file)}); }
    finally { setBusy(""); }
  }
  const load = async () => { const [file] = await chooseDeviceFiles({accept: ".cfsetup,application/json"}); if (file) await read(file); };

  const start = async (file: unknown) => {
    const next = await call<InstallJob>(workspacePath(workspaceId, "setup/install"), "POST", {workerId, setup: file}, {timeoutMs: 2 * 60_000});
    setJob(next);
  };
  async function install() {
    setBusy("starting"); setProblem(null);
    loaded.current.push({title: `setup “${plan?.name}”`, file: setup.current});
    const failed = await press(async () => { await start(setup.current); setPlan(null); });
    setFailure(failed); setBusy("");
  }
  const retry = (entry: InstallJob) => void press(() => {
    /* Two files may share a name: the one that lists what this entry was installing, the latest first. */
    const file = [...loaded.current].reverse().find(found => found.title === entry.title && listsAll(found.file, entry))?.file;
    if (!file) throw new Error("Load the setup file again to try it.");
    return start(file);
  }).then(setFailure);
  const check = (entry: InstallJob) => void press(async () => setJob(await checkAgain(call, workspaceId, entry.workerId))).then(setFailure);

  const actions: ReactNode = <>
    <Button variant="secondary" disabled={!!busy} onClick={() => void save()}>{busy === "saving" ? "Saving…" : "Save setup"}</Button>
    <Button variant="secondary" disabled={!!busy} onClick={() => void load()}>{busy === "reading" ? "Reading…" : "Load setup"}</Button>
  </>;

  const total = plan ? plan.present + plan.install.length + plan.yours.length + plan.refused.length : 0;
  const models = plan?.install.filter(line => line.kind === "model") ?? [], nodes = plan?.install.filter(line => line.kind === "node") ?? [];
  const view = setupView(job), waits = view.waits[0];
  /* Nothing to install and nothing left to add by hand: the file is done here. */
  const complete = !!plan && !plan.install.length && !plan.yours.length && !plan.refused.length;
  const close = () => { setPlan(null); setFailure(""); };
  const overlay: ReactNode = <>
    {problem && <Notice priority={35} title={problem.title} details={problem.text} actions={<><Button variant="secondary" onClick={problem.again}>Try again</Button><Button variant="ghost" onClick={() => setProblem(null)}>Close</Button></>}>{plainProblem(problem.text).text}</Notice>}
    {view.line && <InstallLine line={view.line} onRemove={waits && (async () => {
      /* Said in the problem place too: once it has started, this line is gone. */
      const remove = async () => {
        setProblem(null);
        try { setJob(await removeWaiting(call, workspaceId, waits)); } catch (cause) { setProblem({title: "The waiting install was not removed", text: (cause as Error).message, again: () => void remove()}); }
      };
      await remove();
    })}/>}
    {view.open.map((entry, index) => <InstallNotice key={`${entry.title} ${index}`} call={call} workspaceId={workspaceId} job={entry} failure={failure} nextStarted={nextStarted(job, entry)} onRetry={() => retry(entry)} onCheck={() => check(entry)}/>)}
    <Dialog open={!!plan} title={`Load setup “${plan?.name ?? ""}”`} onClose={() => { setPlan(null); setFailure(""); }} footer={<>
      <Button variant="ghost" onClick={() => setPlan(null)}>Cancel</Button>
      <Button variant="primary" disabled={(!plan?.install.length && !complete) || !!busy} onClick={() => complete ? close() : void install()}>{busy === "starting" ? "Starting…" : failure ? "Try again" : plan?.install.length ? "Install" : complete ? "Done" : "Nothing to install"}</Button>
    </>}>
      {failure && <Notice inline title="The install did not start">{failure}</Notice>}
      {plan && <>
        <StatusText tone={plan.install.length ? "active" : "ok"}>{plan.present} of {total} already on this computer</StatusText>
        {!!plan.install.length && <div className="cf-setup__line">
          <Meta parts={[`Installs ${[models.length && `${count(models.length, "file")} (${gb(plan.bytes)})`, nodes.length && count(nodes.length, "add-on")].filter(Boolean).join(" and ")}`]} />
          <InfoButton title="What installs"><Meta parts={plan.install.map(line => `${line.name}${line.bytes ? ` · ${gb(line.bytes)}` : ""}`)} /></InfoButton>
        </div>}
        <ModelTermsLine terms={plan.terms}/>
        {!!plan.yours.length && <Notice inline tone="info" priority={5} title={`${count(plan.yours.length, "item")} ${plan.yours.length === 1 ? "stays" : "stay"} with you`} details={listOf(plan.yours)}>They have no public download. Copy them from the computer that made the setup into the same folders.</Notice>}
        {!!plan.refused.length && <Notice inline tone="info" priority={6} title={`${count(plan.refused.length, "item")} not installed by itself`} details={listOf(plan.refused)}>Add-ons from sources CreativeField does not know, and file formats that can run code, are left to you.</Notice>}
      </>}
    </Dialog>
  </>;
  return {actions, overlay, read, busy: busy === "reading" ? "Reading the setup…" : undefined};
}
