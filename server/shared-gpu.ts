/* Pictures for signed-in visitors on a graphics card the operator rents. Off unless every setting below is
   there; a missing or odd one switches the whole part off instead of guessing.

     run (execution.ts) -> bridge on 127.0.0.2 (speaks ComfyUI's own addresses) -> RunPod Serverless -> picture -> library

   The bridge exists so nothing in the run machinery had to change: to it this is one more ComfyUI. What may run and what
   it may cost is decided here, from the database and not from the request:
   - only accounts, only the listed workflows, and only their own graph with values inside the limits below;
   - per account and day a number of renders; for the whole site a daily amount in dollars. The most a render can cost is
     put aside before it is sent, under one lock, so parallel requests cannot pass the amount together;
   - the run id is the key of gpu_jobs: a run is sent once, and an unclear answer is never sent again;
   - when the database, the settings or the provider do not answer, nothing is sent.

   States of a job:  refused | submitting -> queued -> running -> succeeded / failed / canceled
   `submitting` without an answer for a minute counts as failed, and what was put aside stays spent. */
import http from "node:http";
import type {FastifyInstance} from "fastify";
import type {Pool} from "pg";
import {HttpError, principal, type Principal} from "./auth";
import type {CapabilityBundle} from "../src/capabilities/types";
import type {ServerConfig} from "./config";
import {transaction} from "./db";
import {SHARED_GPU_ORIGIN} from "./public-host";
import {probeWorker} from "./workers";

/** What the rented card may make. Weights are Apache-2.0, so offering them on a website is allowed; the MiniMax H3 video
 *  models need a licence decision first. `max` bounds the values a visitor can set. */
export const SHARED_WORKFLOWS: Record<string, {max: Record<string, number>; pixels: number}> = {
  "z-image-turbo-t2i": {max: {batch_size: 1, steps: 12, width: 1536, height: 1536}, pixels: 1536 * 1024},
};
/** Seconds a cold start and the wait after a job may be billed on top of the job itself. */
const START_SECONDS = 60, IDLE_SECONDS = 5;
const MAX_OUTPUT = 25 * 1024 * 1024;

export type SharedGpuConfig = {key: string; endpoint: string; dailyUsd: number; usdPerSecond: number; perAccount: number; maxSeconds: number};
export function sharedGpuConfig(env: NodeJS.ProcessEnv = process.env): SharedGpuConfig | undefined {
  const number = (name: string, least: number, most: number) => { const value = Number(env[name]?.trim() || NaN); return value >= least && value <= most ? value : undefined; };
  const key = env.RUNPOD_API_KEY?.trim(), endpoint = env.RUNPOD_ENDPOINT_ID?.trim();
  const dailyUsd = number("CREATIVEFIELD_GPU_DAILY_USD", 0.01, 1000), usdPerSecond = number("CREATIVEFIELD_GPU_USD_PER_SECOND", 0.00001, 0.01);
  const perAccount = number("CREATIVEFIELD_GPU_ACCOUNT_DAILY", 1, 1000), maxSeconds = number("CREATIVEFIELD_GPU_MAX_SECONDS", 10, 900);
  if (!key || !endpoint || !/^[a-z0-9-]{4,64}$/i.test(endpoint) || !dailyUsd || !usdPerSecond || !perAccount || !maxSeconds) return undefined;
  return {key, endpoint, dailyUsd, usdPerSecond, perAccount: Math.floor(perAccount), maxSeconds};
}
export const reservedUsd = (config: SharedGpuConfig) => (config.maxSeconds + START_SECONDS + IDLE_SECONDS) * config.usdPerSecond;

type Graph = Record<string, {class_type: string; inputs: Record<string, unknown>}>;
/** The stored graph must be the workflow's own: same nodes, same links, same files. Only its controls may differ, inside the limits. */
export function graphProblem(bundle: CapabilityBundle, graph: unknown): string | undefined {
  const limits = SHARED_WORKFLOWS[bundle.manifest.id], template = bundle.template as unknown as Graph, made = graph as Graph;
  const other = "Free renders use this workflow as it is. Changed graphs run in the app or on your Comfy account.";
  if (!limits || !made || typeof made !== "object" || Object.keys(made).sort().join() !== Object.keys(template).sort().join()) return other;
  const bound = new Map<string, {id: string; type: string}>();
  for (const control of bundle.manifest.controls) { const at = (control as {binding?: {node: string; field: string}}).binding; if (at) bound.set(`${at.node}.${at.field}`, {id: control.id, type: control.type}); }
  const values: Record<string, number> = {};
  for (const [id, node] of Object.entries(template)) {
    const mine = made[id];
    if (mine?.class_type !== node.class_type || Object.keys(mine.inputs ?? {}).sort().join() !== Object.keys(node.inputs).sort().join()) return other;
    for (const [field, value] of Object.entries(node.inputs)) {
      const control = bound.get(`${id}.${field}`), got = mine.inputs[field];
      if (!control) { if (field !== "filename_prefix" && JSON.stringify(got) !== JSON.stringify(value)) return other; continue; }
      if (control.type === "string") { if (typeof got !== "string" || got.length > 8000) return "The description is too long for a free render."; continue; }
      if (typeof got !== "number" || !Number.isInteger(got) || got < 0) return other;
      values[control.id] = got;
      if (limits.max[control.id] !== undefined && got > limits.max[control.id]) return "Free renders make one picture at a time, up to 1536 pixels wide or high.";
    }
  }
  return (values.width ?? 1) * (values.height ?? 1) > limits.pixels ? "Free renders go up to 1536 × 1024 pixels. Choose a smaller size." : undefined;
}

type Job = {run_id: string; workspace_id: string; state: string; remote_id: string | null; error: string | null; age: number};
type Remote = {id?: unknown; status?: unknown; delayTime?: unknown; executionTime?: unknown; output?: unknown; error?: unknown};
const LOST = "The graphics card did not confirm this render. It was not sent a second time. Try again.";

export class SharedGpu {
  private pictures = new Map<string, {name: string; data: Buffer}[]>();
  private asked = new Map<string, number>();
  constructor(private pool: Pool, private config: SharedGpuConfig, private catalogue: CapabilityBundle[], private send: typeof fetch = fetch, private everyMs = 2000) {}

  private async provider(path: string, body?: unknown): Promise<{status: number; json: Remote}> {
    const response = await this.send(`https://api.runpod.ai/v2/${this.config.endpoint}/${path}`, {method: body === undefined ? "GET" : "POST", redirect: "error",
      headers: {authorization: `Bearer ${this.config.key}`, "content-type": "application/json"}, ...(body === undefined ? {} : {body: JSON.stringify(body)}), signal: AbortSignal.timeout(30_000)});
    return {status: response.status, json: await response.json().catch(() => ({})) as Remote};
  }

  /** What an account has left today, and whether the site's amount still covers a render. */
  async left(userId: string, db: Pick<Pool, "query"> = this.pool): Promise<{left: number; open: boolean}> {
    const row = (await db.query(`SELECT count(*) FILTER(WHERE user_id=$1)::int AS mine,COALESCE(sum(COALESCE(cost_usd,reserved_usd)),0)::float8 AS spent
      FROM gpu_jobs WHERE day=(now() AT TIME ZONE 'UTC')::date AND state<>'refused'`, [userId])).rows[0];
    return {left: Math.max(0, this.config.perAccount - row.mine), open: row.spent + reservedUsd(this.config) <= this.config.dailyUsd};
  }

  /** Takes a run once. Every way out leaves a row that says what happened. */
  async submit(runId: string, workspaceId: string): Promise<boolean> {
    const run = (await this.pool.query(`SELECT r.graph,r.capability_id,r.created_by,u.linked_at IS NOT NULL AS account FROM runs r
      JOIN users u ON u.id=r.created_by JOIN workers w ON w.workspace_id=r.workspace_id AND w.id=r.worker_id
      WHERE r.id=$1 AND r.workspace_id=$2 AND r.state='submitting' AND r.remote_id IS NULL AND w.origin=$3`, [runId, workspaceId, SHARED_GPU_ORIGIN])).rows[0];
    if (!run) return false;
    const bundle = this.catalogue.find(found => found.manifest.id === run.capability_id && SHARED_WORKFLOWS[found.manifest.id]);
    let refusal = !run.account ? "Sign in to use the free renders." : !bundle ? "This tool is not part of the free renders." : graphProblem(bundle, run.graph);
    const reserved = reservedUsd(this.config);
    const taken = await transaction(this.pool, async client => {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('shared-gpu',0))");
      if (!refusal) {
        const today = await this.left(run.created_by, client);
        if (!today.open) refusal = SITE_USED_UP; else if (!today.left) refusal = ACCOUNT_USED_UP;
      }
      return (await client.query("INSERT INTO gpu_jobs(run_id,workspace_id,user_id,state,reserved_usd,error) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING run_id",
        [runId, workspaceId, run.created_by, refusal ? "refused" : "submitting", refusal ? 0 : reserved, refusal ?? null])).rowCount === 1;
    });
    if (!taken || refusal) return true;
    try {
      const {status, json} = await this.provider("run", {input: {workflow: run.graph}, policy: {executionTimeout: this.config.maxSeconds * 1000, ttl: (this.config.maxSeconds + 600) * 1000}});
      if (status >= 200 && status < 300 && typeof json.id === "string" && json.id) {
        const kept = await this.pool.query("UPDATE gpu_jobs SET remote_id=$2,state=CASE state WHEN 'submitting' THEN 'queued' ELSE state END WHERE run_id=$1 RETURNING state", [runId, json.id]);
        /* Canceled while it was being sent: stop it there too. */
        if (kept.rows[0]?.state !== "queued") await this.provider(`cancel/${encodeURIComponent(json.id)}`, {});
      }
      /* A clear no costs nothing. Anything unclear keeps the money put aside. */
      else if (status >= 400 && status < 500) await this.close(runId, "failed", "The rented graphics card is not available right now. Try again later.", 0);
      else await this.close(runId, "failed", LOST);
    } catch { await this.close(runId, "failed", LOST); }
    return true;
  }

  private close(runId: string, state: "succeeded" | "failed" | "canceled", error?: string, cost?: number) {
    return this.pool.query("UPDATE gpu_jobs SET state=$2,error=$3,cost_usd=COALESCE($4,cost_usd,reserved_usd) WHERE run_id=$1 AND state IN ('submitting','queued','running')", [runId, state, error ?? null, cost ?? null]);
  }
  private cost(remote: Remote): number | undefined {
    const ms = (value: unknown) => typeof value === "number" && value >= 0 ? value / 1000 : undefined, ran = ms(remote.executionTime);
    return ran === undefined ? undefined : (ran + Math.min(START_SECONDS, ms(remote.delayTime) ?? START_SECONDS) + IDLE_SECONDS) * this.config.usdPerSecond;
  }

  private async job(runId: string): Promise<Job | undefined> {
    return (await this.pool.query("SELECT run_id,workspace_id,state,remote_id,error,extract(epoch FROM now()-created_at)::float8 AS age FROM gpu_jobs WHERE run_id=$1", [runId])).rows[0];
  }
  /** The job as it stands, asking the provider at most every two seconds. */
  async look(runId: string): Promise<Job | undefined> {
    const job = await this.job(runId);
    if (!job) return undefined;
    if (job.state === "submitting" && job.age > 60) { await this.close(runId, "failed", LOST); return this.job(runId); }
    const open = job.state === "queued" || job.state === "running";
    /* Finished, but the pictures went with a restart: the provider keeps them for half an hour. */
    const again = job.state === "succeeded" && !this.pictures.has(runId);
    if (!job.remote_id || !(open || again) || Date.now() - (this.asked.get(runId) ?? 0) < this.everyMs) return job;
    this.asked.set(runId, Date.now());
    let answer: {status: number; json: Remote};
    try { answer = await this.provider(`status/${encodeURIComponent(job.remote_id)}`); } catch { return job; }
    const {status, json} = answer;
    if (status === 404) { if (open) await this.close(runId, "failed", "The render waited too long for a graphics card and was dropped. Try again."); return this.job(runId); }
    if (status !== 200) return job;
    if (json.status === "IN_PROGRESS" && job.state === "queued") await this.pool.query("UPDATE gpu_jobs SET state='running' WHERE run_id=$1 AND state='queued'", [runId]);
    if (json.status === "COMPLETED") {
      const pictures = readPictures(json.output);
      if (pictures.length) { this.keep(runId, pictures); await this.close(runId, "succeeded", undefined, this.cost(json)); }
      else await this.close(runId, "failed", "The render finished without a picture. Try again.", this.cost(json));
    }
    if (json.status === "FAILED") await this.close(runId, "failed", "The render did not finish on the rented graphics card. Try again.", this.cost(json));
    if (json.status === "TIMED_OUT") await this.close(runId, "failed", "The render took too long and was stopped. Try a smaller picture.");
    if (json.status === "CANCELLED") await this.close(runId, "canceled", undefined, this.cost(json));
    return this.job(runId);
  }
  private keep(runId: string, pictures: {name: string; data: Buffer}[]) {
    this.pictures.set(runId, pictures);
    while (this.pictures.size > 20) this.pictures.delete(this.pictures.keys().next().value!);
    while (this.asked.size > 500) this.asked.delete(this.asked.keys().next().value!);
  }

  async cancel(runId: string): Promise<boolean> {
    const job = await this.job(runId);
    if (!job || !["submitting", "queued", "running"].includes(job.state)) return false;
    if (job.remote_id) { const {status} = await this.provider(`cancel/${encodeURIComponent(job.remote_id)}`, {}); if (status >= 400 && status !== 404) return false; }
    /* The card may have been starting or working: what was put aside counts as spent. */
    await this.close(runId, "canceled");
    return true;
  }

  /** ComfyUI's history entry for a job, or nothing while it is open. */
  private entry(job: Job, graph?: Graph) {
    const meta = {comfyfield: {runId: job.run_id, workspaceId: job.workspace_id}}, prompt = [0, job.run_id, graph ?? {}, meta, []];
    if (job.state === "succeeded") {
      const pictures = this.pictures.get(job.run_id), save = Object.entries(graph ?? {}).find(([, node]) => node.class_type === "SaveImage")?.[0] ?? "9";
      return pictures && {prompt, outputs: {[save]: {images: pictures.map((_, index) => ({filename: `${job.run_id}-${index}.png`, subfolder: "", type: "output"}))}}, status: {status_str: "success", completed: true, messages: []}};
    }
    if (job.state === "canceled") return {prompt, outputs: {}, status: {status_str: "error", completed: false, messages: [["execution_interrupted", {}]]}};
    if (job.state === "failed" || job.state === "refused") return {prompt, outputs: {}, status: {status_str: "error", completed: false, messages: [["execution_error", {node_type: "SharedGpu", exception_type: "SharedGpu", exception_message: job.error ?? LOST}]]}};
    return undefined;
  }
  async history(runId: string) {
    const job = await this.look(runId);
    if (!job) return {};
    const graph = (await this.pool.query("SELECT graph FROM runs WHERE id=$1", [runId])).rows[0]?.graph as Graph | undefined, entry = this.entry(job, graph);
    return entry ? {[runId]: entry} : {};
  }
  async queue() {
    /* A finished job whose pictures are being fetched again still counts as running, so nobody takes it for lost. */
    const rows = (await this.pool.query("SELECT run_id,workspace_id,state FROM gpu_jobs WHERE state IN ('submitting','queued','running') OR state='succeeded' AND created_at>now()-interval '30 minutes' LIMIT 1000")).rows as Job[];
    const item = (job: Job) => [0, job.run_id, {}, {comfyfield: {runId: job.run_id, workspaceId: job.workspace_id}}, []];
    return {queue_running: rows.filter(job => job.state === "running" || job.state === "succeeded" && !this.pictures.has(job.run_id)).map(item), queue_pending: rows.filter(job => job.state === "queued" || job.state === "submitting").map(item)};
  }
  picture(name: string): Buffer | undefined {
    const match = /^([0-9a-f-]{36})-(\d)\.png$/.exec(name);
    return match ? this.pictures.get(match[1])?.[Number(match[2])]?.data : undefined;
  }

  /** The nodes and files of the listed workflows, as ComfyUI would name them. */
  inventory() {
    const bundles = this.catalogue.filter(bundle => SHARED_WORKFLOWS[bundle.manifest.id]), nodes: Record<string, unknown> = {}, models: Record<string, string[]> = {};
    for (const bundle of bundles) {
      for (const node of Object.values(bundle.template as unknown as Graph)) nodes[node.class_type] = {input: {required: {}}, output: [], name: node.class_type};
      for (const need of bundle.manifest.routes.flatMap(route => route.requirements)) if (need.kind === "model" && need.location) (models[need.location] ??= []).push(need.name);
    }
    return {nodes, models};
  }
}

const SITE_USED_UP = "The free renders are used up for today. They come back at midnight UTC. Your own Comfy key or the app still work.";
const ACCOUNT_USED_UP = "You have reached your daily limit of free renders. It resets at midnight UTC. Your own Comfy key or the app still work.";

/** The answer of runpod/worker-comfyui: {images: [{filename, type: "base64", data}]}. Only real PNG files are taken. */
export function readPictures(output: unknown): {name: string; data: Buffer}[] {
  const images = (output as {images?: unknown} | null)?.images;
  if (!Array.isArray(images)) return [];
  return images.slice(0, 4).flatMap(image => {
    if (image?.type !== "base64" || typeof image.data !== "string" || image.data.length > MAX_OUTPUT * 1.4) return [];
    const data = Buffer.from(image.data.replace(/^data:[^,]*,/, ""), "base64");
    return data.length <= MAX_OUTPUT && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? [{name: String(image.filename ?? "picture.png"), data}] : [];
  });
}

/** ComfyUI's addresses, only for this server itself: 127.0.0.2 is not reachable from outside and visitors cannot add workers. */
function bridge(gpu: SharedGpu): http.Server {
  const known = gpu.inventory();
  return http.createServer((request, response) => {
    const answer = (status: number, body: unknown) => { response.writeHead(status, {"content-type": "application/json"}); response.end(JSON.stringify(body)); };
    void (async () => {
      const url = new URL(request.url ?? "/", SHARED_GPU_ORIGIN), path = url.pathname.replace(/^\/api(?=\/)/, "");
      const chunks: Buffer[] = []; let size = 0;
      for await (const chunk of request) { size += chunk.length; if (size > 4e6) return answer(413, {}); chunks.push(chunk); }
      const [, first, second, third] = path.split("/").map(decodeURIComponent);
      if (request.method === "POST") {
        if (path === "/prompt") {
          const ids = JSON.parse(Buffer.concat(chunks).toString())?.extra_data?.comfyfield;
          const id = /^[0-9a-f-]{36}$/;
          if (!id.test(ids?.runId) || !id.test(ids?.workspaceId) || !await gpu.submit(ids.runId, ids.workspaceId)) return answer(400, {error: "Unknown run"});
          return answer(200, {prompt_id: ids.runId, number: 0, node_errors: {}});
        }
        if (first === "jobs" && third === "cancel") return answer(200, {cancelled: await gpu.cancel(second)});
        if (path === "/free") return answer(200, {});
        return answer(404, {});
      }
      if (first === "object_info") return answer(200, second ? (known.nodes[second] ? {[second]: known.nodes[second]} : {}) : known.nodes);
      if (first === "models") return answer(200, known.models[second] ?? []);
      /* No device listed: the memory and card guards leave this worker alone, because the card is elsewhere. */
      if (path === "/system_stats") return answer(200, {system: {os: "shared", ram_total: 64e9, ram_free: 60e9}, devices: []});
      if (path === "/queue") return answer(200, await gpu.queue());
      if (first === "history") return answer(200, second ? /^[0-9a-f-]{36}$/.test(second) ? await gpu.history(second) : {} : {});
      if (path === "/view") {
        const data = gpu.picture(url.searchParams.get("filename") ?? "");
        if (!data) return answer(404, {});
        response.writeHead(200, {"content-type": "image/png", "content-length": data.length}); return response.end(data);
      }
      return answer(404, {});
    })().catch(() => { if (!response.headersSent) answer(500, {}); else response.end(); });
  });
}

let check: ((user: Principal, db?: Pick<Pool, "query">) => Promise<void>) | undefined;
/** Refuses a free render that cannot be made, in a plain sentence: the pre-check of a new run and of "Try again". */
export const checkFreeRender = async (user: Principal, db?: Pick<Pool, "query">) => { await check?.(user, db); };

let attach: ((userId: string) => Promise<void>) | undefined;
/** Gives an account's workspace the shared worker. Does nothing where none is set up. */
export const attachSharedGpu = async (userId: string) => { await attach?.(userId).catch(error => console.warn(`[gpu] ${(error as Error).message}`)); };

export function sharedGpuRoutes(app: FastifyInstance, pool: Pool, config: ServerConfig, catalogue: CapabilityBundle[], send?: typeof fetch): void {
  if (!config.guestPerBrowser) return;
  const settings = sharedGpuConfig(), gpu = settings && new SharedGpu(pool, settings, catalogue, send);
  let live = false;
  /** For the choice where a tool cannot run: is there a free way, for whom, and how much is left. Never says what it costs. */
  app.get("/api/v1/auth/free-renders", async request => {
    if (!gpu || !live) return {offered: false};
    const user = await principal(pool, request).catch(() => undefined);
    if (!user?.account) return {offered: true, signedIn: false, perDay: settings.perAccount};
    const worker = (await pool.query("SELECT w.id,w.workspace_id FROM workers w JOIN memberships m ON m.workspace_id=w.workspace_id WHERE m.user_id=$1 AND w.origin=$2 AND w.enabled ORDER BY w.workspace_id", [user.id, SHARED_GPU_ORIGIN])).rows;
    const {left, open} = await gpu.left(user.id);
    return {offered: true, signedIn: true, perDay: settings.perAccount, left: open ? left : 0, workers: worker.map(row => ({id: row.id, workspaceId: row.workspace_id}))};
  });
  /* A plain sentence before a run is even written. The binding check is in submit(). */
  app.addHook("preHandler", async request => {
    const workerId = (request.body as {workerId?: unknown} | undefined)?.workerId;
    if (request.method !== "POST" || !gpu || typeof workerId !== "string" || !/^\/api\/v1\/workspaces\/[^/]+\/runs$/.test(request.url.split("?")[0]) || !/^[0-9a-f-]{36}$/i.test(workerId)) return;
    if (!(await pool.query("SELECT 1 FROM workers WHERE id=$1 AND origin=$2", [workerId, SHARED_GPU_ORIGIN])).rowCount) return;
    await checkFreeRender(await principal(pool, request));
  });
  if (gpu) check = async (user, db) => {
    if (!user.account) throw new HttpError(403, "Sign in to use the free renders.");
    const {left, open} = await gpu.left(user.id, db);
    if (!open) throw new HttpError(429, SITE_USED_UP);
    if (!left) throw new HttpError(429, ACCOUNT_USED_UP);
  };
  let server: http.Server | undefined;
  app.addHook("onReady", async () => {
    if (!gpu) { await pool.query("UPDATE workers SET enabled=false WHERE origin=$1", [SHARED_GPU_ORIGIN]); return; }
    const place = new URL(SHARED_GPU_ORIGIN), made = bridge(gpu);
    try { await new Promise<void>((resolve, reject) => { made.once("error", reject); made.listen(Number(place.port), place.hostname, resolve); }); }
    catch (error) { console.warn(`[gpu] shared renders stay off: ${(error as Error).message}`); return; }
    server = made; live = true;
    const give = async (userId?: string) => {
      const rows = (await pool.query(`INSERT INTO workers(id,workspace_id,name,origin,kind,api_prefix)
        SELECT gen_random_uuid(),x.workspace_id,'CreativeField free renders',$1,'local','' FROM (SELECT DISTINCT m.workspace_id FROM memberships m JOIN users u ON u.id=m.user_id WHERE u.linked_at IS NOT NULL AND ($2::uuid IS NULL OR u.id=$2)) x
        ON CONFLICT(workspace_id,origin) DO UPDATE SET enabled=true RETURNING *`, [SHARED_GPU_ORIGIN, userId ?? null])).rows;
      if (userId) for (const worker of rows) await probeWorker(pool, catalogue, worker);
    };
    attach = give;
    await give();
  });
  app.addHook("onClose", async () => { check = undefined; if (server) { attach = undefined; live = false; await new Promise(resolve => { server!.close(resolve); server!.closeAllConnections(); }); } });
}
