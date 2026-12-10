import {useEffect, useRef, useState} from "react";
import {Button,Dialog,Meta,Notice,StatusText,TextField,useToast} from "../ds";
import {workspacePath, type Call} from "./api";
import {computerLine, roomLine, type Computer} from "./computer-line";
import {engineBusy, useEngineInstall} from "./engine-install";
import {StarterChoice, starterChoice} from "./StarterChoice";
import {WELCOME_CLOSED, welcomeShowing} from "./Welcome";

type Install = {kind: "portable" | "desktop"; home: string};
type OnboardingState = {
  completed: boolean;
  dismissed: boolean;
  /** ComfyUI answering at a usual address on this computer that is not a worker yet. */
  detected?: string[];
  /** ComfyUI installed on this computer but not running. */
  installs?: Install[];
  system: {comfyWorkers: {total: number; online: number; names: string[]}};
  computer?: Computer | null;
};
type Worker = {id: string; origin: string};
/* First start asks for one thing: which ComfyUI to use. States (Pad, Current state: onboarding):
   checking -> connected (a worker is online: closes by itself) | found (ComfyUI answers: connects by itself, no
   question) | installed (on disk, not running) | missing (nothing found).
   found -> connecting -> done, or found with the reason when it did not answer. installed -> starting (polls every 3 s, up to 2 min) -> connecting -> done, or back to
   installed with the reason. missing -> checking (Check again) or connecting (an address typed in).
   Nothing shows while it checks and connects; the dialog appears only when the person has something to decide
   (start it, type an address, or read why it failed). Every state has a way out: Later closes it, and the
   "Connect ComfyUI" action of any tool opens it again.
   missing, on a computer with a usable graphics card, offers one button, "Set it up for me" (the address field sits
   behind "I already have ComfyUI"). Above it (StarterChoice.tsx, masterplan step 5.3): one sentence about the
   computer, what to download first (Pictures, Video, each "about N GB", or Later = nothing yet) and the drive for the
   files with Change (only while nothing is installed or downloaded). installing shows its step (Not now / Close
   closes the dialog, the install goes on; Stop ends it), then the server starts and connects it and downloads the
   chosen packs one tool after another (first-setup.ts), and the dialog opens the picture tool; Later ends connected,
   with nothing downloaded. failed shows the reason with Try again (same choice). It waits while the welcome is open. */
type Phase = "checking" | "connected" | "found" | "installed" | "starting" | "missing" | "connecting";

const START_WAIT_MS = 120_000, POLL_MS = 3_000;
const label = (origin: string) => origin.endsWith(":8000") ? "ComfyUI Desktop" : "ComfyUI";

export function OnboardingGate({open,workspaceId,call,onClose}:{open: boolean; workspaceId: string; call: Call; onClose: () => void}) {
  const [state, setState] = useState<OnboardingState | null>(null);
  const [phase, setPhase] = useState<Phase>("checking");
  const [address, setAddress] = useState("http://127.0.0.1:8188");
  const [error, setError] = useState<{title: string; text: string; details?: string}>();
  const alive = useRef(true);
  const toast = useToast();
  useEffect(() => () => { alive.current = false; }, []);

  const finish = async (completed: boolean) => {
    try { await call(workspacePath(workspaceId, "onboarding"), "PUT", completed ? {completed: true} : {dismissed: true}); } catch { /* the setup stays reachable in the workspace bar */ }
    onClose();
  };

  /** Adds each ComfyUI as one of this computer's workers (or reuses the one already saved for that address) and reads
      its models and nodes once. Every ComfyUI found is connected: each tool then runs on the one that has its files. */
  const connect = async (origins = [address.trim()]) => {
    setPhase("connecting"); setError(undefined);
    let origin = origins[0];
    try {
      const saved = await call<Worker[]>(workspacePath(workspaceId, "workers"), "GET");
      for (const [index, next] of origins.entries()) {
        origin = next;
        const known = saved.find(worker => worker.origin.replace(/\/$/, "") === origin.replace(/\/$/, ""));
        const name = index === 0 ? "This computer" : `This computer, port ${new URL(origin).port}`;
        const worker = known ?? await call<Worker>(workspacePath(workspaceId, "workers"), "POST", {name, origin, kind: "local"});
        await call(workspacePath(workspaceId, `workers/${worker.id}/probe`), "POST");
      }
      /* Say which ComfyUIs were taken on, and that they stay as they are (walkthrough finding 5). */
      toast(origins.length === 1 ? "Found your ComfyUI and connected it. Nothing in it changes." : `Found ${origins.length} ComfyUIs on this computer and connected them. Nothing in them changes.`);
      await finish(true);
    } catch (cause) {
      setError({title: `${label(origin)} did not answer`, text: "Check that ComfyUI is running at this address, then try again.", details: (cause as Error).message});
      setPhase(state?.detected?.length ? "found" : state?.installs?.length ? "installed" : "missing");
    }
  };

  const read = () => call<OnboardingState>(workspacePath(workspaceId, "onboarding"), "GET");
  const check = async () => {
    setPhase("checking"); setError(undefined);
    try {
      const next = await read();
      setState(next);
      if (next.detected?.length) setAddress(next.detected[0]);
      /* Already connected: nothing to ask, so the first start goes straight to the studio. */
      if (next.system.comfyWorkers.online > 0) { setPhase("connected"); if (!next.completed) await finish(true); return; }
      /* ComfyUI already answers on this computer: there is nothing to decide, so it connects without a question. */
      if (next.detected?.length) { await connect(next.detected); return; }
      setPhase(next.installs?.length ? "installed" : "missing");
    } catch (cause) {
      setError({title: "This computer could not be checked", text: "CreativeField did not answer. Try again in a moment.", details: (cause as Error).message});
      setPhase("missing");
    }
  };
  useEffect(() => { if (open) void check(); }, [open, workspaceId]);

  /** Starts the install found on disk, then waits until it answers and connects it by itself. */
  const start = async () => {
    setPhase("starting"); setError(undefined);
    try { await call(workspacePath(workspaceId, "onboarding/start-comfy"), "POST", {home: install?.home}); }
    catch (cause) { setError({title: "ComfyUI could not be started", text: "Start it yourself (its start file or app), then check again.", details: (cause as Error).message}); setPhase("installed"); return; }
    const until = Date.now() + START_WAIT_MS;
    while (alive.current && Date.now() < until) {
      await new Promise(resolve => setTimeout(resolve, POLL_MS));
      try {
        const next = await read();
        if (next.detected?.length) { setState(next); setAddress(next.detected[0]); await connect(next.detected); return; }
      } catch { /* the app restarts or is busy: keep waiting */ }
    }
    if (alive.current) { setError({title: "ComfyUI did not start", text: "It did not answer within 2 minutes. Its own window shows why; fix that, then check again."}); setPhase("installed"); }
  };

  const install = state?.installs?.[0];
  const busy = phase === "checking" || phase === "connecting" || phase === "starting";
  const {engine, error: engineError, install: installEngine, stop: stopEngine} = useEngineInstall(call, workspaceId, open && phase === "missing", next => {
    /* The server connected the new engine (first-setup.ts): on to the starter picture tool, where its download shows. */
    if ((next.setup?.step === "downloading" || next.setup?.step === "done") && next.setup.tool) location.hash = `#image/${next.setup.tool}`;
    void check();
  });
  const setup = engine?.setup;
  const installing = phase === "missing" && engine?.state === "installing";
  const settingUp = phase === "missing" && engineBusy(engine) && !installing;
  const working = installing || settingUp;
  const offerEngine = phase === "missing" && !!engine?.available && !working;
  /* A newcomer sees one button; someone who already runs ComfyUI opens the address field (walkthrough finding 3). */
  const [own, setOwn] = useState(false);
  const manual = phase === "missing" && !working && (!offerEngine || own) || phase === "connecting" && !state?.detected?.length && !install;
  /* The welcome comes first and this waits for it: never two dialogs at once (walkthrough finding 2). */
  const [welcomeUp, setWelcomeUp] = useState(welcomeShowing);
  useEffect(() => { const closed = () => setWelcomeUp(false); window.addEventListener(WELCOME_CLOSED, closed); return () => window.removeEventListener(WELCOME_CLOSED, closed); }, []);

  const failedSetup = setup?.step === "failed" ? setup : undefined;
  /* The starter choice: shown with the one button on a computer that gets starter packs (not the cloud tier). */
  const [picked, setPicked] = useState<string>();
  const [drive, setDrive] = useState<string>();
  const starter = engine?.starter?.offers.length ? engine.starter : undefined;
  const choosing = offerEngine && !own && !!starter;
  const choice = starter ? starterChoice(starter, picked, drive) : undefined;
  const primary = installing ? <Button variant="secondary" onClick={stopEngine}>Stop</Button>
    : settingUp ? <Button variant="primary" disabled>Setting up…</Button>
    : offerEngine && !own ? <Button variant="primary" disabled={choosing && !choice?.room} onClick={() => void installEngine(choice?.choice)}>{engine?.state === "failed" || failedSetup ? "Try again" : "Set it up for me"}</Button>
    : phase === "installed" ? <Button variant="primary" onClick={() => void start()}>Start ComfyUI</Button>
    : phase === "starting" ? <Button variant="primary" disabled>Starting…</Button>
    : <Button variant="primary" disabled={busy || !address.trim()} onClick={() => void connect()}>{phase === "connecting" ? "Connecting…" : phase === "missing" ? "Connect" : `Use this ${label(address)}`}</Button>;
  const footer = phase === "connected"
    ? <Button variant="primary" onClick={() => void finish(true)}>Let's create</Button>
    : <><Button variant="ghost" disabled={phase === "connecting"} onClick={() => void finish(false)}>{working ? "Close" : choosing ? "Not now" : "Later"}</Button>
      {offerEngine && <Button variant="ghost" onClick={() => setOwn(value => !value)}>{own ? "Set it up for me instead" : "I already have ComfyUI"}</Button>}
      {(manual && phase === "missing" || phase === "installed") && <Button variant="secondary" onClick={() => void check()}>Check again</Button>}
      {primary}</>;

  const asks = phase === "installed" || phase === "starting" || phase === "missing" || !!error;
  return <Dialog open={open && asks && !welcomeUp} title={offerEngine && !own || working ? "Set up this computer" : "Connect ComfyUI"} onClose={() => void finish(false)} footer={footer}>
    {error && <Notice inline priority={10} title={error.title} details={error.details}>{error.text}</Notice>}
    {state?.computer?.recommendation.driverTooOld && <Notice inline priority={5} title="Graphics driver is too old">Update the NVIDIA driver (version 580 or newer), then restart the computer.</Notice>}
    {state?.computer && phase !== "checking" && !choosing && <Meta>{computerLine(state.computer)}</Meta>}
    {state?.computer && !choosing && roomLine(state.computer) && <Meta>{roomLine(state.computer)}</Meta>}
    {phase === "checking" && <StatusText tone="active">Checking this computer…</StatusText>}
    {phase === "connected" && <StatusText tone="ok">Ready. Your ComfyUI is connected.</StatusText>}
    {(phase === "found" || phase === "connecting" && !!state?.detected?.length) && <StatusText tone="ok">Found {label(address)} on this computer.</StatusText>}
    {phase === "installed" && install && <Meta>Your {install.kind === "desktop" ? "ComfyUI Desktop" : "ComfyUI"} is installed but not running.</Meta>}
    {phase === "starting" && <StatusText tone="active">Starting ComfyUI. A window opens; leave it open. This takes up to a minute.</StatusText>}
    {installing && engine?.state === "installing" && <StatusText tone="active">Setting up. This takes 15 to 30 minutes; you can keep working or close this window.</StatusText>}
    {settingUp && <StatusText tone="active">Almost ready…</StatusText>}
    {phase === "missing" && engine?.state === "failed" && <Notice inline priority={10} title="Setup did not finish" details={engine.details}>{engine.reason}</Notice>}
    {phase === "missing" && failedSetup && <Notice inline priority={10} title="Setup did not finish">{failedSetup.reason}</Notice>}
    {engineError && <Notice inline priority={10} title="Setup did not finish">{engineError}</Notice>}
    {choosing && <StarterChoice starter={starter!} picked={picked} onPick={setPicked} drive={drive} onDrive={setDrive}/>}
    {offerEngine && !own && <Meta>CreativeField installs what it needs. This takes about 30 minutes; you can keep working meanwhile.</Meta>}
    {manual && <>
      <Meta>Start your ComfyUI (portable or Desktop), then check again, or type its address.</Meta>
      <TextField label="ComfyUI address" value={address} onChange={setAddress} disabled={phase === "connecting"}/>
    </>}
  </Dialog>;
}
