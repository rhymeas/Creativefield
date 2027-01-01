// One way to say how far the install job is (server/model-install.ts), for every place that shows it: the Generate
// line of the tool (InstallProgress) and the job row in the Jobs menu (JobQueueIndicator).
// "File 2 of 4 · 3.4 of 6.8 GB · about 2 min left". The rate comes from the server; without it the time is left out.
import type {InstallJob} from "./install-job";
import {plainProblem} from "./problems";
import {driveName, type Drive} from "./computer-line";

export const diskFull = (error?: string) => /disk is full|ENOSPC|no space left/i.test(error ?? "");

/** How much is missing and where, from the install plan; nothing when the drive has room (5 GB to spare). */
export function diskShort(plan?: {bytes: number; drive: string | null; drives: Drive[]}) {
  const place = plan?.drives.find(found => found.path === plan.drive);
  const short = place ? Math.ceil(plan!.bytes / 1024 ** 3 + 5 - place.freeGb) : 0;
  if (!place || short <= 0) return undefined;
  const name = driveName(place.path);
  return `${name[0].toUpperCase()}${name.slice(1)} needs about ${short} GB more free space.`;
}

/** Runs what a button asks for: "" when it worked, else the one sentence shown at that button. */
export async function press(action: () => unknown) {
  try { await action(); return ""; }
  catch (cause) { return plainProblem(cause instanceof Error ? cause.message : String(cause)).text; }
}

/** "3.4 of 6.8 GB"; in MB below 1 GB. */
const amount = (got: number, total: number) => total < 1e9 ? `${Math.round(got / 1e6)} of ${Math.round(total / 1e6)} MB` : `${(got / 1e9).toFixed(1)} of ${(total / 1e9).toFixed(1)} GB`;

/** "under a minute left", "about 12 min left", "about 1 h 20 min left"; rounded to five minutes from a quarter hour on,
    and nothing above a day: that is no estimate a person can use. */
export function timeLeft(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 86_400) return undefined;
  if (seconds < 60) return "under a minute left";
  const exact = Math.round(seconds / 60), minutes = exact < 15 ? exact : Math.round(exact / 5) * 5;
  if (minutes < 90) return `about ${minutes} min left`;
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return `about ${hours} h${rest ? ` ${rest} min` : ""} left`;
}

export const WAITING_WORDS = "Next in line";

/** The one short line at a tool while its files come; amounts, files and other tools are in the Jobs menu. */
export function toolLine(job: InstallJob | undefined) {
  const status = installStatus(job);
  if (!status) return undefined;
  if (job!.preparing) return "Getting it ready";
  return status.progress === undefined ? "Downloading" : `Downloading · ${Math.floor(status.progress * 100)}%`;
}

/** The waiting install of a tool, the one for `workerId` first: Remove must name its ComfyUI, not the screen's. */
export function waitingEntry(job: InstallJob | undefined, capabilityId: string, workerId?: string) {
  const found = job?.waiting?.filter(entry => entry.capabilityId === capabilityId);
  return found?.find(entry => entry.workerId === workerId) ?? found?.[0];
}

/** The line for a tool whose Install waits for another download; undefined otherwise. */
export function waitingLine(job: InstallJob | undefined, capabilityId: string) {
  return waitingEntry(job, capabilityId) ? WAITING_WORDS : undefined;
}

/** How far a running install is: the words, and the share done (0-1) for the Jobs ring. Undefined unless it runs. */
export function installStatus(job: InstallJob | undefined): {line: string; progress?: number} | undefined {
  if (!job || job.state !== "installing") return undefined;
  if (job.preparing) return {line: "Getting it ready for this computer. This takes a few minutes"};
  const files = job.items.filter(item => item.kind !== "node");
  const current = job.items.find(item => item.state === "working");
  if (current?.kind === "node") return {line: "Installing add-ons"};
  const total = files.reduce((sum, item) => sum + item.bytes, 0), got = files.reduce((sum, item) => sum + Math.min(item.done, item.bytes), 0);
  if (!total) return {line: "Starting the download"};
  const index = current ? files.indexOf(current) + 1 : files.filter(item => item.state === "done").length;
  const left = job.rate ? timeLeft((total - got) / job.rate) : undefined;
  const parts = [files.length > 1 && index > 0 ? `File ${index} of ${files.length}` : undefined, amount(got, total), left,
    job.after ? `then ${job.after} more ${job.after === 1 ? "tool" : "tools"}` : undefined];
  return {line: parts.filter(Boolean).join(" · "), progress: got / total};
}
