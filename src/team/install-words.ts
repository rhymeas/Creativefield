// One way to say how far the install job is (server/model-install.ts), for every place that shows it: the Generate
// line of the tool (InstallProgress) and the job row in the Jobs menu (JobQueueIndicator).
// "File 2 of 4 · 3.4 of 6.8 GB · about 2 min left". The rate comes from the server; without it the time is left out.
import type {InstallJob} from "./InstallNotice";

const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

/** "under a minute left", "about 12 min left", "about 1 h 20 min left". */
export function timeLeft(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return undefined;
  if (seconds < 60) return "under a minute left";
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `about ${minutes} min left`;
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return `about ${hours} h${rest ? ` ${rest} min` : ""} left`;
}

/** How far a running install is: the words, and the share done (0-1) for the Jobs ring. Undefined unless it runs. */
export function installStatus(job: InstallJob | undefined): {line: string; progress?: number} | undefined {
  if (!job || job.state !== "installing") return undefined;
  if (job.preparing) return {line: "Getting it ready for this computer. This takes a few minutes"};
  const files = job.items.filter(item => item.kind === "model");
  const current = job.items.find(item => item.state === "working");
  if (current?.kind === "node") return {line: "Installing add-ons"};
  const total = files.reduce((sum, item) => sum + item.bytes, 0), got = files.reduce((sum, item) => sum + Math.min(item.done, item.bytes), 0);
  if (!total) return {line: "Starting the download"};
  const index = current ? files.indexOf(current) + 1 : files.filter(item => item.state === "done").length;
  const left = job.rate ? timeLeft((total - got) / job.rate) : undefined;
  const parts = [files.length > 1 && index > 0 ? `File ${index} of ${files.length}` : undefined, `${(got / 1e9).toFixed(1)} of ${gb(total)}`, left,
    job.after ? `then ${job.after} more ${job.after === 1 ? "tool" : "tools"}` : undefined];
  return {line: parts.filter(Boolean).join(" · "), progress: got / total};
}
