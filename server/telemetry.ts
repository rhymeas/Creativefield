/* Usage totals without tracking. One table of daily numbers; see src/telemetry-events.ts for the full list.
   - Hosted site: the browser reports page events, the server counts sign-ups and renders itself.
   - Installed app: totals stay in the local database. They leave only while "Help improve CreativeField" is on
     (off by default), once an hour, to the hosted site and nowhere else. Installation outcomes are noted before anybody
     could switch it on, stay on the computer, and go along only if the person does.
   Addresses are used for the limit in memory and are never stored or logged. */
import type {FastifyInstance} from "fastify";
import type {Pool, PoolClient} from "pg";
import {z} from "zod";
import {COUNTED, INSTALL_ERRORS, INSTALL_STEPS, RENDER_REASONS, isCounted, type CountedEvent} from "../src/telemetry-events";
import {clientAddress, network} from "./client-address";
import type {ServerConfig} from "./config";
import {HttpError} from "./auth";
import {transaction} from "./db";
import type {RateLimiter} from "./rate-limit";

type Source = "web" | "desktop";
type Db = Pool | PoolClient;
type Total = {event: CountedEvent; detail: string; count: number};
const today = "(now() AT TIME ZONE 'UTC')::date";
/** Different details one event may have per day; more are added up as "other". Only version numbers could ever reach it. */
const MAX_DETAILS = 60;
const MAX_COUNT = 1000;

/** CREATIVEFIELD_TELEMETRY=off: this server adds up nothing at all, whoever reports (docs/RAILWAY.md). */
export const countingOn = () => process.env.CREATIVEFIELD_TELEMETRY !== "off";

export async function count(db: Db, source: Source, event: CountedEvent, detail = "", amount = 1): Promise<void> {
  if (!countingOn() || !isCounted(event, detail) || amount < 1) return;
  await db.query(`INSERT INTO usage_daily(source,event,detail,count)
    SELECT $1,$2,CASE WHEN EXISTS(SELECT 1 FROM usage_daily WHERE day=${today} AND source=$1 AND event=$2 AND detail=$3)
      OR (SELECT count(*) FROM usage_daily WHERE day=${today} AND source=$1 AND event=$2)<${MAX_DETAILS} THEN $3 ELSE 'other' END,$4
    ON CONFLICT(day,source,event,detail) DO UPDATE SET count=usage_daily.count+excluded.count`, [source, event, detail, amount]);
}

/** Why a render failed, as one of a few fixed words. The message itself is never kept in the totals. */
export function renderReason(error: string | null | undefined): typeof RENDER_REASONS[number] {
  const text = (error ?? "").toLowerCase();
  if (/daily (limit|budget)|limit for today|used up for today/.test(text)) return "daily_limit";
  if (/credit|payment|subscription|upgrade|plan does not/.test(text)) return "no_credit";
  if (/out of memory|not enough (graphics |gpu )?memory|\boom\b|allocation/.test(text)) return "out_of_memory";
  if (/missing|not installed|not found in|value not in list|does not have|download/.test(text)) return "missing_files";
  if (/no sign of life|timed? ?out|took too long|stall|hung/.test(text)) return "timeout";
  if (/restart|no record of this run/.test(text)) return "restarted";
  if (/not reachable|unreachable|refused|offline|not connected|no worker|did not answer|fetch failed|sign in|api key/.test(text)) return "no_worker";
  if (/invalid|unsupported|too (large|long|small|short)|choose|must be/.test(text)) return "bad_input";
  return "other";
}
export function installError(error: unknown): typeof INSTALL_ERRORS[number] {
  const text = String((error as Error)?.message ?? error).toLowerCase();
  if (/enospc|disk|not enough (free )?space/.test(text)) return "disk_full";
  if (/eacces|eperm|blocked|antivirus|permission|denied/.test(text)) return "blocked";
  if (/checksum|sha256|hash|does not match/.test(text)) return "checksum";
  if (/timed? ?out|too long/.test(text)) return "timeout";
  if (/enotfound|econn|network|fetch|download|internet|http \d/.test(text)) return "network";
  if (/start|load|answer/.test(text)) return "start_failed";
  return "other";
}

/** Set by buildServer on an installed app, so the installer can note its outcome without knowing about the database. */
let notes: Pool | undefined;
export function noteInstall(step: typeof INSTALL_STEPS[number], error?: unknown): void {
  if (notes) void count(notes, "desktop", "install_step", `${step}:${error === undefined ? "ok" : `failed:${installError(error)}`}`).catch(() => {});
}

const helps = async (pool: Pool) => !!(await pool.query("SELECT 1 FROM users WHERE help_improve LIMIT 1")).rowCount;

/** Counts each run once when it starts and once when it ends. Marking and adding are one transaction, so a restart neither
 *  loses nor repeats a run. With counting off, runs are only marked: switching it on later reports nothing from before. */
export async function sweepRuns(pool: Pool, source: Source, counting: boolean): Promise<void> {
  await transaction(pool, async client => {
    const started = await client.query("UPDATE runs SET counted_start=true WHERE NOT counted_end AND NOT counted_start AND state<>'pending' RETURNING state");
    const ended = await client.query("UPDATE runs SET counted_end=true WHERE NOT counted_end AND state IN ('succeeded','failed','canceled') RETURNING state,error");
    if (!counting) return;
    const totals = new Map<string, Total>(), add = (event: CountedEvent, detail = "") => {
      const key = `${event}:${detail}`, total = totals.get(key);
      if (total) total.count++; else totals.set(key, {event, detail, count: 1});
    };
    for (const _ of started.rows) add("render_started");
    for (const run of ended.rows) if (run.state === "failed") add("render_failed", renderReason(run.error)); else add(run.state === "succeeded" ? "render_finished" : "render_canceled");
    for (const {event, detail, count: amount} of [...totals.values()].sort((a, b) => a.event.localeCompare(b.event) || a.detail.localeCompare(b.detail))) await count(client, source, event, detail, amount);
  });
}

const HOME = "https://www.creativefield.app";
/** Sends an installed app's totals to the hosted site. They are taken out first and put back if it was not reached. */
export async function sendTotals(pool: Pool, send: typeof fetch = fetch): Promise<number> {
  if (!await helps(pool)) return 0;
  const rows = (await pool.query("DELETE FROM usage_daily WHERE ctid IN (SELECT ctid FROM usage_daily WHERE source='desktop' ORDER BY day LIMIT 50) RETURNING event,detail,count::int AS count")).rows as Total[];
  if (!rows.length) return 0;
  const events = rows.filter(row => isCounted(row.event, row.detail)).map(row => ({...row, count: Math.min(row.count, MAX_COUNT)}));
  try {
    const answer = await send(`${HOME}/api/v1/telemetry`, {method: "POST", redirect: "error", credentials: "omit", signal: AbortSignal.timeout(15_000),
      headers: {"content-type": "application/json", origin: HOME}, body: JSON.stringify({source: "desktop", events})});
    if (!answer.ok && answer.status !== 400) throw new Error(String(answer.status));
    return events.length;
  } catch {
    /* Switched off meanwhile: gone is gone. */
    if (await helps(pool)) for (const row of rows) await count(pool, "desktop", row.event, row.detail, row.count);
    return 0;
  }
}

const batch = z.object({
  source: z.literal("desktop").optional(),
  events: z.array(z.object({event: z.string().max(32), detail: z.string().max(48).default(""), count: z.number().int().min(1).max(MAX_COUNT).default(1)}).strict()).min(1).max(50),
}).strict();

export function telemetryRoutes(app: FastifyInstance, pool: Pool, config: ServerConfig, limits: RateLimiter): void {
  const hosted = !!config.guestPerBrowser, local = !!config.localSingleUser;
  notes = local ? pool : undefined;
  app.post("/api/v1/telemetry", async (request, reply) => {
    reply.code(204);
    if (!hosted && !local) return null;
    if (request.headers.dnt === "1" || request.headers["sec-gpc"] === "1") return null;
    const address = network(clientAddress(request));
    limits.take([{key: `count:${address}`, limit: 60, ms: 60_000}, {key: `count-day:${address}`, limit: 1500, ms: 24 * 3600_000}], "Too many reports.");
    const input = batch.parse(request.body), from = input.source ?? "browser";
    /* All or nothing: a report that holds anything outside the list is not one of ours. */
    if (input.events.some(item => !isCounted(item.event, item.detail) || !(COUNTED[item.event].from as readonly string[]).includes(from) || (from === "browser" && item.count !== 1)))
      throw new HttpError(400, "Unknown event");
    if (local && (from === "desktop" || !await helps(pool))) return null;
    for (const item of input.events) {
      if (local && !(COUNTED[item.event as CountedEvent].from as readonly string[]).includes("desktop")) continue;
      await count(pool, local || input.source ? "desktop" : "web", item.event as CountedEvent, item.detail, item.count);
    }
    return null;
  });
  if (!hosted && !local) return;
  const timers: NodeJS.Timeout[] = [];
  const every = (ms: number, work: () => Promise<unknown>) => { const timer = setInterval(() => void work().catch(() => {}), ms); timer.unref(); timers.push(timer); };
  every(60_000, async () => sweepRuns(pool, hosted ? "web" : "desktop", hosted || await helps(pool)));
  const purge = () => purgeTotals(pool);
  app.addHook("onReady", async () => { await purge().catch(() => {}); });
  every(24 * 3600_000, purge);
  if (local && countingOn()) every(3600_000, () => sendTotals(pool));
  app.addHook("onClose", async () => { timers.forEach(clearInterval); if (notes === pool) notes = undefined; });
}

export const purgeTotals = (pool: Pool) => pool.query(`DELETE FROM usage_daily WHERE day<(${today}-interval '13 months')`);

/** The switch itself: on from now, off with everything unsent deleted. */
export async function setHelpImprove(pool: Pool, userId: string, on: boolean): Promise<void> {
  /* Runs from before the switch are marked, not reported. */
  if (on) await sweepRuns(pool, "desktop", false);
  await transaction(pool, async client => {
    await client.query("UPDATE users SET help_improve=$2 WHERE id=$1", [userId, on]);
    if (!on) await client.query("DELETE FROM usage_daily WHERE source='desktop'");
  });
}

/** The same 30 days, one row per day and counter, for the Overview's daily table and CSV. */
export async function dailyTotals(pool: Pool): Promise<{day: string; source: Source; event: string; detail: string; count: number}[]> {
  return (await pool.query(`SELECT to_char(day,'YYYY-MM-DD') AS day,source,event,detail,count::float8 AS count FROM usage_daily WHERE day>=${today}-29 ORDER BY 1,2,3,4`)).rows;
}

/** The last 30 days for the private Overview. */
export async function siteTotals(pool: Pool): Promise<{source: Source; event: string; detail: string; count: number}[]> {
  return (await pool.query(`SELECT source,event,detail,sum(count)::float8 AS count FROM usage_daily WHERE day>=${today}-29 GROUP BY source,event,detail ORDER BY source DESC,event,4 DESC,detail LIMIT 300`)).rows;
}
