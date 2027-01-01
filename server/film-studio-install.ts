/* Is the Film Studio there, and Install when it is not (server/engine/film-studio-pack.ts does the placing, the one
   install job of model-install.ts runs it and restarts ComfyUI).

     no-comfy    no ComfyUI on this computer is connected
     offline     one is connected, none answers
     missing     one answers, without CreativeField's editor (none, or a plain H3 Editor that cannot run in the app)
     installing  the install job runs (or ComfyUI restarts after it), or app start is placing new files
     update      the editor answers, but on this computer its stamp is missing or older than this app version
     restart     the new files are in place, but the ComfyUI that answers was started before them
     ready       the editor answers and is current (or cannot be updated from here)
   missing --Install--> installing (at once, or waiting its turn) --> ready | missing + `reason` (failed, stopped or a restart the person must do)
   update --Update Film Studio--> installing --> ready | update + `reason`; nothing is replaced without that press
   installing --ComfyUI could not restart--> restart --ComfyUI restarted (by hand, or Try again)--> ready
   Every state is read again on each request; a remembered "not there" never hides a finished install.
   On a card that cannot run the film model (`cardNote`) Install stays the person's choice, and the screen says so. */
import type {FastifyInstance} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {HttpError, member} from "./auth";
import type {ServerConfig} from "./config";
import {lookUp, type Look} from "../scripts/engine-owner.mjs";
import {filmStudioCurrent, filmStudioFolder, filmStudioParts, filmStudioPlacedAt, filmStudioPlacing} from "./engine/film-studio-pack";
import {pickTier, scanHardwareCached} from "./engine/hardware";
import {loadModelCatalog} from "./engine/manifest";
import {filmFits} from "./engine/starter-packs";
import {findH3Worker, forgetH3Worker} from "./h3-editor";
import {clearH3ProxyAuthCache} from "./h3-proxy";
import {OFFLINE, REMOVED_WORKER, waitingInstalls, type Turn} from "./install-queue";
import {beginInstall, comfyFolders, installJob, installOrWait, onThisComputer, settleInstalls, type InstallItem, type InstallJob} from "./model-install";
import {pressedAgain} from "./pending-install";
import {systemStats} from "../scripts/comfy-system-stats.mjs";

export const FILM_STUDIO = "film-studio";
export type FilmStudioStatus = {state: "no-comfy" | "offline" | "missing" | "installing" | "update" | "restart" | "ready";
  /** The ComfyUI the editor runs in, or would be installed into. */ worker?: {id: string; name: string; origin: string};
  /** Install works from here: the app on this computer, asked from this computer. */ canInstall: boolean;
  /** ComfyUI restarts after the install. */ restarting?: boolean;
  /** That restart waits for the person's running picture or video. */ held?: boolean;
  /** Another download runs first; this one starts by itself. */ waiting?: boolean;
  /** Why the last install did not finish. */ reason?: string;
  /** This computer's card cannot run the film model: the catalogue's sentence for its tier. */ cardNote?: string};

type Row = {id: string; name: string; origin: string; inventory?: {models?: string[]} | null};
const LOOPBACK_IPS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const clean = (origin: string) => origin.replace(/\/+$/, "");
/* The wording restartComfy uses (model-install.ts). */
const RESTART_BY_HAND = "Close ComfyUI's window and start it again to load the new nodes.";

/** Whether the ComfyUI at `origin` was started after the Film Studio files were placed; undefined when the system does
    not say when it started. Once true for these files it stays true, so the system is asked no more. */
const seenLoaded = new Set<string>();
export async function loadedSince(origin: string, customNodes: string, look: Look = lookUp) {
  const placed = filmStudioPlacedAt(customNodes), key = `${origin}|${placed}`;
  if (placed === undefined || seenLoaded.has(key)) return true;
  const {listener, processes} = await look(new URL(origin).port || "80");
  const started = listener === undefined ? undefined : processes.get(listener)?.started;
  if (!started) return undefined;
  /* Start times come in whole seconds on some systems. */
  if (started + 1000 < placed) return false;
  seenLoaded.add(key);
  return true;
}

/** The custom_nodes folder the Film Studio of the ComfyUI at `origin` is in, or would go into. */
const filmFolder = (origin: string) => comfyFolders(origin).then(folders => filmStudioFolder(folders.all("custom_nodes")));

export const LIVE_PROBES = {
  find: findH3Worker, job: installJob as () => InstallJob | undefined, begin: beginInstall,
  answers: (origin: string) => systemStats(origin, url => fetch(url, {signal: AbortSignal.timeout(3000)})).then(response => response.ok, () => false),
  /* A plain H3 Editor calls ComfyUI at the wrong address inside the app, so only one with our additions counts. */
  adapted: (origin: string) => fetch(`${origin}/h3take/editor`, {signal: AbortSignal.timeout(10_000)}).then(async response => response.ok && (await response.text()).includes("CreativeField embed"), () => false),
  /* The marker says the additions are there, not which ones: the stamp beside the files does. Unreadable folders offer nothing. */
  card: (): Promise<string | undefined> => cardNote().catch(() => undefined),
  current: (origin: string) => filmFolder(origin).then(folder => !folder || filmStudioCurrent(folder)).catch(() => true),
  /* App start may be placing new files without an install job (engine/routes.ts). */
  placing: async (origin?: string) => filmStudioPlacing() && (!origin || filmFolder(origin).then(folder => !folder || filmStudioPlacing(folder)).catch(() => true)),
  loaded: (origin: string): Promise<boolean | undefined> => filmFolder(origin).then(folder => !folder || loadedSince(origin, folder)).catch(() => undefined),
};
export type FilmStudioProbes = typeof LIVE_PROBES;

/** The catalogue's sentence for this computer's card when it cannot run the film model; undefined when it can. */
async function cardNote() {
  const catalog = loadModelCatalog(), tier = pickTier(await scanHardwareCached(), catalog);
  return filmFits(tier, catalog) ? undefined : catalog.tiers.find(found => found.id === tier)?.hint;
}

async function localWorkers(pool: Pool, workspaceId: string) {
  return (await pool.query("SELECT id,name,origin,inventory FROM workers WHERE workspace_id=$1 AND enabled=true AND kind='local' ORDER BY name,id", [workspaceId])).rows as Row[];
}

/** The ComfyUI an install goes to: one that answers, first the one that already has the video models. */
async function installTarget(rows: Row[], answers: FilmStudioProbes["answers"]) {
  const hasModels = (row: Row) => (row.inventory?.models ?? []).some(name => /minimax_h3/i.test(name)) ? 0 : 1;
  for (const row of rows.filter(row => onThisComputer(row.origin)).sort((a, b) => hasModels(a) - hasModels(b))) if (await answers(clean(row.origin))) return row;
  return undefined;
}

export async function filmStudioStatus(pool: Pool, workspaceId: string, canInstall: boolean, probes: FilmStudioProbes = LIVE_PROBES): Promise<FilmStudioStatus> {
  const rows = await localWorkers(pool, workspaceId), job = probes.job();
  const mine = [job, ...(job?.earlier ?? [])].find(found => found?.capabilityId === FILM_STUDIO && rows.some(row => row.id === found.workerId));
  const view = (row: Row | undefined) => row && {id: row.id, name: row.name, origin: clean(row.origin)};
  /* Only this computer's card is known. */
  const card = async (row: Row | undefined) => { const note = row && onThisComputer(row.origin) ? await probes.card?.() : undefined; return note ? {cardNote: note} : {}; };
  if (mine && (mine.state === "installing" || mine.state === "restarting"))
    return {state: "installing", worker: view(rows.find(row => row.id === mine.workerId)), canInstall, ...(mine.state === "restarting" ? {restarting: true} : {}), ...(mine.held ? {held: true} : {})};
  const queued = waitingInstalls().find(found => found.capabilityId === FILM_STUDIO && rows.some(row => row.id === found.workerId));
  if (queued) return {state: "installing", waiting: true, worker: view(rows.find(row => row.id === queued.workerId)), canInstall};
  const origin = await probes.find(pool, workspaceId, true);
  if (rows.length && await probes.placing(origin)) return {state: "installing", worker: view(rows.find(row => clean(row.origin) === origin) ?? rows[0]), canInstall};
  const reason = mine && mine.state !== "done" ? mine.state === "stopped" ? "The install was stopped." : mine.error : undefined;
  if (origin && await probes.adapted(origin)) {
    const found = rows.find(row => clean(row.origin) === origin);
    /* Only where a press can do it: a phone or another computer goes on with the editor that answers. */
    if (canInstall && found && onThisComputer(found.origin)) {
      if (!await probes.current(origin)) return {state: "update", worker: view(found), canInstall, ...(reason ? {reason} : {}), ...await card(found)};
      /* New files, old ComfyUI: not ready until it has really restarted. */
      const loaded = await probes.loaded(origin);
      if (loaded === false || loaded === undefined && mine?.state === "restart")
        return {state: "restart", worker: view(found), canInstall, reason: mine?.state === "restart" && mine.error || RESTART_BY_HAND, ...await card(found)};
    }
    /* The editor answers: an install that failed, was stopped or waited for a restart has nothing left to say. */
    settleInstalls(entry => entry.capabilityId === FILM_STUDIO && entry.workerId === found?.id);
    return {state: "ready", worker: view(found), canInstall, ...await card(found)};
  }
  if (!rows.length) return {state: "no-comfy", canInstall};
  const target = await installTarget(rows, probes.answers);
  if (target) return {state: "missing", worker: view(target), canInstall, ...(reason ? {reason} : {}), ...await card(target)};
  /* A ComfyUI on another computer answers without the editor: Install cannot reach its files. */
  for (const row of rows) if (!onThisComputer(row.origin) && await probes.answers(clean(row.origin))) return {state: "missing", worker: view(row), canInstall: false};
  return {state: "offline", worker: view(rows[0]), canInstall, ...(reason ? {reason} : {})};
}

export const filmStudioAsked = (workerId: string) => ({capabilityId: FILM_STUDIO, workerId, title: "Film Studio"});
export const filmStudioItems = (): InstallItem[] => [{kind: "node", name: "Film Studio", bytes: 0, done: 0, state: "queued", film: true}];

/** The install job for one ComfyUI: Install here, and the setup's Film Studio step (engine/setup-film-studio.ts). */
export async function beginFilmStudio(pool: Pool, workerId: string, origin: string, turn: Turn, begin: typeof beginInstall = beginInstall, beforeRestart?: Parameters<typeof beginInstall>[0]["beforeRestart"]) {
  const job = await begin({...filmStudioAsked(workerId), origin: clean(origin), items: filmStudioItems(), turn, beforeRestart});
  /* The editor that answered before, if any, goes away with the restart. */
  forgetH3Worker(); clearH3ProxyAuthCache(pool);
  return job;
}

export async function startFilmStudioInstall(pool: Pool, workspaceId: string, probes: FilmStudioProbes = LIVE_PROBES) {
  const rows = await localWorkers(pool, workspaceId), origin = await probes.find(pool, workspaceId, true);
  /* An update goes to the ComfyUI whose editor answers, not to another one that happens to have the video models. */
  const has = origin && await probes.adapted(origin) ? rows.find(row => clean(row.origin) === origin && onThisComputer(row.origin)) : undefined;
  const target = has ?? await installTarget(rows, probes.answers);
  if (!target) throw new HttpError(409, rows.length ? "ComfyUI is not running. Start it, then press Install again." : "Set up CreativeField first, then press Install again.");
  if (!filmStudioParts()) throw new HttpError(409, "This app version does not say what the Film Studio needs. Reinstall CreativeField.");
  const asked = filmStudioAsked(target.id);
  const start = (origin: string, turn: Turn) => beginFilmStudio(pool, target.id, origin, turn, probes.begin);
  return installOrWait({...asked, items: filmStudioItems()}, turn => start(target.origin, turn), async turn => {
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
