// The engine installer as the first-start dialog sees it (server/engine/routes.ts): whether this computer can have
// one, the step while it installs (polled every 3 s, also after a reload), the reason when it failed, and the first
// setup after it (server/engine/first-setup.ts): starting -> connecting -> downloading the chosen starter packs, one
// tool after another | done (Later: nothing to download). `starter` carries the choice offered before it starts.
import type {ModelTerms} from "../capabilities/model-terms";
import {useEffect, useRef, useState} from "react";
import {workspacePath, type Call} from "./api";

export type FirstSetup =
  | {step: "starting" | "connecting"; tool?: undefined}
  | {step: "downloading"; tool?: string; workflow: string; left: number}
  | {step: "done"; tool?: string}
  | {step: "failed"; reason: string};
/** The first setup's choice (server/engine/starter-packs.ts). */
export type StarterDrive = {path: string; freeGb: number; totalGb: number};
export type StarterOffer = {id: string; title: string; summary: string; with: string[]; bytes: number; first: number; stays?: number; terms?: ModelTerms[]};
export type Starter = {gpu: {vendor: string; name: string; vramGb: number} | null; offers: StarterOffer[]; drives: StarterDrive[]; drive: string | null; choosable: boolean};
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
};
/** What the person picked: the packs (none = Later) and, while it can be picked, the drive. */
export type StarterChoice = {packs: string[]; drive?: string};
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
  const [error, setError] = useState("");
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
    setError("");
    try {
      const next = await call<EngineView>(workspacePath(workspaceId, "engine/install"), "POST", choice);
      // The choice stays on screen for Try again; the next read brings the server's own.
      setEngine(previous => ({...next, available: true, setup: {step: "starting"}, starter: previous?.starter}));
    }
    catch (cause) { setError((cause as Error).message); }
  };
  const stop = () => void call(workspacePath(workspaceId, "engine/stop"), "POST").catch(() => undefined);
  return {engine, error, install, stop};
}
