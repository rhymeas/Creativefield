import type { DevelopPreview } from "./useDevelopPreview";
import { runLabel, runWaitLabel } from "./state";

export const DEVELOP_LIVE_STATES = new Set([
  "pending", "submitting", "submission_unknown", "queued", "running", "cancel_requested",
]);

/** What a running job is doing, in plain words, when the server names its stage. */
const STAGE_WORDS: Record<string, string> = { preparing: "Getting ready", thinking: "Thinking", working: "Working", rendering: "Rendering", upscaling: "Upscaling" };
/** A job held until this computer has the memory for it (the numbers stay out of the tile), or until its worker is
 *  started again by the app (worker-revive.ts). */
const MAKING_ROOM = runWaitLabel.memory, STARTING_UP = runWaitLabel.worker;

/** Presentation follows the ledger; requesting cancellation is not confirmation. */
export function developPresentation(state: string, frame: DevelopPreview | null, previewUrl?: string, refiningPending?: boolean) {
  if (refiningPending && state === "succeeded") {
    return {
      label: "Building sheet",
      detail: undefined,
      progress: undefined,
      active: true,
      stage: "Building sheet",
    };
  }
  const terminal = state === "failed" || state === "canceled";
  if (!terminal && !DEVELOP_LIVE_STATES.has(state)) return undefined;
  const steps = frame?.value != null && frame.max != null && frame.max > 0
    ? `${frame.value}/${frame.max}` : undefined;
  // Before it runs: one calm word from runLabel ("Getting ready", "Sending", "Checking", "Waiting", "Stopping").
  const waiting = state === "pending" && frame?.waiting === "memory" ? MAKING_ROOM : state === "pending" && frame?.waiting === "worker" ? STARTING_UP : state === "pending" && frame?.waiting === "signin" ? runWaitLabel.signin : state === "running" ? undefined : runLabel[state];
  // A finished result the app cannot open yet: the sentence itself is the card (tools-wait.ts).
  const said = !terminal && frame?.waiting === "tools" && state !== "cancel_requested" ? frame.waitingNote : undefined;
  const label = said ? said : terminal ? `${state === "failed" ? "Failed" : "Cancelled"}${steps ? ` at step ${steps}` : ""}`
    : waiting ?? `${frame?.stage ? STAGE_WORDS[frame.stage] : runLabel.running}${frame?.part && frame?.parts && frame.parts > 1 ? ` · part ${frame.part} of ${frame.parts}` : ""}${steps ? ` · ${steps}` : ""}`;
  return {
    ...(frame?.preview && previewUrl ? { src: previewUrl } : {}),
    label,
    detail: undefined,
    progress: steps ? Math.min(1, Math.max(0, frame!.value! / frame!.max!)) : undefined,
    active: !terminal,
    /* One short word for the clock: no step counts, so it stays small. */
    ...(said ? { said: true } : {}),
    stage: terminal || said ? undefined : waiting ?? (frame?.stage ? STAGE_WORDS[frame.stage] : undefined),
  };
}
