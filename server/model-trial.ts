/* "Try any model": pick an official ComfyUI template, and the app downloads its model files into the
   worker's own folders, imports it as a pack (stored like any import), puts that pack first in the tasks it qualifies
   for, makes one test picture and shows it. Remove deletes the pack and every file the trial downloaded that no other
   pack needs. States and transitions: server/model-trial-state.ts. Template sources: server/model-trial-sources.ts.

   Unblockers (AGENTS.md "Nothing stays stuck"): a download that gets no bytes for 2 minutes fails with a plain reason
   (Try again resumes its .part file); the test picture is an ordinary run, covered by server/run-watch.ts; a restart
   ends a download, set-up or removal as "failed" and keeps watching a test run.
   Only the local single-user app, from this computer, for a ComfyUI on this computer (same guard as install). */
import {lentFolders, ownFolders} from "./install-place";
import {createReadStream, existsSync} from "node:fs";
import {stat, unlink} from "node:fs/promises";
import path from "node:path";
import type {FastifyInstance, FastifyRequest} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {capabilityReadiness} from "../src/capabilities/readiness";
import type {CapabilityBundle, WorkerInventory} from "../src/capabilities/types";
import {HttpError, member} from "./auth";
import type {ServerConfig} from "./config";
import {hashToken, newId} from "./crypto";
import {transaction} from "./db";
import {listedModels} from "./listed-models";
import {noFolder} from "./network-folders";
import {comfyFolders, download, type InstallItem} from "./model-install";
import {roomProblem} from "./download-room";
import {existingFile, folderList, objectInfo, previewTemplate, remoteSize, templateEntry, templateFile, trialCandidates, trialManifest, type Folders} from "./model-trial-sources";
import {publicTrial, TrialStore, TrialTransitionError, trialStore, useTrialStore, type TrialFile, type TrialRecord} from "./model-trial-state";
import {cancelRun, canonical, enqueuePreparedRun, prepareInvocation} from "./run-submission";
import type {DiskStore} from "./storage";
import {catalogueModelUses, removableFiles, templateModels, type ModelUse} from "./template-models";
import {loadWorkspaceCatalogue, storeImportedWorkflow} from "./workflow-imports";
import {probeWorker} from "./workers";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const LOOPBACK_IPS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const STALL_MS = 2 * 60_000;
const CREATE_PROMPT = "A small café on a quiet street at golden hour, realistic photo";
const EDIT_PROMPT = "Place it on a wooden café table at golden hour, realistic photo";
/** A CreativeField product picture (fixtures/real/SOURCES.md) for templates that edit a picture. */
const TEST_PICTURE = path.resolve("fixtures", "real", "product-mug-white.jpg");
const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 56) || "model";

type WorkerRow = {id: string; workspace_id: string; origin: string; api_prefix: string; kind: string; inventory?: WorkerInventory};

/** The one running job: its abort, why it was aborted, and the test-run watcher. */
const jobs = new Map<string, {abort: AbortController; reason?: "stop" | "stall"}>();
const watchers = new Map<string, ReturnType<typeof setInterval>>();
const jobKey = (record: {workspaceId: string; name: string}) => `${record.workspaceId}/${record.name}`;

/** Files every other pack needs: the static catalogue, every workspace's imported packs and every other trial's template. */
export async function otherModelUses(pool: Pool, catalogue: CapabilityBundle[], record: TrialRecord, store: TrialStore = trialStore()): Promise<ModelUse[]> {
  const rows = (await pool.query("SELECT r.manifest FROM user_workflow_revisions r JOIN user_workflows w ON w.id=r.workflow_id WHERE NOT (w.workspace_id=$1 AND w.slug=$2)", [record.workspaceId, record.packId ?? ""])).rows as Array<{manifest: CapabilityBundle["manifest"]}>;
  const manifests = [...catalogue.map(bundle => bundle.manifest), ...rows.map(row => row.manifest)];
  const trials = store.list().filter(other => other !== record).flatMap(other => other.files.map(file => ({name: file.name, location: file.directory})));
  return [...catalogueModelUses(manifests, record.packId), ...trials];
}

export async function modelTrialRoutes(app: FastifyInstance, pool: Pool, config: ServerConfig, catalogue: CapabilityBundle[], assets: DiskStore) {
  const base = "/api/v1/workspaces/:workspaceId";
  const params = z.object({workspaceId: z.uuid()});
  const named = z.object({workspaceId: z.uuid(), name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,120}$/)});
  useTrialStore(new TrialStore(path.join(config.storageRoot, "model-trials.json")));
  const store = trialStore();

  async function guard(request: FastifyRequest, workspaceId: string, minimum: "viewer" | "admin") {
    const user = await member(pool, request, workspaceId, minimum);
    if (!config.localSingleUser || !LOOPBACK_IPS.has(request.ip)) throw new HttpError(403, "Trying models runs only in the app on your own computer.");
    return user;
  }
  async function localWorker(workspaceId: string, workerId: string): Promise<{worker: WorkerRow; folders: Folders & {first: (key: string) => string | undefined}}> {
    const worker = (await pool.query("SELECT id,workspace_id,origin,api_prefix,kind,inventory FROM workers WHERE workspace_id=$1 AND id=$2", [workspaceId, workerId])).rows[0] as WorkerRow | undefined;
    if (!worker || worker.kind === "cloud" || !LOOPBACK_HOSTS.has(new URL(worker.origin).hostname)) throw new HttpError(400, "Trying a model works for ComfyUI on this computer.");
    const folders = await comfyFolders(worker.origin).catch(error => { throw new HttpError(409, (error as Error).message); });
    return {worker, folders};
  }
  const fail = (record: TrialRecord, error: string) => { if (store.get(record.workspaceId, record.name) === record && record.state !== "failed") store.step(record, "fail", {error, file: undefined}); };

  /* ---- the job: download -> set up -> test ---- */
  async function downloadFiles(record: TrialRecord, origin: string, folders: Folders & {first: (key: string) => string | undefined}, signal: AbortSignal) {
    const lent = lentFolders(), listed = listedModels(origin);
    for (const file of record.files) {
      /* Still ours only where our download finished; a .part beside it says the file there was put by someone else. */
      const begun = file.ours && file.path && !lent(path.dirname(file.path)) ? file.path : undefined;
      const kept = begun && file.written && existsSync(begun) && !existsSync(`${begun}.part`) ? begun : undefined;
      const found = kept ?? existingFile(folders, file);
      if (found) {
        if (!kept) { file.ours = file.written = false; if (begun) await unlink(`${begun}.part`).catch(() => undefined); }
        file.path = found; file.bytes = (await stat(found)).size; file.done = file.bytes; continue;
      }
      /* On a network drive: ComfyUI has it, so nothing is fetched; it has no path or size here and is never removed. */
      if (await listed.has(file.directory, file.name)) {
        if (begun) await unlink(`${begun}.part`).catch(() => undefined);
        file.ours = file.written = false; file.path = undefined; file.bytes = file.done = 0; continue;
      }
      const folder = folderList(ownFolders(folders), file.directory)[0];
      if (!folder) throw new Error(noFolder(folders, file.directory, file.name));
      file.path = path.join(folder, file.name);
      file.ours = true;
      file.written = false;
      if (!file.bytes) file.bytes = await remoteSize(file.url, signal);
    }
    record.bytes = record.files.reduce((sum, file) => sum + file.bytes, 0);
    /* Room on each drive for what is still to come, plus 5 GB: the same check and sentence as every install. */
    const problem = await roomProblem(new Map(record.files.filter(file => file.ours).map(file => [file, file.path!])));
    if (problem) throw new Error(problem);
    store.put(record);
    for (const file of record.files.filter(entry => entry.ours)) {
      record.file = file.name;
      const item: InstallItem = {kind: "model", name: file.name, bytes: file.bytes, done: 0, state: "working", url: file.url};
      const progress = setInterval(() => { file.done = item.done; record.done = record.files.reduce((sum, entry) => sum + entry.done, 0); }, 500);
      const there = existsSync(file.path!);
      try { await download(item, file.path!, signal); file.written ||= !there; }
      finally { clearInterval(progress); file.done = item.done; record.done = record.files.reduce((sum, entry) => sum + entry.done, 0); }
      store.put(record);
    }
  }

  async function setUp(record: TrialRecord, worker: WorkerRow, userId: string) {
    const ui = await templateFile(worker.origin, record.name);
    if (!ui) throw new Error("The template could not be read again from ComfyUI.");
    const info = await objectInfo(worker.origin, true);
    const preview = previewTemplate(record.name, record.title, ui, info);
    if (!preview) throw new Error("This template cannot be set up as a picture tool on this ComfyUI.");
    const packId = `trial-${slugOf(record.name)}`;
    const {manifest, mapping} = trialManifest(preview, {packId, title: record.title, name: record.name, url: `${worker.origin}/templates/${record.name}.json`});
    const raw = JSON.stringify(ui);
    await transaction(pool, async client => {
      /* A pack left by an earlier attempt of this same trial is replaced; the slug is the trial's own. */
      await client.query("DELETE FROM user_workflows WHERE workspace_id=$1 AND slug=$2", [record.workspaceId, packId]);
      await storeImportedWorkflow(client, {workspaceId: record.workspaceId, userId, slug: packId, label: record.title, manifest, graph: preview.graph, mapping, sourceName: `comfy-template:${record.name}`, raw, published: true});
    });
    record.packId = packId;
    /* The worker's file list is read again now, so the new files count as installed for the test run. */
    const scoped = await loadWorkspaceCatalogue(pool, catalogue, record.workspaceId);
    const inventory = await probeWorker(pool, scoped, worker);
    const readiness = capabilityReadiness(manifest, "local", inventory);
    if (readiness.state !== "ready") throw new Error(`The model is set up but not ready yet: ${readiness.reasons.join(" ")}`);
    return {manifest, scoped};
  }

  async function startTest(record: TrialRecord, userId: string, manifest: CapabilityBundle["manifest"], scoped: CapabilityBundle[]) {
    const run = await transaction(pool, async client => {
      let project = (await client.query("SELECT id FROM projects WHERE workspace_id=$1 ORDER BY updated_at DESC LIMIT 1", [record.workspaceId])).rows[0]?.id as string | undefined;
      if (!project) {
        project = newId();
        await client.query("INSERT INTO projects(id,workspace_id,name,created_by) VALUES($1,$2,$3,$4)", [project, record.workspaceId, "Model trials", userId]);
      }
      const inputs: Record<string, string> = {};
      const imagePorts = manifest.inputs.filter(port => port.type === "image");
      if (imagePorts.length) {
        const assetId = newId();
        const saved = await assets.put(record.workspaceId, createReadStream(TEST_PICTURE), assetId);
        await client.query("INSERT INTO assets(id,workspace_id,project_id,name,media_type,content_type,storage_key,sha256,bytes,created_by,metadata) VALUES($1,$2,$3,$4,'image','image/jpeg',$5,$6,$7,$8,$9)",
          [assetId, record.workspaceId, project, "Model trial test picture.jpg", saved.key, saved.sha256, saved.bytes, userId, JSON.stringify({modelTrial: record.name})]);
        for (const port of imagePorts) inputs[port.id] = assetId;
      }
      const key = `model-trial-${newId()}`;
      const body = {projectId: project, workerId: record.workerId, idempotencyKey: key, capabilityId: manifest.id, version: manifest.version, routeId: "local",
        inputs, controls: {prompt: imagePorts.length ? EDIT_PROMPT : CREATE_PROMPT}, audioPolicy: "mute" as const};
      const prepared = await prepareInvocation(client, scoped, record.workspaceId, body, assets);
      return await enqueuePreparedRun(client, record.workspaceId, userId, prepared, key, hashToken(canonical(body))) as {id: string};
    });
    return run.id;
  }

  /** Follows the test run until it ends: succeeded -> trying with its first picture; failed or canceled -> failed. */
  function watchTest(record: TrialRecord) {
    const key = jobKey(record);
    clearInterval(watchers.get(key));
    const timer = setInterval(async () => {
      const current = store.get(record.workspaceId, record.name);
      if (current !== record || record.state !== "testing" || !record.testRunId) { clearInterval(timer); watchers.delete(key); return; }
      const run = (await pool.query("SELECT state,error,output_ids FROM runs WHERE workspace_id=$1 AND id=$2", [record.workspaceId, record.testRunId]).catch(() => ({rows: []}))).rows[0] as {state: string; error?: string; output_ids?: string[]} | undefined;
      if (!run) return;
      if (run.state === "succeeded") {
        clearInterval(timer); watchers.delete(key);
        store.step(record, "passed", {testAssetId: run.output_ids?.[0]});
      } else if (run.state === "failed" || run.state === "canceled") {
        clearInterval(timer); watchers.delete(key);
        store.step(record, "fail", {error: run.state === "canceled" ? "The test picture was stopped." : `The test picture failed: ${run.error ?? "no reason given"}`});
      }
    }, 3000);
    watchers.set(key, timer);
  }

  async function runTrial(record: TrialRecord, worker: WorkerRow, folders: Folders & {first: (key: string) => string | undefined}, userId: string) {
    const key = jobKey(record);
    const job = {abort: new AbortController(), reason: undefined as "stop" | "stall" | undefined};
    jobs.set(key, job);
    /* Stall rule: no new bytes for 2 minutes while downloading ends the download with a reason. */
    let last = -1, lastAt = Date.now();
    const stall = setInterval(() => {
      if (record.state !== "downloading") return;
      if (record.done !== last) { last = record.done; lastAt = Date.now(); return; }
      if (Date.now() - lastAt > STALL_MS) { job.reason = "stall"; job.abort.abort(); }
    }, 5000);
    try {
      try { await downloadFiles(record, worker.origin, folders, job.abort.signal); }
      catch (error) {
        if (job.reason === "stop") return void store.step(record, "stop", {error: "Stopped", file: undefined});
        if (job.reason === "stall") return fail(record, "The download got no data for 2 minutes, so it was stopped. Try again continues where it stopped.");
        return fail(record, (error as Error).message);
      }
      clearInterval(stall);
      store.step(record, "downloaded", {file: undefined, done: record.bytes});
      let setup: Awaited<ReturnType<typeof setUp>>;
      try { setup = await setUp(record, worker, userId); }
      catch (error) { return fail(record, error instanceof HttpError || error instanceof Error ? error.message : "Setting up failed."); }
      store.step(record, "ready", {packId: record.packId});
      try { record.testRunId = await startTest(record, userId, setup.manifest, setup.scoped); store.put(record); }
      catch (error) { return fail(record, `The test picture could not start: ${(error as Error).message}`); }
      watchTest(record);
    } catch (error) {
      fail(record, (error as Error).message);
    } finally { clearInterval(stall); jobs.delete(key); }
  }

  /** Deletes the pack and the files only this trial needed, then the trial is gone. */
  async function removeTrial(record: TrialRecord) {
    try {
      /* A canceled test run may still hold the files for a moment: wait (up to 2 minutes) until it has ended. */
      for (let tries = 0; record.testRunId && tries < 40; tries++) {
        const run = (await pool.query("SELECT state FROM runs WHERE workspace_id=$1 AND id=$2", [record.workspaceId, record.testRunId])).rows[0] as {state: string} | undefined;
        if (!run || ["succeeded", "failed", "canceled"].includes(run.state)) break;
        await new Promise(resolve => setTimeout(resolve, 3000));
      }
      if (record.packId) await pool.query("DELETE FROM user_workflows WHERE workspace_id=$1 AND slug=$2", [record.workspaceId, record.packId]);
      /* A record written by an older version may call a lent file its own: nothing in a lent folder is deleted. */
      const lent = lentFolders();
      const ours = record.files.filter(file => file.ours && file.path && path.basename(file.path) === file.name && !lent(path.dirname(file.path)));
      const remove = removableFiles(ours, await otherModelUses(pool, catalogue, record, store));
      for (const file of remove) for (const target of [...(file.written ? [file.path!] : []), `${file.path}.part`]) await unlink(target).catch(error => { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; });
      store.step(record, "removed");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      fail(record, code === "EBUSY" || code === "EPERM" ? "A model file is still in use by ComfyUI. Try Remove again in a minute." : `Removing did not finish: ${(error as Error).message}`);
    }
  }

  /* Test runs that were running when the server stopped are watched again. */
  for (const record of store.list()) {
    if (record.state !== "testing") continue;
    if (record.testRunId) watchTest(record);
    else store.step(record, "fail", {error: "Stopped by a restart. Try again continues where it stopped."});
  }
  store.save();
  /* Closing the server waits for the last background write: a quick stop must not lose it or write into a deleted folder. */
  app.addHook("onClose", async () => { await store.flushed(); });

  /* ---- routes (contract shared with the Models screen) ---- */
  app.get(`${base}/model-trials`, async request => {
    const {workspaceId} = params.parse(request.params);
    await guard(request, workspaceId, "viewer");
    const {workerId} = z.object({workerId: z.uuid()}).parse(request.query);
    const {worker, folders} = await localWorker(workspaceId, workerId);
    const thumbnail = (name: string) => `/api/v1/workspaces/${workspaceId}/workflow-imports/templates/${encodeURIComponent(name)}/thumbnail`;
    const list = await trialCandidates(worker.origin, folders, thumbnail).catch(error => { throw new HttpError(502, (error as Error).message); });
    return {candidates: list.map(({files: _files, ...candidate}) => candidate), trials: store.list(workspaceId).map(publicTrial)};
  });

  app.post(`${base}/model-trials`, async request => {
    const {workspaceId} = params.parse(request.params);
    const user = await guard(request, workspaceId, "admin");
    const body = z.object({name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,120}$/), workerId: z.uuid()}).strict().parse(request.body ?? {});
    const busy = store.busy();
    if (busy) throw new HttpError(409, busy.name === body.name ? "This model is already being tried." : `${busy.title} is being tried. Wait until it is done, or stop it.`);
    const {worker, folders} = await localWorker(workspaceId, body.workerId);
    const entry = await templateEntry(worker.origin, body.name).catch(() => undefined);
    const ui = entry && await templateFile(worker.origin, body.name);
    if (!entry || !ui) throw new HttpError(404, "This template is not in ComfyUI's list.");
    const candidate = (await trialCandidates(worker.origin, folders, () => "")).find(item => item.name === body.name);
    if (!candidate) throw new HttpError(422, "This template cannot be tried here: it needs a paid service, a file from outside Hugging Face, or parts this ComfyUI does not have.");
    const previous = store.get(workspaceId, body.name);
    /* Try again keeps what the earlier attempt knew about its files (which ones it downloaded itself). */
    const files: TrialFile[] = templateModels(ui).models.map(model => {
      const known = previous?.files.find(file => file.name === model.name && file.directory === model.directory);
      return {...model, bytes: known?.bytes ?? 0, done: 0, ...(known?.ours ? {ours: true, path: known.path, written: known.written} : {})};
    });
    const record: TrialRecord = {name: body.name, title: entry.title ?? body.name, workerId: worker.id, workspaceId, state: "downloading", bytes: candidate.bytes, done: 0, files, updatedAt: ""};
    try { store.start(record); } catch (error) { if (error instanceof TrialTransitionError) throw new HttpError(409, error.message); throw error; }
    void runTrial(record, worker, folders, user.id);
    return publicTrial(record);
  });

  app.post(`${base}/model-trials/:name/stop`, async request => {
    const {workspaceId, name} = named.parse(request.params);
    await guard(request, workspaceId, "admin");
    const record = store.get(workspaceId, name);
    if (!record) throw new HttpError(404, "This model is not being tried.");
    if (record.state !== "downloading") throw new HttpError(409, "Only a download can be stopped.");
    const job = jobs.get(jobKey(record));
    if (job) { job.reason = "stop"; job.abort.abort(); }
    else store.step(record, "stop", {error: "Stopped", file: undefined});
    return publicTrial(record);
  });

  app.delete(`${base}/model-trials/:name`, async request => {
    const {workspaceId, name} = named.parse(request.params);
    await guard(request, workspaceId, "admin");
    const record = store.get(workspaceId, name);
    if (!record) throw new HttpError(404, "This model is not being tried.");
    if (record.state === "downloading" || record.state === "setting_up") throw new HttpError(409, record.state === "downloading" ? "Stop the download first." : "Wait until it is set up.");
    if (record.state === "removing") return publicTrial(record);
    /* A running test picture is canceled first: removing never pulls files from under a running job. */
    if (record.state === "testing" && record.testRunId) {
      await transaction(pool, client => cancelRun(client, workspaceId, record.testRunId!));
      clearInterval(watchers.get(jobKey(record))); watchers.delete(jobKey(record));
    }
    try { store.step(record, "remove"); } catch (error) { if (error instanceof TrialTransitionError) throw new HttpError(409, error.message); throw error; }
    void removeTrial(record);
    return publicTrial(record);
  });
}
