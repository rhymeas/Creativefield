/* The worker's own supervisor reports in, and is told when to restart its ComfyUI ( pass 2,/3188;
   user 2026-12-05 with an outside review's guardrails).

   The heartbeat goes out from the worker's computer to the app, so a worker at home behind a router needs no open port.
   - Authenticated: `Authorization: Bearer <workerId>.<secret>`. The secret is per worker, kept only as its sha256
     (workers.heartbeat_hash) and compared in constant time. A wrong or unknown token writes nothing (401).
   - Cheap: at most one write per worker every WRITE_EVERY_MS, except a change of state, which is always written;
     the body is small, validated and capped.
   - One list of broken-worker errors: the answer carries `restart {reason, after}` when the server's breaker reads
     this worker broken (worker-breaker.ts, which uses broken-worker.ts). The supervisor never matches error text;
     `after` (the failed run) lets it restart once per failure.
   - One owner of restarts: while a supervisor reported within SUPERVISED_MS (worker-supervised.ts), broken-worker.ts
     asks it to restart instead of restarting the worker itself.
   Stall rule (CONVE-2997): sign of life = a heartbeat; limit = STALE_MS; past it the app shows the supervisor silent and
   the server takes restarts back on this computer. */
import {createHash, randomBytes, timingSafeEqual} from "node:crypto";
import {mkdir, writeFile} from "node:fs/promises";
import path from "node:path";
import type {FastifyInstance} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {HttpError, member} from "./auth";
import {workerBreaker} from "./worker-breaker";
import {noteHeartbeat, pendingRestart} from "./worker-supervised";

export const WRITE_EVERY_MS = 10_000;
export const STALE_MS = 2 * 60_000;

/** Per worker: the breaker failure a restart was asked for, and the supervisor's restart count at that moment. */
const signalled = new Map<string, {after: string; restarts: number}>();
const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");

/** A new secret for this worker; the old one stops working. Returned once, stored only as its hash. */
export async function issueHeartbeatToken(pool: Pool, workspaceId: string, workerId: string): Promise<string> {
  const secret = randomBytes(32).toString("base64url");
  const moved = await pool.query("UPDATE workers SET heartbeat_hash=$3 WHERE workspace_id=$1 AND id=$2 RETURNING id", [workspaceId, workerId, hash(secret)]);
  if (!moved.rowCount) throw new HttpError(404, "Worker not found");
  return `${workerId}.${secret}`;
}

/** On this computer, every local worker gets a token file the supervisor reads by itself (no copying of secrets). */
export const tokenFolder = () => path.resolve(process.env.COMFYFIELD_HOME?.trim() || ".comfyfield", "worker-tokens");
export async function writeLocalTokens(pool: Pool, folder = tokenFolder()): Promise<number> {
  const workers = (await pool.query("SELECT id,workspace_id FROM workers WHERE kind='local' AND enabled=true AND origin ~ '^https?://(127\\.0\\.0\\.1|localhost|\\[::1\\])(:|/|$)'")).rows;
  await mkdir(folder, {recursive: true});
  for (const worker of workers) await writeFile(path.join(folder, `${worker.id}.token`), await issueHeartbeatToken(pool, worker.workspace_id, worker.id), {mode: 0o600});
  return workers.length;
}

/** What the supervisor reports. */
export const heartbeatBody = z.object({
  state: z.enum(["starting", "running", "restarting", "given_up"]),
  comfy: z.object({alive: z.boolean(), answering: z.boolean()}).strict(),
  restarts: z.number().int().min(0).max(1000),
  reason: z.string().max(300).optional(),
  version: z.string().max(40).optional(),
}).strict();
export type Heartbeat = z.infer<typeof heartbeatBody> & {at: string};

/** The supervisor's last report as the app shows it: fresh, or silent since `at`. */
export function supervisorView(heartbeat: unknown, at: string | Date | null | undefined, now = Date.now()) {
  if (!heartbeat || !at) return undefined;
  const beat = heartbeat as Heartbeat, seen = new Date(at).getTime();
  return {state: now - seen > STALE_MS ? "silent" as const : beat.state, at: new Date(seen).toISOString(), restarts: beat.restarts, ...(beat.reason ? {reason: beat.reason} : {})};
}

async function authenticate(pool: Pool, header: string | undefined) {
  const match = /^Bearer ([0-9a-f-]{36})\.([A-Za-z0-9_-]{20,100})$/.exec(header ?? "");
  if (!match) throw new HttpError(401, "Heartbeat token missing or malformed");
  const row = (await pool.query("SELECT id,workspace_id,name,origin,kind,enabled,inventory,heartbeat_hash,heartbeat_at FROM workers WHERE id=$1", [match[1]])).rows[0];
  const expected = Buffer.from(String(row?.heartbeat_hash ?? "").padEnd(64, "0"), "hex"), given = Buffer.from(hash(match[2]), "hex");
  if (!row?.heartbeat_hash || expected.length !== given.length || !timingSafeEqual(expected, given)) throw new HttpError(401, "Heartbeat token not accepted");
  return row;
}

export async function heartbeatRoutes(app: FastifyInstance, pool: Pool) {
  app.post("/api/v1/worker-heartbeat", {bodyLimit: 4_096}, async request => {
    const worker = await authenticate(pool, request.headers.authorization);
    const parsed = heartbeatBody.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, "Heartbeat body not understood");
    noteHeartbeat(worker.id, parsed.data, Date.now(), worker.origin);
    await pool.query("UPDATE workers SET heartbeat=$3,heartbeat_at=now() WHERE workspace_id=$1 AND id=$2 AND (heartbeat_at IS NULL OR heartbeat_at<now()-make_interval(secs=>$4) OR heartbeat->>'state' IS DISTINCT FROM $5)",
      [worker.workspace_id, worker.id, JSON.stringify(parsed.data), WRITE_EVERY_MS / 1000, parsed.data.state]);   // a new state is always written
    // The structured restart signal: broken-worker.ts or the breaker decided; the supervisor only acts, once per `after`.
    const asked = pendingRestart(worker.id);
    if (asked) return {restart: asked};
    // The supervisor restarted after the signal and runs again: a new process, so the breaker lets runs through.
    const sent = signalled.get(worker.id);
    if (sent && parsed.data.restarts > sent.restarts && parsed.data.state === "running") {
      workerBreaker.markRestarted(worker, sent.after);
      signalled.delete(worker.id);
    }
    const status = await workerBreaker.status(pool, worker);
    if ((status.state !== "broken" && status.state !== "trial") || !status.failedRunId) return {};
    if (signalled.get(worker.id)?.after !== status.failedRunId) signalled.set(worker.id, {after: status.failedRunId, restarts: parsed.data.restarts});
    return {restart: {reason: status.reason, after: status.failedRunId}};
  });

  app.post("/api/v1/workspaces/:workspaceId/workers/:workerId/heartbeat-token", async request => {
    const {workspaceId, workerId} = z.object({workspaceId: z.uuid(), workerId: z.uuid()}).strict().parse(request.params);
    await member(pool, request, workspaceId, "admin");
    return {token: await issueHeartbeatToken(pool, workspaceId, workerId)};
  });
}
