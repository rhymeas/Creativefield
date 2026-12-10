// The engine installer as the first-start dialog sees it (server/engine/routes.ts): whether this computer can have
// one, the step while it installs (polled every 3 s, also after a reload), the reason when it failed, and the first
// setup after it (server/engine/first-setup.ts): starting -> connecting -> downloading the chosen starter packs, one
// tool after another | done (Later: nothing to download). `starter` carries the choice offered before it starts.
import {useEffect, useRef, useState} from "react";
import {workspacePath, type Call} from "./api";

export type FirstSetup =
  | {step: "starting" | "connecting"; tool?: undefined}
  | {step: "downloading"; tool?: string; workflow: string; left: number}
  | {step: "done"; tool?: string}
  | {step: "failed"; reason: string};
/** The first setup's choice (server/engine/starter-packs.ts). */
export type StarterDrive = {path: string; freeGb: number; totalGb: number};
export type StarterOffer = {id: string; title: string; summary: string; with: string[]; bytes: number};
export type Starter = {gpu: {vendor: string; name: string; vramGb: number} | null; offers: StarterOffer[]; drives: StarterDrive[]; drive: string | null; choosable: boolean};
/** What the person picked: the packs (none = Later) and, while it can be picked, the drive. */
export type StarterChoice = {packs: string[]; drive?: string};
type Common = {available: boolean; setup?: FirstSetup; starter?: Starter | null};
export type EngineView =
  | Common & {state: "idle"}
  | Common & {state: "installing"; step: string; detail: string}
  | Common & {state: "ready"}
  | Common & {state: "failed"; reason: string; details?: string};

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
    if (!busy) return;
    // ComfyUI is connected once the first setup reached its download (or had nothing to download).
    const timer = setInterval(() => void read().then(next => { if (next.state === "ready" && !engineBusy(next) && next.setup?.step !== "failed") ready.current(next); }).catch(() => undefined), 3000);
    return () => clearInterval(timer);
  }, [busy, workspaceId]);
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
