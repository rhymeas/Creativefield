/* Restart warning (user 2026-12-04): on this computer Windows itself grows memory that no program owns (kernel and
   driver memory,: 127-143 GB committed on 64 GB RAM after 7.8 days; a reboot dropped it to 24.7 GB; 23 GB again
   2.2 days later). Only a restart gives it back, and nothing in the app can, so the app says so in time.

   Measure   every 10 min: held = committed - sum of every process's committed memory (one PowerShell query, Windows only)
   Model     per boot, least squares held(t) = a + b*t over the samples since boot (t in days): a is what Windows holds
             right after a restart, b the leak rate. Fewer than 6 samples or 6 hours: a = BASE, b from the one point.
   Verdict   now:  less commit is free than the largest workflow needs to load, and the leaked part would cover it
             soon: the leak (held - a) is at least max(8 GB, 12 % of RAM) and still growing; with the days until renders
                   would fail, (free - need) / b
             none: otherwise; off Windows, or when Windows does not answer, nothing is shown.
   The sentence is written here, so every screen says the same; the app shows it in the one problem bar. */
import {execFile} from "node:child_process";
import type {FastifyInstance} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {member} from "./auth";

const GB = 2 ** 30, DAY = 86_400;
/** What Windows holds for itself right after a restart, when there are not yet enough samples to fit it. */
export const BASE = 4 * GB;
export const SAMPLE_MS = 10 * 60_000;

export type Reading = {committed: number; limit: number; free: number; processes: number; ram: number; uptime: number; bootAt: string};

/** The PowerShell answer; anything unusable is null, never a guess. */
export function parseReading(json: string): Reading | null {
  try {
    const r = JSON.parse(json) as Record<string, unknown>;
    const limit = Number(r.limit) * 1024, free = Number(r.free) * 1024, ram = Number(r.ram) * 1024, processes = Number(r.processes), uptime = Number(r.uptime);
    if (!(limit > 0) || !(free >= 0) || free > limit || !(processes >= 0) || !(ram > 0) || !(uptime >= 0) || typeof r.boot !== "string") return null;
    return {committed: limit - free, limit, free, processes, ram, uptime, bootAt: r.boot};
  } catch { return null; }
}

const QUERY = "$o=Get-CimInstance Win32_OperatingSystem;$p=(Get-Process|Measure-Object PagedMemorySize64 -Sum).Sum;" +
  "[pscustomobject]@{limit=$o.TotalVirtualMemorySize;free=$o.FreeVirtualMemory;ram=$o.TotalVisibleMemorySize;processes=$p;" +
  "uptime=((Get-Date)-$o.LastBootUpTime).TotalSeconds;boot=$o.LastBootUpTime.ToUniversalTime().ToString('o')}|ConvertTo-Json -Compress";
export const readWindows = () => new Promise<Reading | null>(resolve => {
  if (process.platform !== "win32") return resolve(null);
  execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", QUERY], {timeout: 20_000, windowsHide: true},
    (error, stdout) => resolve(error ? null : parseReading(String(stdout))));
});

/** Ordinary least squares y = a + b x. */
export function fitLine(points: ReadonlyArray<{x: number; y: number}>): {a: number; b: number} {
  const n = points.length, mx = points.reduce((s, p) => s + p.x, 0) / n, my = points.reduce((s, p) => s + p.y, 0) / n;
  const sxx = points.reduce((s, p) => s + (p.x - mx) ** 2, 0), sxy = points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0);
  const b = sxx > 0 ? sxy / sxx : 0;
  return {a: my - b * mx, b};
}

export type Verdict = {level: "now" | "soon"; held: number; leak: number; perDay: number; free: number; need: number; days?: number; title: string; text: string;
  /** The numbers behind the sentence, shown behind Details. */ details: string};
const gb = (bytes: number) => `${Math.round(bytes / GB)} GB`;

/** `samples`: held bytes over uptime seconds since this boot, oldest first, the current one last. `need`: the largest
 *  memory a workflow here needs to load (run_usage.commit_growth), or 0 when none is learned yet. */
export function restartVerdict(now: Reading, samples: ReadonlyArray<{uptime: number; held: number}>, need: number): Verdict | null {
  const held = Math.max(0, now.committed - now.processes);
  const points = samples.map(s => ({x: s.uptime / DAY, y: s.held}));
  const span = points.length ? points[points.length - 1].x - points[0].x : 0;
  const fitted = points.length >= 6 && span >= 0.25 ? fitLine(points) : null;
  const base = Math.min(held, Math.max(0, fitted?.a ?? BASE));
  const days = now.uptime / DAY;
  const perDay = fitted ? fitted.b : days > 0.25 ? (held - base) / days : 0;
  const leak = held - base, wanted = need > 0 ? need : 0.15 * now.limit;
  const facts = {held, leak, perDay, free: now.free, need: wanted};
  if (now.free < wanted && leak >= wanted - now.free && leak > 0)
    return {level: "now", ...facts, title: "Restart Windows to free memory for renders",
      text: "Windows has run out of free memory for renders. Save your work, restart Windows, then start CreativeField again.",
      details: `Windows itself holds ${gb(held)} that no program uses, and only ${gb(now.free)} is left for renders, which need about ${gb(wanted)}. Only a restart gives it back.`};
  if (leak >= Math.max(8 * GB, 0.12 * now.ram) && perDay > 0.5 * GB) {
    const until = Math.max(0, (now.free - wanted) / perDay);
    const today = until < 1;
    return {level: "soon", ...facts, days: until, title: today ? "Restart Windows today" : "Restart Windows soon",
      text: `Windows is slowly running out of free memory. Restart it ${today ? "today" : "in the next days"}.`,
      details: `Windows itself holds ${gb(leak)} more than after a restart, growing about ${gb(perDay)} a day. ` +
        `Renders will start failing in about ${Math.round(until) <= 1 ? "a day" : `${Math.round(until)} days`}.`};
  }
  return null;
}

/** The largest memory any workflow here needed to load: per workflow the median of its recent cold loads. */
async function largestNeed(pool: Pool): Promise<number> {
  const row = (await pool.query(`SELECT max(need)::float AS need FROM (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY u.commit_growth) AS need
      FROM run_usage u JOIN runs r ON r.workspace_id=u.workspace_id AND r.id=u.run_id WHERE u.commit_growth>0 GROUP BY r.capability_id) needs`)).rows[0];
  return Number(row?.need) || 0;
}

/** Samples every SAMPLE_MS into system_memory_samples (one boot's history survives a server restart) and keeps the verdict.
 *  `relieve` (memory-relief.ts) runs before a "Restart Windows now" verdict is shown: it unloads the idle workers on this
 *  computer, whose pinned and shared graphics memory counts as "held" here, and the verdict is taken again on a fresh
 *  reading. While a worker here is busy, its job may be what holds the memory, so "now" waits for the next tick. */
export function startRestartWatch(pool: Pool, read: () => Promise<Reading | null> = readWindows, everyMs = SAMPLE_MS,
  relieve?: () => Promise<{freed: number; busy: number}>) {
  let verdict: Verdict | null = null, busy = false;
  const tick = async () => {
    if (busy) return; busy = true;
    try {
      const now = await read(); if (!now) { verdict = null; return; }
      const held = Math.max(0, now.committed - now.processes);
      await pool.query("INSERT INTO system_memory_samples(boot_at,uptime_s,held,committed,limit_bytes,ram) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",
        [now.bootAt, now.uptime, held, now.committed, now.limit, now.ram]);
      await pool.query("DELETE FROM system_memory_samples WHERE boot_at<>$1", [now.bootAt]);
      const samples = (await pool.query("SELECT uptime_s::float AS uptime,held::float AS held FROM system_memory_samples WHERE boot_at=$1 ORDER BY uptime_s", [now.bootAt])).rows;
      const need = await largestNeed(pool);
      verdict = restartVerdict(now, samples, need);
      if (verdict?.level === "now" && relieve) {
        const relief = await relieve();
        const again = relief.freed ? await read() : now;
        verdict = again ? restartVerdict(again, samples, need) : null;
        if (verdict?.level === "now" && relief.busy) verdict = null;
      }
    } catch { /* the database is starting or closing: the next tick tries again */ }
    finally { busy = false; }
  };
  void tick();
  const timer = setInterval(() => void tick(), everyMs); timer.unref();
  return {tick, verdict: () => verdict, close: () => clearInterval(timer)};
}

export async function restartRoutes(app: FastifyInstance, pool: Pool, watch: {verdict: () => Verdict | null}) {
  app.get("/api/v1/workspaces/:workspaceId/system-health", async request => {
    const {workspaceId} = z.object({workspaceId: z.uuid()}).strict().parse(request.params);
    await member(pool, request, workspaceId);
    /* Only for someone who renders: never a first impression, only after a render was started here in the last hour. */
    const renders = !!watch.verdict() && !!(await pool.query("SELECT 1 FROM runs WHERE workspace_id=$1 AND created_at>now()-interval '1 hour' LIMIT 1", [workspaceId])).rows.length;
    const v = renders ? watch.verdict() : null;
    return {restart: v ? {level: v.level, title: v.title, text: v.text, details: v.details, heldGb: Math.round(v.held / GB), perDayGb: Math.round(v.perDay / GB * 10) / 10, days: v.days} : null};
  });
}
