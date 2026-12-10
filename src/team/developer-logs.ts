// Developer Mode log view (navigation.settings.logs): the plain names of the log files and which one is shown.
// The server lists and reads them (GET /workspaces/:id/logs and /logs/:name, server/diagnostics.ts).
export type LogFile = {name: string; size: number; changedAt: string};
export type LogTail = LogFile & {lines: string[]};

/** How often the open log is read again while it is on screen. */
export const LOG_REFRESH_MS = 3000;

/** Pure: a short name a person can pick from. app.log holds the app's own output (the desktop app writes it). */
export function logLabel(name: string): string {
  if (name === "app.log") return "App";
  if (name === "app.log.1") return "App, earlier";
  if (name === "engine-install.log") return "Engine setup";
  const engine = /^comfy-(\d+)\.log$/.exec(name);
  if (engine) return engine[1] === "8188" ? "Engine" : `Engine on port ${engine[1]}`;
  return name;
}

/** Pure: keep the chosen log while it exists, otherwise the app log, otherwise the most recently changed one. */
export function pickLog(files: LogFile[], chosen: string | null): string | null {
  if (chosen && files.some(file => file.name === chosen)) return chosen;
  return files.find(file => file.name === "app.log")?.name ?? files[0]?.name ?? null;
}

/** Pure: the picker's entries, the app log first, then by name. */
export function logOptions(files: LogFile[]): Array<{value: string; label: string}> {
  const rank = (name: string) => (name === "app.log" ? 0 : name.startsWith("app.log") ? 1 : name.startsWith("comfy-") ? 2 : 3);
  return [...files].sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name)).map(file => ({value: file.name, label: logLabel(file.name)}));
}
