// Engine install routes. Only the app on this computer, asked from this computer, installs an engine;
// one install at a time; it runs in the background and the first-start dialog shows its step.
import {appendFileSync, existsSync, mkdirSync, statSync} from "node:fs";
import {noteInstall} from "../telemetry";
import path from "node:path";
import {fileURLToPath} from "node:url";
import type {FastifyInstance} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {HttpError, member} from "../auth";
import {rememberedInstalls, rememberInstall, type ComfyInstall} from "../comfy-install";
import type {ServerConfig} from "../config";
import {engineRoot, logsDir, modelRoot} from "../paths";
import {comfyPython, sources} from "../model-install";
import {pickTier, scanHardwareCached} from "./hardware";
import {engineArgs, enginePaths, failure, installEngine, readPointer, removeQuietly, runtimePython, TOTAL_MS, torchTarget, type EngineState, type EngineStep} from "./install";
import {loadEngineManifest, loadModelCatalog, type EngineManifest, type ModelCatalog} from "./manifest";
import {syncFilmStudio} from "./film-studio-pack";
import {rememberedPackFolders, syncOwnPacks, type SyncTarget} from "./own-packs";
import {updateOffer} from "./pointer";
import {canGoBack, engineRestartNeeded, rollbackEngine, rollbackRunning, rollbackState, switchAfterUpdate} from "./rollback";
import {buildSetupTimeline, chooseStarterPacks, continueFirstSetup, firstSetup} from "./first-setup";
import {chooseDrive, hasModelFilesAsync, starterView} from "./starter-packs";
import {toolOfferRoutes} from "./tool-routes";
import type {CapabilityBundle} from "../../src/capabilities/types";

/** Where the engine answers once started: ComfyUI's usual address. It is only offered when no ComfyUI runs there. */
/** ComfyUI's usual port. CREATIVEFIELD_ENGINE_PORT moves it, for a computer where 8188 is taken (tests on a
    computer that runs its own ComfyUI there). */
const enginePort = Number(process.env.CREATIVEFIELD_ENGINE_PORT);
export const ENGINE_ORIGIN = `http://127.0.0.1:${Number.isInteger(enginePort) && enginePort >= 1024 && enginePort <= 65535 ? enginePort : 8188}`;

/** The active engine as a ComfyUI install the existing Start path can run; undefined when none is installed. */
export function engineInstall(root = engineRoot()): Extract<ComfyInstall, {kind: "portable"}> | undefined {
  const active = readPointer(enginePaths(root, "").state).active;
  if (!active) return undefined;
  const paths = enginePaths(root, active), home = path.join(paths.runtime, "ComfyUI");
  return existsSync(path.join(home, "main.py")) ? {kind: "portable", home, python: paths.python(paths.runtime), main: path.join(home, "main.py"), args: engineArgs(root, home)} : undefined;
}

/** The update the manifest offers; none while that engine is the previous runtime still on disk (going back covers it). */
function offeredUpdate(root = engineRoot(), previous = canGoBack(root)) {
  return updateOffer({active: readPointer(enginePaths(root, "").state).active, previous}, cachedEngineManifest());
}

/** Where the app start brings CreativeField's own packs up to this app version (own-packs.ts): every runtime of the
    engine (active and the one kept for going back), and a person's own ComfyUI for packs the app placed there. */
export function ownPackTargets(root = engineRoot()): SyncTarget[] {
  const pointer = readPointer(enginePaths(root, "").state), targets: SyncTarget[] = [];
  for (const engine of [pointer.active, pointer.previous].filter((id): id is string => !!id)) {
    targets.push({customNodes: path.join(enginePaths(root, engine).runtime, "ComfyUI", "custom_nodes"), engine: true, python: runtimePython(root, engine)});
  }
  const engineHomes = new Set(targets.map(target => path.dirname(target.customNodes).toLowerCase()));
  for (const install of rememberedInstalls()) {
    if (engineHomes.has(path.resolve(install.home).toLowerCase())) continue;
    const customNodes = path.join(install.home, "custom_nodes"), python = install.kind === "portable" ? install.python : comfyPython(install.home);
    targets.push({customNodes, engine: false, ...(python ? {python: {python}} : {})});
  }
  /* A ComfyUI the person runs themselves, where a tool's Install placed one of our packs. */
  const listed = new Set(targets.map(target => path.resolve(target.customNodes).toLowerCase()));
  for (const folder of rememberedPackFolders()) {
    if (listed.has(path.resolve(folder.customNodes).toLowerCase())) continue;
    targets.push({customNodes: folder.customNodes, engine: false, ...(folder.python ? {python: {python: folder.python}} : {})});
  }
  return targets;
}

const manifestFile = fileURLToPath(new URL("../../engine/engine-manifest.json", import.meta.url));
let manifestCache: {mtimeMs: number; size: number; value: EngineManifest} | undefined;
function cachedEngineManifest(): EngineManifest {
  try {
    const info = statSync(manifestFile);
    if (manifestCache && manifestCache.mtimeMs === info.mtimeMs && manifestCache.size === info.size) return manifestCache.value;
    const value = loadEngineManifest(manifestFile);
    manifestCache = {mtimeMs: info.mtimeMs, size: info.size, value};
    return value;
  } catch {
    return loadEngineManifest();
  }
}

const catalogFile = fileURLToPath(new URL("../../engine/model-catalog.json", import.meta.url));
let catalogCache: {mtimeMs: number; size: number; value: ModelCatalog} | undefined;
function cachedModelCatalog(): ModelCatalog {
  try {
    const info = statSync(catalogFile);
    if (catalogCache && catalogCache.mtimeMs === info.mtimeMs && catalogCache.size === info.size) return catalogCache.value;
    const value = loadModelCatalog(catalogFile);
    catalogCache = {mtimeMs: info.mtimeMs, size: info.size, value};
    return value;
  } catch {
    return loadModelCatalog();
  }
}

const engineListeners = new Set<() => void>();
export function emitEngineUpdate(): void {
  for (const listener of [...engineListeners]) listener();
}

let state: EngineState | undefined;
let running: AbortController | undefined;
export function engineState(): EngineState {
  if (state && state.state !== "ready") return state;
  const install = engineInstall();
  return install ? {state: "ready", engine: readPointer(enginePaths(engineRoot(), "").state).active!, runtime: path.dirname(install.home)} : state ?? {state: "idle"};
}

export async function engineView(config: Pick<ServerConfig, "localSingleUser">, catalogue: CapabilityBundle[] = []) {
  if (!config.localSingleUser) return {state: "idle" as const, available: false};
  const current = engineState();
  const hardware = await scanHardwareCached();
  const catalog = cachedModelCatalog();
  /* During an active install, skip disk walks so frequent status polls stay cheap. */
  const starter = current.state === "installing"
    ? null
    : starterView({
      gpus: hardware.gpus,
      drives: hardware.drives,
      tier: pickTier(hardware, catalog),
      catalog,
      bundles: catalogue,
      sizes: sources.models,
      engineInstalled: !!engineInstall(),
      hasFiles: await hasModelFilesAsync(modelRoot()),
    });
  const setup = firstSetup();
  const root = engineRoot();
  const previous = canGoBack(root);
  return {
    ...current,
    available: torchTarget(hardware.platform, hardware.arch, hardware.gpus) !== null,
    setup,
    timeline: buildSetupTimeline(current, setup),
    starter,
    /* Developer Mode controls: a newer engine in this version's manifest, and the runtime kept for going back. */
    update: offeredUpdate(root, previous) ?? null,
    previous: previous ?? null,
    rollback: rollbackState() ?? null,
    restartNeeded: engineRestartNeeded(),
  };
}

type EngineSubscriber = {authorize: () => Promise<unknown>; write: (data: string) => boolean; close: () => void};
type EngineGroup = {clients: Set<EngineSubscriber>; timer?: ReturnType<typeof setTimeout>; running: boolean; dirty: boolean; last?: string; heartbeat: number};

class WorkspaceEngineFeed {
  private groups = new Map<string, EngineGroup>();
  constructor(private read: () => Promise<Record<string, unknown>>) {}
  assertCapacity(workspace: string) {
    if ([...this.groups.values()].reduce((n, g) => n + g.clients.size, 0) >= 128 || (this.groups.get(workspace)?.clients.size ?? 0) >= 16) {
      throw new HttpError(429, "Too many open engine connections");
    }
  }
  subscribe(workspace: string, client: EngineSubscriber) {
    this.assertCapacity(workspace);
    let group = this.groups.get(workspace);
    if (!group) { group = {clients: new Set(), running: false, dirty: false, heartbeat: Date.now()}; this.groups.set(workspace, group); }
    group.clients.add(client);
    // A new connection needs an initial snapshot even when the data is unchanged.
    group.last = undefined;
    if (group.running) { group.dirty = true; return () => this.remove(workspace, group!, client); }
    if (group.timer) clearTimeout(group.timer);
    void this.tick(workspace, group);
    return () => this.remove(workspace, group!, client);
  }
  notify() {
    for (const [workspace, group] of this.groups) {
      if (group.running) { group.dirty = true; continue; }
      if (group.timer) clearTimeout(group.timer);
      void this.tick(workspace, group);
    }
  }
  private remove(workspace: string, group: EngineGroup, client: EngineSubscriber) {
    group.clients.delete(client);
    if (!group.clients.size) { if (group.timer) clearTimeout(group.timer); if (this.groups.get(workspace) === group) this.groups.delete(workspace); }
  }
  private async tick(workspace: string, group: EngineGroup) {
    if (group.running || !group.clients.size) return;
    group.running = true;
    group.dirty = false;
    try {
      await Promise.all([...group.clients].map(async client => {
        try { await client.authorize(); }
        catch { this.remove(workspace, group, client); client.write("event: access-denied\ndata: {}\n\n"); client.close(); }
      }));
      if (!group.clients.size) return;
      const snapshot = await this.read();
      if (!group.clients.size) return;
      const data = JSON.stringify(snapshot), changed = data !== group.last, heartbeat = Date.now() - group.heartbeat >= 15000;
      if (changed || heartbeat) {
        const frame = changed ? `event: engine\ndata: ${data}\n\n` : ": keepalive\n\n";
        for (const client of [...group.clients]) if (!client.write(frame)) { this.remove(workspace, group, client); client.close(); }
        group.last = data; group.heartbeat = Date.now();
      }
      const active = snapshot.state === "installing" || (snapshot.timeline as {active?: boolean} | undefined)?.active;
      if (group.clients.size && !group.dirty) group.timer = setTimeout(() => void this.tick(workspace, group), active ? 1500 : 10000);
    } catch {
      for (const client of [...group.clients]) { this.remove(workspace, group, client); client.write("event: unavailable\ndata: {}\n\n"); client.close(); }
    } finally {
      group.running = false;
      if (group.dirty && group.clients.size) { group.dirty = false; void this.tick(workspace, group); }
    }
  }
  close() {
    for (const [workspace, group] of this.groups) for (const client of [...group.clients]) { this.remove(workspace, group, client); client.close(); }
  }
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const params = z.object({workspaceId: z.uuid()});
/** The first setup's choices: the starter packs (none = Later) and the drive for the AI files. */
const installBody = z.object({
  update: z.boolean().optional(),
  packs: z.array(z.string().regex(/^[a-z][a-z0-9-]*$/)).max(10).optional(),
  drive: z.string().min(1).max(260).optional(),
});

export async function engineRoutes(app: FastifyInstance, pool: Pool, config: ServerConfig, catalogue: CapabilityBundle[] = []) {
  const base = "/api/v1/workspaces/:workspaceId/engine";
  const feed = new WorkspaceEngineFeed(() => engineView(config, catalogue));
  const onUpdate = () => feed.notify();
  engineListeners.add(onUpdate);
  app.addHook("preClose", async () => { engineListeners.delete(onUpdate); feed.close(); });
  /* An app update may bring new own-pack files: bring them to the engine now; ComfyUI loads them at its next start. */
  if (config.localSingleUser) {
    const logFile = path.join(logsDir(), "engine-install.log");
    const log = (line: string) => { try { mkdirSync(logsDir(), {recursive: true}); appendFileSync(logFile, `${line}
`); } catch { /* logging never stops it */ } };
    const targets = ownPackTargets();
    void syncOwnPacks(targets, {log}).then(() => syncFilmStudio(targets, {log}));
  }
  const local = (ip: string) => { if (!config.localSingleUser || !LOOPBACK.has(ip)) throw new HttpError(403, "The engine can only be installed from the app on this computer."); };

  await toolOfferRoutes(app, pool, config, catalogue);

  app.get(base, async request => {
    const {workspaceId} = params.parse(request.params);
    await member(pool, request, workspaceId);
    return engineView(config, catalogue);
  });

  app.get(`${base}/stream`, async (request, reply) => {
    const {workspaceId} = params.parse(request.params);
    await member(pool, request, workspaceId);
    local(request.ip);
    feed.assertCapacity(workspaceId);
    let unsubscribe: () => void = () => {};
    reply.hijack();
    reply.raw.writeHead(200, {"Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no", "X-Content-Type-Options": "nosniff"});
    reply.raw.flushHeaders();
    const client: EngineSubscriber = {
      authorize: () => member(pool, request, workspaceId),
      write: data => !reply.raw.destroyed && !reply.raw.writableEnded && reply.raw.write(data),
      close: () => { if (!reply.raw.destroyed && !reply.raw.writableEnded) reply.raw.end(); },
    };
    unsubscribe = feed.subscribe(workspaceId, client);
    reply.raw.once("close", () => unsubscribe());
  });

  app.post(`${base}/install`, async request => {
    const {workspaceId} = params.parse(request.params);
    await member(pool, request, workspaceId, "admin");
    local(request.ip);
    if (running) throw new HttpError(409, "The engine is already being installed.");
    /* An engine is installed: only the rest of the first setup runs again (start, connect, starter pictures),
       unless the person asked for the update the manifest offers ({update: true}; the old runtime stays as previous). */
    const choice = installBody.catch({}).parse(request.body ?? {});
    const wantsUpdate = choice.update === true;
    if (rollbackRunning()) throw new HttpError(409, "The engine is being switched. Try again in a minute.");
    if (choice.packs) chooseStarterPacks(choice.packs);
    /* The drive counts only while it can still be picked (first setup, nothing installed or downloaded): files never move. */
    if (choice.drive) {
      const hardware = await scanHardwareCached({force: true}), catalog = cachedModelCatalog();
      const view = starterView({gpus: hardware.gpus, drives: hardware.drives, tier: pickTier(hardware, catalog), catalog, bundles: catalogue, sizes: sources.models, engineInstalled: !!engineInstall(), hasFiles: await hasModelFilesAsync(modelRoot())});
      if (view.choosable) { try { chooseDrive(choice.drive, hardware.drives); } catch (error) { throw new HttpError(400, (error as Error).message); } }
    }
    if (engineInstall() && !(wantsUpdate && offeredUpdate())) { void continueFirstSetup({pool, catalogue, workspaceId, origin: ENGINE_ORIGIN, install: engineInstall(), log: () => undefined, onUpdate: emitEngineUpdate}); return engineState(); }
    const hardware = await scanHardwareCached();
    const target = torchTarget(hardware.platform, hardware.arch, hardware.gpus);
    if (!target) throw new HttpError(409, "This computer has no graphics card the engine can use. CreativeField uses the cloud instead.");
    const manifest = cachedEngineManifest(), root = engineRoot(), controller = new AbortController();
    mkdirSync(logsDir(), {recursive: true});
    const logFile = path.join(logsDir(), "engine-install.log");
    const log = (line: string) => { try { appendFileSync(logFile, `${line}\n`); } catch { /* logging never stops the install */ } };
    log(`== engine ${manifest.engine} for ${target}, ${new Date().toISOString()}`);
    const updating = !!engineInstall();
    let step: EngineStep = "uv";
    running = controller;
    state = {state: "installing", step, detail: "Starting", engine: manifest.engine};
    emitEngineUpdate();
    void installEngine({
      root, modelRoot: modelRoot(), manifest, target, log,
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(TOTAL_MS)]),
      onState: next => { state = next; if (next.state === "installing" && next.step !== step) { noteInstall(step); step = next.step; } emitEngineUpdate(); },
    }).then(async () => {
      const install = engineInstall(root);
      if (install) await rememberInstall(ENGINE_ORIGIN, install);
      noteInstall(step);
      log("== ready");
      /* An update: the engine running now moves to the new runtime by itself (rollback.ts); a failed check puts the old one back. */
      if (updating) await switchAfterUpdate({root, origin: ENGINE_ORIGIN, log}).catch(error => log(`== update switch: ${(error as Error).message}`));
      const settled = engineInstall();
      if (updating && settled) await rememberInstall(ENGINE_ORIGIN, settled); // a failed switch put the old runtime back
      // Straight on to a first picture: start it, connect it, download the starter pictures (first-setup.ts).
      const setupPromise = continueFirstSetup({pool, catalogue, workspaceId, origin: ENGINE_ORIGIN, install: engineInstall(), log, onUpdate: emitEngineUpdate});
      state = undefined;
      emitEngineUpdate();
      void setupPromise;
    }).catch(error => {
      state = failure(step, error);
      if (!controller.signal.aborted) noteInstall(step, error);
      emitEngineUpdate();
      log(`== failed at ${step}: ${(error as Error).message}`);
      // The half-made folder goes; the active engine, if any, is untouched.
      void removeQuietly(enginePaths(root, manifest.engine).partial, log);
    }).finally(() => { running = undefined; });
    return state;
  });

  /* Back to the previous engine: stops the engine this app started, switches, starts it again and checks it;
     when the check fails everything is put back (rollback.ts). */
  app.post(`${base}/rollback`, async request => {
    const {workspaceId} = params.parse(request.params);
    await member(pool, request, workspaceId, "admin");
    local(request.ip);
    if (running) throw new HttpError(409, "The engine is being installed. Try again when it is done.");
    const logFile = path.join(logsDir(), "engine-install.log");
    mkdirSync(logsDir(), {recursive: true});
    const log = (line: string) => { try { appendFileSync(logFile, `${line}
`); } catch { /* logging never stops it */ } };
    try {
      const engine = await rollbackEngine({root: engineRoot(), origin: ENGINE_ORIGIN, log});
      const install = engineInstall();
      if (install) await rememberInstall(ENGINE_ORIGIN, install);
      emitEngineUpdate();
      return {engine};
    } catch (error) { throw new HttpError(409, (error as Error).message); }
  });

  app.post(`${base}/stop`, async request => {
    const {workspaceId} = params.parse(request.params);
    await member(pool, request, workspaceId, "admin");
    local(request.ip);
    running?.abort();
    return {stopping: !!running};
  });
}
