// What has to happen before a tool can run (rule 36, "the next step takes the button's place"): one decision, one
// answer. The screen draws it where Generate stands (ToolStepSlot.tsx); a person's missing input is not a step, it
// is said at the field after a press (inputNeed). Canvas blocks and the chat ask the same question (canvas/gap-fix.ts).
//   Priority: viewer / signed out > the tool's own install > connect / start / starting / sign in >
//   download on its way > files missing > computer not enough > a part still to check > Generate.
import {HELD_RESTART, type InstallJob} from "./install-job";
import type {WorkerBlocker} from "./problems";

export type StepAction = "connect" | "sign-in" | "start" | "check" | "install" | "models" | "settings" | "local" | "setup";
export type ToolStep =
  | {kind: "ready"}
  /** Nothing to press here: one sentence says why. */
  | {kind: "locked"; title: string; text: string}
  /** The tool's own install needs the person: its card carries the one button (InstallNotice). */
  | {kind: "install-notice"; job: InstallJob}
  /** Goes on by itself. `line`: the download's own line, which a waiting one can be removed from. */
  | {kind: "wait"; label: string; text?: string; line?: string}
  | {kind: "do"; action: StepAction; label: string; text: string; details?: string};

export type StepInput = {
  viewer?: boolean;
  /** Only an admin may connect, start or check ComfyUI. */
  admin?: boolean;
  /** May not queue although not a viewer: signed out, or the connection is gone. */
  signedOut?: boolean;
  installing?: InstallJob;
  /** The download or queue line that covers this tool (useInstallOffer). */
  line?: string;
  waiting?: boolean;
  blocker: WorkerBlocker | null;
  /** A part checked besides the models (video editing's FFmpeg). */
  parts?: {checking: boolean; missing: readonly string[]; instructions?: string};
  /** The worker can run this tool. */
  ready: boolean;
  /** This tool also has a Comfy Cloud route. */
  cloud?: boolean;
  /** The ComfyUI the server stopped sending runs to after failed ones: it is paused, not off. */
  paused?: {name: string; details?: string};
  /** The screen runs on Comfy Cloud only; `local`: a ComfyUI on this computer can run the tool. */
  onCloud?: {local: boolean};
};

const STARTING_STEP = "Starting ComfyUI";
/** An earlier start that is still coming up is said on the step about starting ComfyUI, and on no other wait. */
export const saidStep = (step: ToolStep, said: string): ToolStep =>
  said && (step.kind === "wait" && step.label === STARTING_STEP || step.kind === "do" && step.action === "start") ? {...step, text: said} : step;

const doStep = (action: StepAction, label: string, text: string, details?: string): ToolStep => ({kind: "do", action, label, text, ...(details ? {details} : {})});
const ADMIN_ONLY: readonly StepAction[] = ["connect", "start", "check", "settings"];

function blockerStep(blocker: WorkerBlocker, cloud?: boolean, onCloud?: StepInput["onCloud"]): ToolStep {
  const {cause, fix, details, text} = blocker;
  /* Nothing can be added to Comfy Cloud, so Models and Settings would not help. */
  if (onCloud && (cause === "missing-files" || cause === "incompatible")) return onCloud.local
    ? doStep("local", "Run on this computer", "Comfy Cloud does not have this tool. This computer can run it.", details)
    : {kind: "locked", title: "Not on Comfy Cloud", text: "Comfy Cloud does not have this tool."};
  if (cause === "setup") return doStep("setup", text.includes("could not") || text.includes("not running") ? "Try again" : "See setup progress", text);
  if (cause === "starting") return {kind: "wait", label: STARTING_STEP, text: "This tool is ready as soon as ComfyUI answers."};
  if (cause === "restarting") return {kind: "wait", label: blocker.title, text};
  if (fix.kind === "cloud-sign-in") return doStep("sign-in", "Sign in", "Rendering on this website uses your own Comfy account, the free plan included.");
  if (fix.kind === "connect-comfy") return doStep("connect", "Set up CreativeField", text);
  if (fix.kind === "start-comfy") return doStep("start", "Start ComfyUI", "ComfyUI is offline, so start it to use this tool.");
  if (cause === "offline") return doStep("check", "Check again", "ComfyUI is offline, so start it on the computer that runs it.");
  if (fix.kind === "install") return doStep("install", fix.label, "It downloads once, then this tool runs on this computer.", details);
  if (fix.kind === "open-models") return doStep("models", "Open Models", text, details);
  if (fix.kind === "run-local") return doStep("local", "Run on this computer", text, details);
  if (cause === "incompatible") return doStep("settings", "Open Settings", `This computer cannot run this tool yet.${cloud ? " Comfy Cloud can run it too." : ""}`, [text, details].filter(Boolean).join("\n"));
  if (fix.kind === "open-settings") return doStep("settings", "Open Settings", text, details);
  return doStep("check", "Check again", text, details);
}

export function toolStep({viewer, admin = true, signedOut, installing, line, waiting, blocker, parts, ready, paused, cloud, onCloud}: StepInput): ToolStep {
  if (viewer) return {kind: "locked", title: "Viewer access", text: "You can look, but not upload or queue runs."};
  if (signedOut) return {kind: "locked", title: "Sign in or reconnect to go on", text: "Your words and pictures are kept."};
  /* A download that stopped or failed cannot go on while no ComfyUI answers: connecting or starting comes first. */
  const away = !!blocker && ["offline", "no-worker", "starting", "restarting", "setup"].includes(blocker.cause);
  /* A tool that can run here or on the Cloud keeps Generate while its files download. */
  if (installing && !ready && !(away && installing.state !== "installing" && installing.state !== "restarting")) {
    if (installing.state === "installing") return {kind: "wait", label: "Downloading", ...(line ? {line} : {text: "This tool is ready when the download is done."})};
    if (installing.state === "restarting") return installing.held ? {kind: "wait", label: HELD_RESTART.title, text: HELD_RESTART.text}
      : {kind: "wait", label: "Restarting ComfyUI", text: "This takes about a minute."};
    return {kind: "install-notice", job: installing};
  }
  const blocked = (found: WorkerBlocker): ToolStep => {
    const step = paused && found.cause === "offline"
      ? doStep("check", "Check again", `${paused.name} is paused after failed runs. Restart its ComfyUI, then check again.`, paused.details)
      : blockerStep(found, cloud, onCloud);
    return !admin && step.kind === "do" && ADMIN_ONLY.includes(step.action)
      ? {kind: "locked", title: "ComfyUI is not ready", text: "Ask the person who manages this workspace to set it up or start it."} : step;
  };
  if (blocker && blocker.cause !== "missing-files") return blocked(blocker);
  if (line && !ready) return {kind: "wait", label: waiting ? "Waiting its turn" : "Downloading", line};
  if (blocker) return blocked(blocker);
  if (parts?.checking) return {kind: "wait", label: "Checking", text: "Looking for the parts this tool needs."};
  if (parts?.missing.length) return doStep("models", "Open Models", `This tool still needs ${parts.missing.join(" and ")}.`, parts.instructions);
  if (!ready) return {kind: "locked", title: "Not available yet", text: "This tool cannot run here yet."};
  return {kind: "ready"};
}

/** What the person still has to give, and at which field. `text` is empty where the field already says it. */
export type InputNeed = {field: string; text: string} | null;

const thing = (type: string) => type === "video" ? "video" : type === "audio" ? "sound" : type === "model3d" ? "3D model" : "picture";

export function inputNeed({missing, unresolved, waitingFiles, prompt, issues = [], errors}: {
  missing: readonly {id: string; type: string}[];
  /** Chosen before, no longer there. */
  unresolved: readonly {id: string; type: string}[];
  /** A file is chosen but not uploaded; `said` when its slot already shows why. */
  waitingFiles: readonly {id: string; said?: boolean}[];
  /** The prompt field, when the tool needs words and has none. */
  prompt?: {empty: boolean; text?: string};
  /** Problems a field already shows by itself. */
  issues?: readonly {field: string; on: boolean; text?: string}[];
  errors: readonly string[];
}): InputNeed {
  if (waitingFiles.length) return {field: waitingFiles[0].id, text: waitingFiles[0].said ? "" : "This file is not uploaded yet."};
  if (missing.length) return {field: missing[0].id, text: `Add a ${thing(missing[0].type)} here first.`};
  if (unresolved.length) return {field: unresolved[0].id, text: `Choose the ${thing(unresolved[0].type)} again.`};
  if (prompt?.empty) return {field: "prompt", text: prompt.text ?? "Write what you want to see first."};
  const shown = issues.find(issue => issue.on);
  if (shown) return {field: shown.field, text: shown.text ?? ""};
  return errors.length ? {field: "", text: errors[0]} : null;
}

/** Sends a run and, when nobody can say whether it arrived, asks again by itself with the same request (the server
    starts a request once). `refused`: the server answered no, so there is nothing to ask again. */
export async function sendConfirmed(send: () => Promise<unknown>, refused: (error: unknown) => boolean, wait = () => new Promise<void>(resolve => setTimeout(resolve, 2500)), tries = 3) {
  for (let attempt = 1; ; attempt++) {
    try { await send(); return; }
    catch (error) {
      if (refused(error) || attempt >= tries) throw error;
      await wait();
    }
  }
}

/** How long a kept request on this computer is sent again without a press. */
export const RESEND_MS = 5 * 60_000;

/** What the screen would make, without the seed (each send draws a new one). */
export function screenSnapshot({inputs, elementInputs, controls, audioPolicy, presetId}: {inputs: object; elementInputs: object; controls: object; audioPolicy?: string; presetId?: string}) {
  const sorted = (value: object) => Object.entries(value).filter(([key]) => key !== "seed").sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([sorted(inputs), sorted(elementInputs), sorted(controls), audioPolicy, presetId ?? ""]);
}

/** A kept request goes out again by itself only when it cannot cost money (a ComfyUI on this computer), is a few
    minutes old and still is what the screen shows. Everything else waits for a press. */
export function mayResend({free, kept, screen, now = Date.now()}: {free: boolean; kept?: {at: number; screen: string} | null; screen: string; now?: number}) {
  return free && !!kept && now - kept.at < RESEND_MS && kept.screen === screen;
}
