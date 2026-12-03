/** Windows commit charge: the memory programs have reserved, backed by RAM plus the page file. Once it reaches the
 *  commit limit Windows refuses every new allocation, however much RAM is free, and processes die mid-step (the team
 *  server exited with 0xC0000409 while an idle H3 worker held 30 GB,). Free RAM alone does not show this.
 *  Read with one PowerShell CIM query (about 0.5 s), cached for 10 s and shared by concurrent callers. Other systems
 *  overcommit instead and report nothing here, so the guard stays as it was there. */
import {execFile} from "node:child_process";

/** Bytes: the commit limit and what is still free under it. */
export type CommitState = {limit: number; free: number};

/** Win32_OperatingSystem reports both in KB. Anything unusable is null, never a guess. */
export function parseCommit(json: string): CommitState | null {
  try {
    const raw = JSON.parse(json) as {TotalVirtualMemorySize?: unknown; FreeVirtualMemory?: unknown};
    const limit = Number(raw.TotalVirtualMemorySize) * 1024, free = Number(raw.FreeVirtualMemory) * 1024;
    return limit > 0 && Number.isFinite(free) && free >= 0 && free <= limit ? {limit, free} : null;
  } catch { return null; }
}

const QUERY = "Get-CimInstance Win32_OperatingSystem | Select-Object TotalVirtualMemorySize,FreeVirtualMemory | ConvertTo-Json -Compress";
const read = () => new Promise<CommitState | null>((resolve) => {
  execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", QUERY], {timeout: 8000, windowsHide: true},
    (error, stdout) => resolve(error ? null : parseCommit(String(stdout))));
});

let cached: {at: number; state: CommitState | null} | undefined;
let pending: Promise<CommitState | null> | undefined;
/** This computer's commit state, or null off Windows or when Windows does not answer. */
export async function commitState(now = Date.now()): Promise<CommitState | null> {
  if (process.platform !== "win32") return null;
  if (cached && now - cached.at < 10_000) return cached.state;
  pending ??= read().then((state) => { cached = {at: Date.now(), state}; return state; }).finally(() => { pending = undefined; });
  return pending;
}
