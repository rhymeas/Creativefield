/* Try any model: the shapes the team server sends and what each trial state shows.
   The server owns the transitions (server/model-trial.ts); this only maps a state to words and the
   actions that exist in it, so the screen never shows a button for a state that has none. */
import { workspacePath, type Call } from "./api";

export type ModelCandidate = { name: string; title: string; description: string; bytes: number; models: string[]; thumbnail: string; installed: boolean };
export type TrialState = "downloading" | "setting_up" | "testing" | "trying" | "failed" | "removing";
export type ModelTrial = { name: string; title: string; workerId: string; state: TrialState; bytes: number; done: number; file?: string; packId?: string; testRunId?: string; testAssetId?: string; error?: string };
export type ModelTrials = { candidates: ModelCandidate[]; trials: ModelTrial[] };
export type TrialAction = "stop" | "retry" | "remove";
export type TrialView = { label: string; detail?: string; tone: "active" | "ok" | "warn"; active: boolean; actions: TrialAction[]; showTest: boolean };

/** One decimal, in GB: "9.6 GB". */
export const gb = (bytes: number) => `${(Math.max(0, bytes) / 1e9).toFixed(1)} GB`;
/** "3.2 of 9.6 GB" */
export const gbOf = (done: number, total: number) => `${(Math.max(0, done) / 1e9).toFixed(1)} of ${gb(total)}`;

export function trialView(trial: ModelTrial): TrialView {
  switch (trial.state) {
    case "downloading": return { label: "Downloading", detail: [trial.file, trial.bytes > 0 ? gbOf(trial.done, trial.bytes) : undefined].filter(Boolean).join(", ") || undefined, tone: "active", active: true, actions: ["stop"], showTest: false };
    case "setting_up": return { label: "Setting up", tone: "active", active: true, actions: [], showTest: false };
    case "testing": return { label: "Making a test picture", tone: "active", active: true, actions: [], showTest: false };
    case "trying": return { label: "Trying", detail: "Tried first in Create/Edit", tone: "ok", active: false, actions: ["remove"], showTest: !!trial.testAssetId };
    case "failed": return { label: "Failed", detail: trial.error?.trim() || "The trial stopped without a reason.", tone: "warn", active: false, actions: ["retry", "remove"], showTest: false };
    case "removing": return { label: "Removing", tone: "active", active: true, actions: [], showTest: false };
  }
}

/** Poll while anything moves; a finished or failed trial needs no polling. */
export const anyActive = (trials: ModelTrial[]) => trials.some(trial => trialView(trial).active);

/** Search by title, description and model file names. */
export function filterCandidates(candidates: ModelCandidate[], query: string): ModelCandidate[] {
  const needle = query.trim().toLowerCase();
  return needle ? candidates.filter(c => `${c.title} ${c.description} ${c.models.join(" ")}`.toLowerCase().includes(needle)) : candidates;
}

const base = (workspace: string) => workspacePath(workspace, "model-trials");
export const loadTrials = (call: Call, workspace: string, workerId: string) => call<ModelTrials>(`${base(workspace)}?workerId=${encodeURIComponent(workerId)}`);
export const startTrial = (call: Call, workspace: string, name: string, workerId: string) => call<ModelTrial>(base(workspace), "POST", { name, workerId });
export const stopTrial = (call: Call, workspace: string, name: string) => call<ModelTrial>(`${base(workspace)}/${encodeURIComponent(name)}/stop`, "POST");
export const removeTrial = (call: Call, workspace: string, name: string) => call<ModelTrial>(`${base(workspace)}/${encodeURIComponent(name)}`, "DELETE");
