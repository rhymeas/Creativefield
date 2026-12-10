// Developer Mode engine controls: which buttons and words show for the engine status the server sends
// (GET /workspaces/:id/engine, server/engine/routes.ts). Pure, so the screen only draws what this says.
export type EngineStatus = {
  state: "idle" | "installing" | "ready" | "failed";
  engine?: string; detail?: string; reason?: string; details?: string;
  update?: {from: string; to: string} | null;
  previous?: string | null;
  rollback?: {state: "working"; step: string} | {state: "done"; engine: string} | {state: "failed"; reason: string} | null;
  /** The engine runs outside the app and still has the old version loaded. */
  restartNeeded?: boolean;
};

const ROLLBACK_WORDS: Record<string, string> = {
  stopping: "Stopping the engine", switching: "Switching engines", starting: "Starting the engine",
  checking: "Checking that it works", restoring: "Putting the old engine back",
};

export type EngineControlsView = {
  /** Nothing to show: no engine, or nothing to update or go back to. */
  hidden: boolean;
  meta: string[];
  updateLabel?: string;
  backLabel?: string;
  /** While something runs both buttons are disabled and this line says what is happening. */
  working?: string;
  problem?: {title: string; text: string; details?: string; retry?: "update" | "back"};
};

export function engineControlsView(status: EngineStatus | null | undefined): EngineControlsView {
  if (!status) return {hidden: true, meta: []};
  const working = status.state === "installing" ? status.detail || "Updating the engine"
    : status.rollback?.state === "working" ? ROLLBACK_WORDS[status.rollback.step] ?? "Switching engines" : undefined;
  const update = status.update ?? undefined, previous = status.previous ?? undefined;
  const meta = [status.engine && `Engine ${status.engine}`, previous && `Previous ${previous}`,
    status.restartNeeded && "Restart the engine to use the new version"].filter((part): part is string => !!part);
  const problem: EngineControlsView["problem"] = status.rollback?.state === "failed"
    /* After an automatic return the broken version is gone (no previous): the reason stands alone, without a
       Try again that would have nothing to go back to. */
    ? {title: "Switching engines did not work", text: status.rollback.reason, ...(previous ? {retry: "back" as const} : {})}
    : status.state === "failed" && update ? {title: "The update did not finish", text: status.reason ?? "Nothing was changed.", details: status.details, retry: "update"} : undefined;
  return {
    hidden: !update && !previous && !working && !problem,
    meta, working, problem,
    updateLabel: update ? `Update to ${update.to}` : undefined,
    backLabel: previous && !working ? `Go back to ${previous}` : undefined,
  };
}
