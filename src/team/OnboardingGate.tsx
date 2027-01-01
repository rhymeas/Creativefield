import {useEffect, useRef, useState} from "react";
import {SetupProgress,Button,Dialog,LinkButton,Meta,Notice,StatusText,TextField,useToast} from "../ds";
import {workspacePath, type Call} from "./api";
import {comfyAddress} from "./comfy-address";
import {computerLine, type Computer} from "./computer-line";
import {useStillBehind} from "./use-still-behind";
import {engineBusy, type EngineView, setupLine, setupTimes, stepNumbers, useEngineInstall} from "./engine-install";
import {StarterChoice, starterChoice} from "./StarterChoice";
import {ToolSetDialog} from "./ToolSet";
import {SHOW_SETUP, watchSetup} from "./setup-running";
import {NVIDIA_DRIVER_URL,setupProblem} from "./setup-problem";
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
type Worker = {id: string; origin: string; kind?: string; inventory?: {online?: boolean} | null};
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
   with nothing downloaded. A ComfyUI the person already had: once connected, the same choice for what its main tools
   still lack (ToolSet.tsx, "offering"); nothing missing closes by itself. failed shows the reason with Try again (same choice). It waits while the welcome is open. */
type Phase = "checking" | "connected" | "found" | "installed" | "starting" | "missing" | "connecting";

const START_WAIT_MS = 120_000, POLL_MS = 3_000;
const ADDS = "CreativeField can add its own add-ons there; your models and settings stay as they are.";
export const connectedToast = (count: number) => count === 1 ? `Found your ComfyUI and connected it. ${ADDS}` : `Found ${count} ComfyUIs on this computer and connected them. ${ADDS}`;
const label = (origin: string) => origin.endsWith(":8000") ? "ComfyUI Desktop" : "ComfyUI";
export const notAnswered = (origin: string) => ({title: `${label(origin)} did not answer`, text: `Nothing answered at ${origin}. Check that ComfyUI is running there, then try again.`});

export function OnboardingGate({open: wanted,workspaceId,call,onClose: closed}:{open: boolean; workspaceId: string; call: Call; onClose: () => void}) {
  /* "See setup progress" on any screen brings this window back without the app around it having to know. */
  const [asked, setAsked] = useState(false);
  useEffect(() => { const show = () => setAsked(true); window.addEventListener(SHOW_SETUP, show); return () => window.removeEventListener(SHOW_SETUP, show); }, []);
  const open = wanted || asked, onClose = () => { setAsked(false); closed(); };
  const [state, setState] = useState<OnboardingState | null>(null);
  const [phase, setPhase] = useState<Phase>("checking");
  /* Filled only with an address that answered (check, start): never a guess the person would have to correct. */
  const [address, setAddress] = useState("");
  const [error, setError] = useState<{title: string; text: string; details?: string; again?: () => void}>();
  /* The connected ComfyUI whose missing tools are offered before this closes. */
  const [offering, setOffering] = useState<string>();
  const alive = useRef(true);
  const openRef = useRef(open);
  openRef.current = open;
  const startAttempt = useRef(0), unsaved = useRef(false);
  const toast = useToast();
  useEffect(() => () => { alive.current = false; }, []);
  /* This is always mounted: a setup that runs (also one the app took up again) is said on every screen. */
  useEffect(() => watchSetup(call, workspaceId), [workspaceId]);

  const finish = async (completed: boolean) => {
    startAttempt.current++;
    /* While setting up, X and Close close at once: a busy drive must not make the press look dead. */
    if (working) { onClose(); void call(workspacePath(workspaceId, "onboarding"), "PUT", completed ? {completed: true} : {dismissed: true}).catch(() => {}); return; }
    try { await call(workspacePath(workspaceId, "onboarding"), "PUT", completed ? {completed: true} : {dismissed: true}); }
    catch (cause) {
      /* Said once. Pressing Later again leaves anyway: the setup stays reachable from All tools. */
      if (!unsaved.current) { unsaved.current = true; setError({title: "That was not saved", text: "Setup would open again next time.", details: (cause as Error).message, again: () => void finish(completed)}); return; }
    }
    onClose();
  };

  /** Adds each ComfyUI as one of this computer's workers (or reuses the one already saved for that address) and reads
      its models and nodes once. Every ComfyUI found is connected: each tool then runs on the one that has its files. */
  const connect = async (typed = [address]) => {
    const origins = typed.map(comfyAddress);
    /* What is tried is what the field shows. */
    if (origins[0]) setAddress(origins[0]);
    if (!origins[0]) { setError({title: "Type the address first", text: "Enter your ComfyUI address, then press Connect."}); return; }
    setPhase("connecting"); setError(undefined);
    let origin = origins[0], first: string | undefined;
    try {
      const saved = await call<Worker[]>(workspacePath(workspaceId, "workers"), "GET");
      for (const [index, next] of origins.entries()) {
        origin = next;
        const known = saved.find(worker => worker.origin.replace(/\/$/, "") === origin.replace(/\/$/, ""));
        const name = index === 0 ? "This computer" : `This computer, port ${new URL(origin).port}`;
        const worker = known ?? await call<Worker>(workspacePath(workspaceId, "workers"), "POST", {name, origin, kind: "local"});
        await call(workspacePath(workspaceId, `workers/${worker.id}/probe`), "POST");
        first ??= worker.id;
      }
      /* Say which ComfyUIs were taken on and what changes in them (walkthrough finding 5): CreativeField's own add-ons
         are written into them (server/engine/routes.ts ownPackTargets). */
      toast(connectedToast(origins.length));
      setOffering(first);
    } catch (cause) {
      setError({...notAnswered(origin), details: (cause as Error).message});
      setPhase(state?.detected?.length ? "found" : state?.installs?.length ? "installed" : "missing");
    }
  };

  /** A ComfyUI that was connected before this first start: its missing tools are offered too. */
  const offerTools = async () => {
    const workers = await call<Worker[]>(workspacePath(workspaceId, "workers"), "GET").catch(() => []);
    const mine = workers.find(worker => worker.kind !== "cloud" && worker.inventory?.online && /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/.test(worker.origin));
    if (mine) setOffering(mine.id); else await finish(true);
  };

  const read = () => call<OnboardingState>(workspacePath(workspaceId, "onboarding"), "GET");
  const check = async () => {
    setPhase("checking"); setError(undefined);
    try {
      const next = await read();
      setState(next);
      if (next.detected?.length) setAddress(next.detected[0]);
      /* Already connected: nothing to ask, so the first start goes straight to the studio. */
      if (next.system.comfyWorkers.online > 0) { setPhase("connected"); if (!next.completed) await offerTools(); return; }
      /* CreativeField's own engine (set up, setting up or failed) is handled by its setup: its person is never asked
         for a ComfyUI or an address. */
      const own = await call<EngineView>(workspacePath(workspaceId, "engine"), "GET").catch(() => undefined);
      if (own && (own.state === "installing" || own.state === "failed" || own.setup && own.setup.step !== "done" && own.setup.step !== "downloading" || own.state === "ready" && !next.detected?.length)) { setPhase("missing"); return; }
      /* ComfyUI already answers on this computer: there is nothing to decide, so it connects without a question. */
      if (next.detected?.length) { await connect(next.detected); return; }
      setPhase(next.installs?.length ? "installed" : "missing");
    } catch (cause) {
      setError({title: "This computer could not be checked", text: "CreativeField did not answer. Try again in a moment.", details: (cause as Error).message, again: () => void check()});
      setPhase("missing");
    }
  };
  useEffect(() => { if (open) void check(); }, [open, workspaceId]);

  /** Starts the install found on disk, then waits until it answers and connects it by itself. */
  const start = async () => {
    const attempt = ++startAttempt.current;
    const current = () => alive.current && openRef.current && startAttempt.current === attempt;
    setPhase("starting"); setError(undefined);
    try { await call(workspacePath(workspaceId, "onboarding/start-comfy"), "POST", {home: install?.home}); }
    catch (cause) {
      if (!current()) return;
      setError({title: "ComfyUI could not be started", text: "Start it yourself (its start file or app), then check again.", details: (cause as Error).message});
      setPhase("installed");
      return;
    }
    const until = Date.now() + START_WAIT_MS;
    while (current() && Date.now() < until) {
      await new Promise(resolve => setTimeout(resolve, POLL_MS));
      if (!current()) return;
      try {
        const next = await read();
        if (!current()) return;
        if (next.detected?.length) { setState(next); setAddress(next.detected[0]); await connect(next.detected); return; }
      } catch { /* the app restarts or is busy: keep waiting */ }
    }
    if (current()) { setError({title: "ComfyUI did not start", text: "It did not answer within 2 minutes. Its own window shows why; fix that, then check again."}); setPhase("installed"); }
  };

  const install = state?.installs?.[0];
  const busy = phase === "checking" || phase === "connecting" || phase === "starting";
  const {engine, error: engineError, install: installEngine, stop: stopEngine, starting} = useEngineInstall(call, workspaceId, open && phase === "missing", next => {
    /* The server connected the new engine (first-setup.ts): on to the starter picture tool, where its download shows. */
    if (openRef.current && (next.setup?.step === "downloading" || next.setup?.step === "done") && next.setup.tool) location.hash = `#image/${next.setup.tool}`;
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
    : offerEngine && !own ? <Button variant="primary" disabled={starting || choosing && !choice?.room} onClick={() => void installEngine(choice?.choice)}>{starting ? "Starting…" : engine?.state === "failed" || engine?.state === "ready" || failedSetup ? "Try again" : "Set it up for me"}</Button>
    : phase === "installed" ? <Button variant="primary" onClick={() => void start()}>Start ComfyUI</Button>
    : phase === "starting" ? <Button variant="primary" disabled>Starting…</Button>
    : <Button variant="primary" disabled={busy} onClick={() => void connect()}>{phase === "connecting" ? "Connecting…" : phase === "missing" ? "Connect" : `Use this ${label(address)}`}</Button>;
  const footer = phase === "connected"
    ? <Button variant="primary" onClick={() => void finish(true)}>Let's create</Button>
    : <><Button variant="ghost" disabled={phase === "connecting"} onClick={() => void finish(false)}>{working ? "Close" : choosing ? "Not now" : "Later"}</Button>
      {offerEngine && engine?.state !== "ready" && <Button variant="ghost" onClick={() => setOwn(value => !value)}>{own ? "Set it up for me instead" : "I already have ComfyUI"}</Button>}
      {(manual && phase === "missing" || phase === "installed") && <Button variant="secondary" onClick={() => void check()}>Check again</Button>}
      {primary}</>;

  /* One card: what holds everything else up comes first, the rest waits behind it. */
  const card = setupProblem({driverTooOld: !!state?.computer?.recommendation.driverTooOld, error,
    engine: phase === "missing" && engine?.state === "failed" ? engine : undefined, setup: phase === "missing" ? failedSetup : undefined, press: engineError});
  const asks = phase === "installed" || phase === "starting" || phase === "missing" || !!error;
  useStillBehind(open && asks && !welcomeUp && working);
  if (open && offering && !welcomeUp) return <ToolSetDialog quiet call={call} workspaceId={workspaceId} workerId={offering} onClose={() => { setOffering(undefined); void finish(true); }}/>;
  const timeline = engine?.timeline ?? undefined;
  return <Dialog open={open && asks && !welcomeUp} title={working ? "Setting up your studio" : offerEngine && !own ? "Set up this computer" : "Connect ComfyUI"} onClose={() => void finish(false)} footer={footer}>
    {card && <Notice inline tone={card.calm ? "info" : "danger"} priority={10} title={card.title} details={card.details}
      actions={<>{card.driver && <LinkButton variant="secondary" href={NVIDIA_DRIVER_URL} target="_blank" rel="noreferrer">Get the driver</LinkButton>}
        {card.again && <Button variant="secondary" onClick={card.again}>Try again</Button>}</>}>{card.text}</Notice>}
    {state?.computer && phase !== "checking" && !choosing && <Meta>{computerLine(state.computer)}</Meta>}
    {phase === "checking" && <StatusText tone="active">Checking this computer…</StatusText>}
    {phase === "connected" && <StatusText tone="ok">Ready. Your ComfyUI is connected.</StatusText>}
    {(phase === "found" || phase === "connecting" && !!state?.detected?.length) && <StatusText tone="ok">Found {label(address)} on this computer.</StatusText>}
    {phase === "installed" && install && <Meta>Your {install.kind === "desktop" ? "ComfyUI Desktop" : "ComfyUI"} is installed but not running.</Meta>}
    {phase === "starting" && <StatusText tone="active">Starting ComfyUI. A window opens; leave it open. This takes up to a minute.</StatusText>}
    {working && timeline && <>
      <SetupProgress label="Setting up" value={timeline.percent ?? 0} detail={setupTimes(timeline)}
        steps={timeline.steps.map(step => ({id: step.id, label: step.label, state: step.state, ...(step.state === "active" ? {value: timeline.stepPercent, detail: stepNumbers(timeline)} : {})}))}/>
      {timeline.slowDrive && <Meta>This drive is slow for programs, so setup takes longer.</Meta>}
      <Meta>You can close this window and keep browsing. Setup keeps running.</Meta>
    </>}
    {working && !timeline && <>
      {installing && engine?.state === "installing" && <StatusText tone="active">{setupLine(engine.step)}</StatusText>}
      {settingUp && <StatusText tone="active">Almost ready…</StatusText>}
      <Meta>You can close this window and keep browsing. Setup keeps running.</Meta>
    </>}
    {choosing && <StarterChoice starter={starter!} picked={picked} onPick={setPicked} drive={drive} onDrive={setDrive}/>}
    {offerEngine && !own && <Meta>Before the download, CreativeField sets itself up. That takes 10 to 30 minutes.</Meta>}
    {manual && <>
      <Meta>Start your ComfyUI (portable or Desktop), then check again, or type its address.</Meta>
      <TextField label="ComfyUI address" value={address} onChange={setAddress} disabled={phase === "connecting"}/>
    </>}
  </Dialog>;
}
