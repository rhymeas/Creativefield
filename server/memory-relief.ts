/* Memory relief before a restart warning (user 2026-12-14: "Restart Windows to free memory" came up again and again).
   Part of what the restart watch counts as "held by Windows" is memory the ComfyUI workers on this computer hold outside
   their own process books (pinned and shared graphics memory); it comes back when an idle worker unloads. So before the
   app tells anyone to restart, it unloads every idle worker here, the same /free the memory guard sends, and measures
   again. A busy worker is never touched, and nothing on another computer either. */
import type {Pool} from "pg";
import {workerRequestHeaders} from "./execution";
import {onThisComputer} from "./gpu-lane";
import {freeIdleWorkerForMemory} from "./memory-guard";
import {systemStats} from "../scripts/comfy-system-stats.mjs";

export type Relief = {freed: number; busy: number};

/** Unloads every idle enabled worker on this computer once (one call per ComfyUI, however many workspaces list it). */
export async function relieveLocalWorkers(pool: Pool, free: typeof freeIdleWorkerForMemory = freeIdleWorkerForMemory): Promise<Relief> {
  const workers = (await pool.query("SELECT * FROM workers WHERE enabled=true AND kind<>'cloud'")).rows.filter((w: any) => onThisComputer(w));
  const seen = new Set<string>(), relief: Relief = {freed: 0, busy: 0};
  for (const worker of workers) {
    const key = `${worker.origin}${worker.api_prefix ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const call = (path: string, init: RequestInit = {}) => {
      const headers = workerRequestHeaders(worker, init.headers);
      const ask = (url: string) => fetch(url, {...init, ...(headers ? {headers} : {}), redirect: "error", signal: AbortSignal.timeout(20_000)});
      return path === "/system_stats" ? systemStats(`${worker.origin}${worker.api_prefix ?? ""}`, ask) : ask(`${worker.origin}${worker.api_prefix ?? ""}${path}`);
    };
    const result = await free(call, "local");
    if (result === "freed") relief.freed++;
    else if (result === "busy") relief.busy++;
  }
  if (relief.freed) console.log(`[memory] restart warning due: unloaded ${relief.freed} idle worker(s) on this computer first`);
  return relief;
}
