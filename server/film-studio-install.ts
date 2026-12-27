/* Is the Film Studio there, and Install when it is not (server/engine/film-studio-pack.ts does the placing, the one
   install job of model-install.ts runs it and restarts ComfyUI).

     no-comfy    no ComfyUI on this computer is connected
     offline     one is connected, none answers
     missing     one answers, without CreativeField's editor (none, or a plain H3 Editor that cannot run in the app)
     installing  the install job runs (or ComfyUI restarts after it)
     ready       the editor answers
   missing --Install--> installing (at once, or waiting its turn) --> ready | missing + `reason` (failed, stopped or a restart the person must do)
   Every state is read again on each request; a remembered "not there" never hides a finished install. */
import type {FastifyInstance} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {HttpError, member} from "./auth";
import type {ServerConfig} from "./config";
import {filmStudioParts} from "./engine/film-studio-pack";
import {findH3Worker, forgetH3Worker} from "./h3-editor";
import {clearH3ProxyAuthCache} from "./h3-proxy";
import {OFFLINE, REMOVED_WORKER, waitingInstalls, type Turn} from "./install-queue";
import {beginInstall, installJob, installOrWait, LOOPBACK_HOSTS, settleInstalls, type InstallItem, type InstallJob} from "./model-install";
import {pressedAgain} from "./pending-install";

export const FILM_STUDIO = "film-studio";
export type FilmStudioStatus = {state: "no-comfy" | "offline" | "missing" | "installing" | "ready";
  /** The ComfyUI the editor runs in, or would be installed into. */ worker?: {id: string; name: string; origin: string};
  /** Install works from here: the app on this computer, asked from this computer. */ canInstall: boolean;
  /** ComfyUI restarts after the install. */ restarting?: boolean;
  /** Another download runs first; this one starts by itself. */ waiting?: boolean;
  /** Why the last install did not finish. */ reason?: string};

type Row = {id: string; name: string; origin: string; inventory?: {models?: string[]} | null};
const LOOPBACK_IPS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const clean = (origin: string) => origin.replace(/\/+$/, "");
const onThisComputer = (origin: string) => { try { return LOOPBACK_HOSTS.has(new URL(origin).hostname); } catch { return false; } };

const LIVE = {
  find: findH3Worker, job: installJob as () => InstallJob | undefined, begin: beginInstall,
  answers: (origin: string) => fetch(`${origin}/system_stats`, {signal: AbortSignal.timeout(3000)}).then(response => response.ok, () => false),
  /* A plain H3 Editor calls ComfyUI at the wrong address inside the app, so only one with our additions counts. */
  adapted: (origin: string) => fetch(`${origin}/h3take/editor`, {signal: AbortSignal.timeout(10_000)}).then(async response => response.ok && (await response.text()).includes("CreativeField embed"), () => false),
};
export type FilmStudioProbes = typeof LIVE;

async function localWorkers(pool: Pool, workspaceId: string) {
  return (await pool.query("SELECT id,name,origin,inventory FROM workers WHERE workspace_id=$1 AND enabled=true AND kind='local' ORDER BY name,id", [workspaceId])).rows as Row[];
}

/** The ComfyUI an install goes to: one that answers, first the one that already has the video models. */
async function installTarget(rows: Row[], answers: FilmStudioProbes["answers"]) {
  const hasModels = (row: Row) => (row.inventory?.models ?? []).some(name => /minimax_h3/i.test(name)) ? 0 : 1;
  for (const row of rows.filter(row => onThisComputer(row.origin)).sort((a, b) => hasModels(a) - hasModels(b))) if (await answers(clean(row.origin))) return row;
  return undefined;
}

export async function filmStudioStatus(pool: Pool, workspaceId: string, canInstall: boolean, probes: FilmStudioProbes = LIVE): Promise<FilmStudioStatus> {
  const rows = await localWorkers(pool, workspaceId), job = probes.job();
  const mine = [job, ...(job?.earlier ?? [])].find(found => found?.capabilityId === FILM_STUDIO && rows.some(row => row.id === found.workerId));
  const view = (row: Row | undefined) => row && {id: row.id, name: row.name, origin: clean(row.origin)};
  if (mine && (mine.state === "installing" || mine.state === "restarting"))
    return {state: "installing", worker: view(rows.find(row => row.id === mine.workerId)), canInstall, ...(mine.state === "restarting" ? {restarting: true} : {})};
  const queued = waitingInstalls().find(found => found.capabilityId === FILM_STUDIO && rows.some(row => row.id === found.workerId));
  if (queued) return {state: "installing", waiting: true, worker: view(rows.find(row => row.id === queued.workerId)), canInstall};
  const origin = await probes.find(pool, workspaceId, true);
  if (origin && await probes.adapted(origin)) {
    /* The editor answers: an install that failed, was stopped or waited for a restart has nothing left to say. */
    const found = rows.find(row => clean(row.origin) === origin);
    settleInstalls(entry => entry.capabilityId === FILM_STUDIO && entry.workerId === found?.id);
    return {state: "ready", worker: view(found), canInstall};
  }
  if (!rows.length) return {state: "no-comfy", canInstall};
  const reason = mine && mine.state !== "done" ? mine.state === "stopped" ? "The install was stopped." : mine.error : undefined;
  const target = await installTarget(rows, probes.answers);
  if (target) return {state: "missing", worker: view(target), canInstall, ...(reason ? {reason} : {})};
  /* A ComfyUI on another computer answers without the editor: Install cannot reach its files. */
  for (const row of rows) if (!onThisComputer(row.origin) && await probes.answers(clean(row.origin))) return {state: "missing", worker: view(row), canInstall: false};
  return {state: "offline", worker: view(rows[0]), canInstall, ...(reason ? {reason} : {})};
}

export async function startFilmStudioInstall(pool: Pool, workspaceId: string, probes: FilmStudioProbes = LIVE) {
  const rows = await localWorkers(pool, workspaceId), target = await installTarget(rows, probes.answers);
  if (!target) throw new HttpError(409, rows.length ? "ComfyUI is not running. Start it, then press Install again." : "Set up CreativeField first, then press Install again.");
  if (!filmStudioParts()) throw new HttpError(409, "This app version does not say what the Film Studio needs. Reinstall CreativeField.");
  const asked = {capabilityId: FILM_STUDIO, workerId: target.id, title: "Film Studio"};
  const items = (): InstallItem[] => [{kind: "node", name: "Film Studio", bytes: 0, done: 0, state: "queued", film: true}];
  const start = async (origin: string, turn: Turn) => {
    const job = await probes.begin({...asked, origin: clean(origin), items: items(), turn});
    /* The editor that answered before, if any, goes away with the restart. */
    forgetH3Worker(); clearH3ProxyAuthCache(pool);
    return job;
  };
  return installOrWait({...asked, items: items()}, turn => start(target.origin, turn), async turn => {
    /* The ComfyUI is looked up again: it may have been removed or closed while this one waited. */
    const row = (await localWorkers(pool, workspaceId)).find(found => found.id === target.id && onThisComputer(found.origin));
    if (!row) throw new Error(REMOVED_WORKER);
    if (!await probes.answers(clean(row.origin))) throw new Error(OFFLINE);
    return start(row.origin, turn);
  });
}

export async function filmStudioInstallRoutes(app: FastifyInstance, pool: Pool, config: ServerConfig) {
  const base = "/api/v1/workspaces/:workspaceId/film-studio", params = z.object({workspaceId: z.uuid()});
  const here = (ip: string) => !!config.localSingleUser && LOOPBACK_IPS.has(ip);
  app.get(base, async request => {
    const {workspaceId} = params.parse(request.params);
    await member(pool, request, workspaceId);
    return filmStudioStatus(pool, workspaceId, here(request.ip));
  });
  app.post(`${base}/install`, async request => {
    const {workspaceId} = params.parse(request.params);
    await member(pool, request, workspaceId, "admin");
    if (!here(request.ip)) throw new HttpError(403, "Installing runs only in the app on your own computer.");
    pressedAgain(FILM_STUDIO);
    await startFilmStudioInstall(pool, workspaceId);
    return filmStudioStatus(pool, workspaceId, true);
  });
}
