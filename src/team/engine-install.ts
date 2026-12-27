// The engine installer as the first-start dialog sees it (server/engine/routes.ts): whether this computer can have
// one, the step while it installs (polled every 3 s, also after a reload), the reason when it failed, and the first
// setup after it (server/engine/first-setup.ts): starting -> connecting -> downloading the chosen starter packs, one
// tool after another | done (Later: nothing to download). `starter` carries the choice offered before it starts.
import type {ModelTerms} from "../capabilities/model-terms";
import {useEffect, useRef, useState} from "react";
import {workspacePath, type Call} from "./api";
import {watchSetup} from "./setup-running";
import {timeLeft} from "./install-words";

export type FirstSetup =
  | {step: "starting" | "connecting"; tool?: undefined}
  | {step: "downloading"; tool?: string; workflow: string; left: number}
  | {step: "done"; tool?: string}
  | {step: "failed"; reason: string};
/** The first setup's choice (server/engine/starter-packs.ts). */
export type StarterDrive = {path: string; freeGb: number; totalGb: number; slow?: boolean};
export type StarterOffer = {id: string; title: string; summary: string; with: string[]; bytes: number; first: number; stays?: number; terms?: ModelTerms[]};
export type Starter = {gpu: {vendor: string; name: string; vramGb: number} | null; offers: StarterOffer[]; drives: StarterDrive[]; drive: string | null; choosable: boolean; found?: "comfy" | "files"; own?: {drive: StarterDrive; engineBytes: number}};
/** A single plain-language step in the live setup timeline. */
export type SetupTimelineStep = {id: string; label: string; state: "pending" | "active" | "done" | "failed"};
/** Live setup progress sent by the server over SSE (or polled as a fallback). */
export type SetupTimelineView = {
  active: boolean;
  done: boolean;
  failed: boolean;
  phaseIndex: number;
  totalPhases: number;
  headline: string;
  sublabel?: string;
  tool?: string;
  reason?: string;
  steps: SetupTimelineStep[];
  bytesDone?: number;
  bytesTotal?: number;
  etaSeconds?: number;
  percent?: number;
  stepPercent?: number;
  bytesWritten?: number;
  bytesPerSecond?: number;
  startedAt?: number;
  stepStartedAt?: number;
  secondsLeft?: number;
  slowDrive?: boolean;
};
/** What the person picked: the packs (none = Later) and, while it can be picked, the drive. */
export type StarterChoice = {packs: string[]; drive?: string; /** Set up CreativeField's own engine there. */ own?: boolean; reuse?: string};
type Common = {available: boolean; setup?: FirstSetup; starter?: Starter | null; timeline?: SetupTimelineView | null};
/** The setup's steps in order (server/engine/install.ts STEPS), in words for someone who never installed such a thing. */
const SETUP_STEPS: Record<string, string> = {uv: "getting the installer", python: "getting the basics", source: "getting the picture engine", packages: "getting its largest part", check: "trying it out once"};
/** "Setting up, step 4 of 5: getting its largest part. ..." */
export function setupLine(step: string) {
  const names = Object.keys(SETUP_STEPS), index = names.indexOf(step);
  const where = index < 0 ? "Setting up." : `Setting up, step ${index + 1} of ${names.length}: ${SETUP_STEPS[step]}.`;
  return `${where} This takes 10 to 30 minutes; you can keep working or close this window.`;
}
export type EngineView =
  | Common & {state: "idle"}
  | Common & {state: "installing"; step: string; detail: string}
  | Common & {state: "ready"}
  | Common & {state: "failed"; reason: string; details?: string};

/** Format remaining setup time calmly; returns undefined when unavailable or non-positive. */
export function etaText(seconds?: number): string | undefined {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return undefined;
  if (seconds < 60) return "Under a minute left";
  return `About ${Math.max(1, Math.round(seconds / 60))} min left`;
}

/** Still working on the server: installing, or starting and connecting the new ComfyUI. */
export const engineBusy = (engine?: EngineView | null) => engine?.state === "installing" || engine?.setup?.step === "starting" || engine?.setup?.step === "connecting";

export function useEngineInstall(call: Call, workspaceId: string, active: boolean, onReady: (engine: EngineView) => void) {
  const [engine, setEngine] = useState<EngineView | null>(null);
  const [error, setError] = useState(""), [starting, setStarting] = useState(false);
  const ready = useRef(onReady);
  ready.current = onReady;
  const read = () => call<EngineView>(workspacePath(workspaceId, "engine"), "GET").then(next => { setEngine(next); return next; });
  useEffect(() => { if (active) void read().catch(() => setEngine(null)); }, [active, workspaceId]);
  const busy = engineBusy(engine);
  useEffect(() => {
    if (!active || !busy) return;
    let closed = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    let source: EventSource | undefined;
    // ComfyUI is connected once the first setup reached its download (or had nothing to download).
    const maybeReady = (next: EngineView) => {
      if (!closed && next.state === "ready" && !engineBusy(next) && next.setup?.step !== "failed") ready.current(next);
    };
    const startPolling = () => {
      if (closed || timer !== undefined) return;
      timer = setInterval(() => void read().then(maybeReady).catch(() => undefined), 3000);
    };
    if (typeof EventSource !== "undefined") {
      source = new EventSource(`/api/v1${workspacePath(workspaceId, "engine/stream")}`);
      source.addEventListener("engine", event => {
        if (closed) return;
        try {
          const next = JSON.parse((event as MessageEvent<string>).data) as EngineView;
          setEngine(next);
          maybeReady(next);
        } catch { /* ignore malformed frame; next event or fallback poll recovers */ }
      });
      source.addEventListener("access-denied", () => {
        closed = true;
        source?.close();
        source = undefined;
      });
      source.addEventListener("error", () => {
        if (closed) return;
        source?.close();
        source = undefined;
        startPolling();
      });
    } else {
      startPolling();
    }
    return () => {
      closed = true;
      if (source) source.close();
      if (timer !== undefined) clearInterval(timer);
    };
  }, [active, busy, workspaceId]);
  const install = async (choice?: StarterChoice) => {
    setError(""); setStarting(true);
    try {
      const next = await call<EngineView>(workspacePath(workspaceId, "engine/install"), "POST", choice);
      // The choice stays on screen for Try again; the next read brings the server's own.
      setEngine(previous => ({...next, available: true, setup: {step: "starting"}, starter: previous?.starter}));
      watchSetup(call, workspaceId);
    }
    catch (cause) {
      /* Refused because a setup already runs (taken up again after the app was closed): show it, not a failure. */
      const now = await read().catch(() => undefined);
      if (engineBusy(now)) watchSetup(call, workspaceId);
      else setError((cause as Error).message);
    }
    finally { setStarting(false); }
  };
  const stop = () => void call(workspacePath(workspaceId, "engine/stop"), "POST").catch(() => undefined);
  return {engine, error, install, stop, starting};
}

const gb = (bytes: number) => (bytes / 1e9).toFixed(1);
const minutes = (seconds: number) => Math.max(1, Math.round(seconds / 60));

const since = (at: number, now: number) => {
  const seconds = Math.max(0, (now - at) / 1000);
  return seconds < 60 ? "under a minute" : `${minutes(seconds)} min`;
};

/** "12 min so far · about 8 min left"; the time left only while the server can measure it. */
export function setupTimes(timeline: Pick<SetupTimelineView, "startedAt" | "secondsLeft">, now = Date.now()): string | undefined {
  if (!timeline.startedAt) return undefined;
  const passed = since(timeline.startedAt, now), so = `${passed[0].toUpperCase()}${passed.slice(1)} so far`;
  const left = timeline.secondsLeft ? timeLeft(timeline.secondsLeft) : undefined;
  return left ? `${so} · ${left}` : so;
}

/** What the running step does now, with the numbers that are really measured. */
export function stepNumbers(timeline: SetupTimelineView, now = Date.now()): string {
  const size = !timeline.bytesTotal ? undefined : timeline.bytesDone ? `${gb(timeline.bytesDone)} of ${gb(timeline.bytesTotal)} GB` : `${gb(timeline.bytesTotal)} GB to load`;
  const written = timeline.bytesWritten && timeline.bytesWritten >= 5e7 ? `${gb(timeline.bytesWritten)} GB saved` : undefined;
  const speed = timeline.bytesPerSecond && timeline.bytesPerSecond >= 1e5 ? `${(timeline.bytesPerSecond / 1e6).toFixed(timeline.bytesPerSecond < 1e7 ? 1 : 0)} MB/s` : undefined;
  return [timeline.sublabel, size, written, speed, timeline.stepStartedAt && `running ${since(timeline.stepStartedAt, now)}`].filter(Boolean).join(" · ");
}
