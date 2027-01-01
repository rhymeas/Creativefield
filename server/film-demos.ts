/* Example film projects for the Film Studio (engine/film-demos.json). One is downloaded by the one install job
   (model-install.ts), opened in the Film Studio editor as cf-<projectId> and registered as a normal project.

     offered --Install--> installing (download, then import) --> ready (project id)
     installing --failed | stopped--> offered + `reason`; the zip is kept, so Try again only imports
     offered, editor without the open hook --> offered + `update` --Update Film Studio--> offered
     ready --project deleted, or the editor no longer has the folder--> offered

   A failed import never leaves half a project: the project id is kept (film_demo_imports) before the editor gets the
   zip, what it made is removed again, and what could not be removed goes at the next try or app start. */
import {copyFile, mkdir, rm} from "node:fs/promises";
import path from "node:path";
import type {FastifyInstance} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {HttpError, member} from "./auth";
import type {ServerConfig} from "./config";
import {newId} from "./crypto";
import {transaction} from "./db";
import {deadEnd, editor, EDITOR_OLD, openState, removeFolder, sendZip, TIMING, TOO_SLOW, whenEnded, type Timing} from "./film-demo-editor";
import {demoSchema, FILM_DEMO, isLocalTestZip, loadFilmDemos, zipName, type FilmDemo} from "./film-demo-entries";
import {sweepDownloads} from "./film-demo-sweep";
import {FILM_STUDIO} from "./film-studio-install";
import {findH3Worker} from "./h3-editor";
import {OFFLINE, REMOVED_WORKER, waitingInstalls, type Turn} from "./install-queue";
import {beginInstall, comfyFolders, installJob, installOrWait, onThisComputer, ownStart, settleInstalls, type InstallItem} from "./model-install";
import {downloadsDir, localFolder} from "./paths";
import {forgetPending, pressedAgain} from "./pending-install";
import {insertProject} from "./resources";
import {systemStats} from "../scripts/comfy-system-stats.mjs";

export {FILM_DEMO, demoSchema, loadFilmDemos, type FilmDemo};

const NOT_SAVED = "The example project could not be saved. Press Try again.";
export const LOCAL_ONLY = "This example is a local test pack and cannot be opened here.";

const LIVE = {
  demos: () => loadFilmDemos(), find: findH3Worker, begin: beginInstall, job: installJob, timing: TIMING,
  answers: (origin: string) => systemStats(origin, url => fetch(url, {signal: AbortSignal.timeout(3000)})).then(response => response.ok, () => false),
};
export type FilmDemoParts = Omit<typeof LIVE, "timing"> & {timing?: Timing};
type Row = {id: string; origin: string};
const clean = (origin: string) => origin.replace(/\/+$/, "");

async function localWorkers(pool: Pool, workspaceId: string) {
  return (await pool.query("SELECT id,origin FROM workers WHERE workspace_id=$1 AND enabled=true AND kind='local' ORDER BY name,id", [workspaceId])).rows as Row[];
}

/** The folders the editor has; undefined when it cannot be asked. */
async function editorFolders(origin: string | undefined) {
  if (!origin) return undefined;
  const projects = await editor(clean(origin), "/h3take/api/projects").then(body => body.projects, () => undefined);
  return Array.isArray(projects) ? new Set(projects as string[]) : undefined;
}

export async function filmDemoList(pool: Pool, workspaceId: string, canInstall: boolean, parts: FilmDemoParts = LIVE) {
  const demos = parts.demos();
  if (!demos.length) return [];
  const links = new Map((await pool.query("SELECT demo_id,project_id FROM film_demos WHERE workspace_id=$1", [workspaceId])).rows
    .map(row => [String(row.demo_id), String(row.project_id)]));
  const origin = await parts.find(pool, workspaceId);
  const folders = links.size ? await editorFolders(origin) : undefined;
  const rows = await localWorkers(pool, workspaceId), job = parts.job(), ours = (workerId: string) => rows.some(row => row.id === workerId);
  const entry = (capabilityId: string) => [job, ...(job?.earlier ?? [])].find(found => found?.capabilityId === capabilityId && ours(found.workerId));
  const inLine = (capabilityId: string) => waitingInstalls().some(found => found.capabilityId === capabilityId && ours(found.workerId));
  /* A Film Studio without the hook is offered its own Install, which also updates one the app did not place. */
  const studio = entry(FILM_STUDIO);
  const updating = canInstall && (studio?.state === "installing" || studio?.state === "restarting" || inLine(FILM_STUDIO));
  const old = canInstall && !updating && !!origin && await openState(clean(origin)) === "old";
  return demos.map(({id, title, seconds, shots, film, poster, bytes, unpackedBytes, license}) => {
    const info = {id, title, seconds, shots, film, poster, bytes, unpackedBytes, license, canInstall};
    const capabilityId = FILM_DEMO + id;
    const mine = entry(capabilityId);
    const settle = () => settleInstalls(found => found.capabilityId === capabilityId && ours(found.workerId));
    if (mine?.state === "installing") return {...info, state: "installing" as const};
    if (inLine(capabilityId)) return {...info, state: "installing" as const, waiting: true};
    const projectId = links.get(id);
    if (projectId && (folders?.has(`cf-${projectId}`) ?? true)) {
      if (mine) settle();
      return {...info, state: "ready" as const, projectId};
    }
    if (updating) return {...info, state: "installing" as const, update: true};
    if (old) return {...info, state: "offered" as const, update: true, reason: studio?.state === "failed" ? studio.error : EDITOR_OLD};
    /* The update it asked for is there: that failure has nothing left to say. */
    if (mine?.error === EDITOR_OLD) { settle(); return {...info, state: "offered" as const}; }
    const reason = mine?.state === "stopped" ? "The install was stopped." : mine?.state === "failed" ? mine.error : undefined;
    return {...info, state: "offered" as const, ...(reason ? {reason} : {})};
  });
}

type Import = {pool: Pool; workspaceId: string; userId: string; demo: FilmDemo; origin: string; zip: string; signal: AbortSignal; timing: Timing};

/** The project id this demo opens under, kept before the editor gets the zip, so every later try means the same
    folder. A folder of another ComfyUI or an older zip goes first. */
async function reserveProject({pool, workspaceId, demo, origin, timing}: Import) {
  const kept = (await pool.query("SELECT project_id,origin,sha256 FROM film_demo_imports WHERE workspace_id=$1 AND demo_id=$2", [workspaceId, demo.id])).rows[0];
  const id = kept ? String(kept.project_id) : newId();
  if (kept && (kept.origin !== origin || kept.sha256 !== demo.sha256))
    await removeFolder(String(kept.origin), `cf-${id}`, timing).catch(error => {
      if (kept.origin === origin) throw error;
      console.warn(`== example project: cf-${id} on ${kept.origin} was not removed: ${(error as Error).message}`);
    });
  await pool.query("INSERT INTO film_demo_imports(workspace_id,demo_id,project_id,origin,sha256) VALUES($1,$2,$3,$4,$5) ON CONFLICT (workspace_id,demo_id) DO UPDATE SET origin=EXCLUDED.origin,sha256=EXCLUDED.sha256",
    [workspaceId, demo.id, id, origin, demo.sha256]);
  return id;
}

/** Opens the downloaded zip in the editor and registers the project. */
export async function importDemo(input: Import) {
  const {pool, workspaceId, userId, demo, origin, zip, signal, timing} = input;
  if (!demo.local && isLocalTestZip(zip)) { await rm(zip, {force: true}); throw deadEnd(LOCAL_ONLY); }
  const id = await reserveProject(input), folder = `cf-${id}`;
  const limit = AbortSignal.timeout(timing.importMs), both = AbortSignal.any([signal, limit]);
  let made = folder;
  try {
    /* "ready": an earlier try unpacked it all and did not get to register it. */
    const state = await whenEnded(origin, folder, both, timing);
    if (state === "partial") await removeFolder(origin, folder, timing);
    if (state !== "ready") {
      const reply = await sendZip(origin, folder, zip, both);
      if (typeof reply.folder === "string" && reply.folder) made = reply.folder;
      if (reply.folder !== folder) throw deadEnd(EDITOR_OLD);
    }
    await editor(origin, `/h3take/api/project/${folder}/rename`, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify({name: demo.title})}, both);
    await transaction(pool, async client => {
      await insertProject(client, {id, workspaceId, name: demo.title, description: "", userId});
      /* A link whose folder the editor lost makes way for the new one. */
      await client.query("DELETE FROM film_demos WHERE workspace_id=$1 AND demo_id=$2", [workspaceId, demo.id]);
      await client.query("INSERT INTO film_demos(workspace_id,demo_id,project_id) VALUES($1,$2,$3)", [workspaceId, demo.id, id]);
      await client.query("DELETE FROM film_demo_imports WHERE workspace_id=$1 AND demo_id=$2", [workspaceId, demo.id]);
    }).catch(error => { console.warn(`== example project ${demo.id} was not saved: ${(error as Error).message}`); throw new Error(NOT_SAVED); });
  } catch (error) {
    const why = limit.aborted && !signal.aborted ? new Error(TOO_SLOW) : error as Error;
    await removeFolder(origin, made, timing).catch(left => { why.message = `${why.message} ${(left as Error).message}`; console.warn(`== example project ${demo.id}: ${made}: ${(left as Error).message}`); });
    throw why;
  }
  await rm(zip, {force: true}).catch(() => undefined);
}

/** ComfyUI's output folder, where the editor unpacks: from its command line, else the one inside ComfyUI. */
export async function outputFolder(origin: string) {
  const stats = await systemStats(origin, url => fetch(url, {signal: AbortSignal.timeout(3000)})).then(response => response.json()).catch(() => undefined) as {system?: {argv?: string[]}} | undefined;
  const argv = stats?.system?.argv ?? [], value = (name: string) => { const at = argv.indexOf(name), found = at >= 0 ? argv[at + 1] : undefined; return localFolder(found) ? found : undefined; };
  const base = value("--base-directory") ?? (await comfyFolders(origin).catch(() => undefined))?.base;
  return value("--output-directory") ?? (base ? path.join(base, "output") : undefined);
}

type Start = {pool: Pool; workspaceId: string; demoId: string; /** Who pressed; a resume has nobody. */ userId?: string; /** A resume: the ComfyUI it was for. */ workerId?: string};

/** Queues the download and import; "ready" when there is nothing to do. */
export async function startFilmDemo({pool, workspaceId, demoId, userId, workerId}: Start, parts: FilmDemoParts = LIVE) {
  const demo = parts.demos().find(found => found.id === demoId);
  if (!demo) throw new HttpError(404, "That example project is not offered.");
  const listed = (await filmDemoList(pool, workspaceId, true, parts)).find(found => found.id === demoId);
  if (listed?.state === "ready") return "ready" as const;
  const rows = await localWorkers(pool, workspaceId);
  const origin = workerId ? undefined : await parts.find(pool, workspaceId, true);
  const target = rows.find(row => onThisComputer(row.origin) && (workerId ? row.id === workerId : clean(row.origin) === origin));
  if (!target) throw new HttpError(409, "The Film Studio is not ready on this computer. Open Film Studio first, then try again.");
  /* Without the hook the zip is not sent, and nothing continues by itself into the same end. */
  if (await openState(clean(target.origin)) === "old") { forgetPending(FILM_DEMO + demo.id, target.id); throw new HttpError(409, EDITOR_OLD); }
  const by = userId ?? String((await pool.query("SELECT user_id FROM memberships WHERE workspace_id=$1 AND role='admin' ORDER BY user_id LIMIT 1", [workspaceId])).rows[0]?.user_id);
  const asked = {capabilityId: FILM_DEMO + demo.id, workerId: target.id, title: demo.title};
  const items = (): InstallItem[] => [{kind: "demo", name: demo.file, bytes: demo.bytes, done: 0, state: "queued", url: demo.url, sha256: demo.sha256}];
  const start = async (at: string, turn: Turn) => {
    const output = await outputFolder(clean(at));
    const zip = path.join(downloadsDir(), zipName(demo));
    /* The developer's local zip is copied to where a download would be; the job then finds it there. */
    if (demo.local) { await mkdir(downloadsDir(), {recursive: true}); await copyFile(demo.local, zip); }
    return parts.begin({...asked, origin: clean(at), items: items(), turn, targets: {[demo.file]: zip},
      ...(output ? {room: [{bytes: 2 * demo.bytes, dest: path.join(output, `.creativefield-room-${demo.id}`)}]} : {}),
      finish: async signal => {
        try {
          await importDemo({pool, workspaceId, userId: by, demo, origin: clean(at), zip, signal, timing: parts.timing ?? TIMING});
          /* Registered: a Stop that came too late changes nothing, and an earlier failure is done with. */
          settleInstalls(found => found.capabilityId === asked.capabilityId);
          return true;
        } finally { await sweepDownloads(pool, parts.demos()).catch(error => console.warn(`== example films: downloads not swept: ${(error as Error).message}`)); }
      }});
  };
  await installOrWait({...asked, items: items()}, turn => start(target.origin, turn), async turn => {
    /* The ComfyUI is looked up again: it may have been removed or closed while this one waited. */
    const row = (await localWorkers(pool, workspaceId)).find(found => found.id === target.id && onThisComputer(found.origin));
    if (!row) throw new Error(REMOVED_WORKER);
    if (!await parts.answers(clean(row.origin))) throw new Error(OFFLINE);
    return start(row.origin, turn);
  });
  return "started" as const;
}

const LOOPBACK_IPS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export async function filmDemoRoutes(app: FastifyInstance, pool: Pool, config: ServerConfig, parts: FilmDemoParts = LIVE) {
  const base = "/api/v1/workspaces/:workspaceId/film-studio/demos", params = z.object({workspaceId: z.uuid()});
  const here = (ip: string) => !!config.localSingleUser && LOOPBACK_IPS.has(ip);
  /* Try again in the Jobs menu asks the install route, which has checked who is asking. */
  ownStart(FILM_DEMO, async ({workspaceId, capabilityId, userId}) => {
    pressedAgain(capabilityId);
    await startFilmDemo({pool, workspaceId, demoId: capabilityId.slice(FILM_DEMO.length), userId}, parts);
  });
  app.get(base, async request => {
    const {workspaceId} = params.parse(request.params);
    await member(pool, request, workspaceId);
    return filmDemoList(pool, workspaceId, here(request.ip), parts);
  });
  app.post(`${base}/:id`, async request => {
    const {workspaceId, id} = params.extend({id: z.string().min(1).max(64)}).parse(request.params);
    const user = await member(pool, request, workspaceId, "admin");
    if (!here(request.ip)) throw new HttpError(403, "Installing runs only in the app on your own computer.");
    pressedAgain(FILM_DEMO + id);
    await startFilmDemo({pool, workspaceId, demoId: id, userId: user.id}, parts);
    return filmDemoList(pool, workspaceId, true, parts);
  });
}
