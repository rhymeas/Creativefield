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
import {ignoreForeignComfy, type ServerConfig} from "../config";
import {carryStorage, enginePlace, engineRoot, extraModelRoot, localFolder, logsDir, modelRoot, modelRootForced, storeEnginePlace, type EnginePlace} from "../paths";
import {forgetQueue, readQueue, writeQueue} from "./setup-queue";
import {comfyFolders, comfyPython, installJob, onThisComputer, sources} from "../model-install";
import {engineFolderOn} from "./engine-folder";
import {removeHalfMade} from "./half-made";
import {installStatus} from "../../src/team/install-words";
import {byRoom, bytesIn, driveOf, fitsOn, pickTier, scanHardwareCached, type Drive} from "./hardware";
import {engineArgs, enginePaths, failure, installEngine, readPointer, removeQuietly, runtimePython, torchTarget, type EngineState, type EngineStep} from "./install";
import {loadEngineManifest, loadModelCatalog, type EngineManifest, type ModelCatalog} from "./manifest";
import {syncFilmStudio} from "./film-studio-pack";
import {rememberedPackFolders, syncOwnPacks, type SyncTarget} from "./own-packs";
import {updateOffer} from "./pointer";
import {canGoBack, engineRestartNeeded, rollbackEngine, rollbackRunning, rollbackState, switchAfterUpdate} from "./rollback";
import {buildSetupTimeline, chooseStarterPacks, chosenStarterPacks, continueFirstSetup, firstSetup, setupPercent, setupSecondsLeft, writtenShare, type SetupStep, type SetupTimelineView} from "./first-setup";
import {driveField} from "../install-place";
import {chooseDrive, hasModelFilesAsync, starterView} from "./starter-packs";
import {toolOfferRoutes} from "./tool-routes";
import type {CapabilityBundle} from "../../src/capabilities/types";
import {systemStats} from "../../scripts/comfy-system-stats.mjs";

/** Where the engine answers once started: ComfyUI's usual address. It is only offered when no ComfyUI runs there. */
/** ComfyUI's usual port. CREATIVEFIELD_ENGINE_PORT moves it, for a computer where 8188 is taken (tests on a
    computer that runs its own ComfyUI there). */
const enginePort = Number(process.env.CREATIVEFIELD_ENGINE_PORT);
export const ENGINE_ORIGIN = `http://127.0.0.1:${Number.isInteger(enginePort) && enginePort >= 1024 && enginePort <= 65535 ? enginePort : 8188}`;

/** The engine's address: the port a setup had to move to (8188 was taken), else the usual one. */
export const engineOrigin = () => enginePlace().port ? `http://127.0.0.1:${enginePlace().port}` : ENGINE_ORIGIN;
/** About what the engine's own files and download cache take on their drive. */
export const ENGINE_BYTES = 15 * 1024 ** 3;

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
  if (ignoreForeignComfy()) return targets; // the engine only: nothing is written into any other ComfyUI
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
  return install ? {state: "ready", engine: readPointer(enginePaths(engineRoot(), "").state).active!, runtime: path.dirname(install.home)} : state ?? unfinished() ?? {state: "idle"};
}

/** No engine and no step said yet, but a setup is under way: claimed and still looking at the drives (installing), or
 *  kept in the queue with nothing taking it up (failed, so there is a Try again). Never "idle": the window would ask
 *  again for a setup that is already running. */
function unfinished(): EngineState | undefined {
  if (running) return {state: "installing", step: "uv", detail: "Starting", engine: cachedEngineManifest().engine};
  const queued = readQueue()?.engine;
  return queued ? {state: "failed", step: "uv", reason: queued.reason ?? "Setting up was interrupted."} : undefined;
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
    timeline: measured(buildSetupTimeline(current, setup), setup),
    starter,
    /* Developer Mode controls: a newer engine in this version's manifest, and the runtime kept for going back. */
    update: offeredUpdate(root, previous) ?? null,
    previous: previous ?? null,
    rollback: rollbackState() ?? null,
    restartNeeded: engineRestartNeeded(),
  };
}

/* The one bar: it never goes back within a run. */
/* The setup goes on a spinning disk: said from the start, because it takes far longer there. */
let slowDrive = false;
let floor = 0, firstAt: number | undefined, tools = 0, phase = 0, phaseAt = 0, stepFloor = 0, phaseOfFloor = 0;
function measured(timeline: SetupTimelineView, setup: SetupStep | undefined): SetupTimelineView {
  if (!timeline.active) { if (!timeline.failed) { floor = 0; firstAt = undefined; tools = 0; phase = 0; } return timeline; }
  firstAt ??= timeline.startedAt ?? Date.now();
  let share = timeline.bytesTotal ? (timeline.bytesDone ?? 0) / timeline.bytesTotal : 0;
  /* The longest step: the announced files arrive in a few large lumps, what it has written moves all the time. */
  const written = writtenShare(timeline);
  if (setup?.step === "downloading") {
    tools = Math.max(tools, setup.left + 1);
    share = (tools - setup.left - 1 + (installStatus(installJob())?.progress ?? 0)) / tools;
  }
  const withTools = chosenStarterPacks().length > 0;
  floor = Math.max(floor, setupPercent(timeline, written ?? share, withTools));
  if (timeline.phaseIndex !== phase) { phase = timeline.phaseIndex; phaseAt = Date.now(); }
  /* A step's own bar only once something of a known size has arrived: a bar stuck at zero says nothing. */
  stepFloor = timeline.phaseIndex === phaseOfFloor ? Math.max(stepFloor, written ?? share) : written ?? share;
  phaseOfFloor = timeline.phaseIndex;
  const known = setup?.step === "downloading" ? installStatus(installJob())?.progress : stepFloor > 0 ? stepFloor : undefined;
  const secondsLeft = setupSecondsLeft(timeline, share, (Date.now() - phaseAt) / 1000, withTools);
  return {...timeline, ...(withTools ? {} : {steps: timeline.steps.filter(step => step.id !== "tools"), totalPhases: timeline.steps.length - 1}),
    percent: floor, startedAt: firstAt, stepStartedAt: phaseAt, ...(slowDrive ? {slowDrive} : {}), ...(secondsLeft === undefined ? {} : {secondsLeft}), ...(known === undefined ? {} : {stepPercent: Math.floor(100 * known)})};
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
  /** A ComfyUI of the person's whose models the new engine reads, set up because its drive is too full. */
  reuse: z.uuid().optional(),
  packs: z.array(z.string().regex(/^[a-z][a-z0-9-]*$/)).max(10).optional(),
  drive: driveField,
});

/** The parts that touch the computer, swappable in tests. */
export const engineParts = {install: installEngine, hardware: scanHardwareCached, folder: engineFolderOn,
  answers: async (origin: string) => { try { return (await systemStats(origin, url => fetch(url, {signal: AbortSignal.timeout(2000)}))).ok; } catch { return false; } },
  /* Swappable in tests; unset, ours() below. */
  ours: undefined as ((origin: string) => Promise<boolean>) | undefined};

type Deps = {pool: Pool; catalogue: CapabilityBundle[]};
type Choice = z.infer<typeof installBody>;

/** Whether the ComfyUI answering there is CreativeField's own: it was started with its data folders. */
async function ours(origin: string) {
  try {
    const stats = await (await systemStats(origin, url => fetch(url, {signal: AbortSignal.timeout(2000)}))).json() as {system?: {argv?: string[]}};
    return !!stats.system?.argv?.some(arg => arg.toLowerCase().startsWith(engineRoot().toLowerCase()));
  } catch { return false; }
}
/** Our engine's address for a start: never a port another program holds (it then takes, and keeps, the next free one). */
export async function ownEngineOrigin() {
  const usual = engineOrigin();
  if (!await engineParts.answers(usual) || await (engineParts.ours ?? ours)(usual)) return usual;
  let port = Number(new URL(usual).port) + 1;
  while (port < 8250 && await engineParts.answers(`http://127.0.0.1:${port}`)) port++;
  storeEnginePlace({...enginePlace(), port});
  return engineOrigin();
}

/** Where a new engine goes: it moves off its usual drive only when the person chose to set it up beside their
 *  ComfyUI, that drive has no room, or it is slow for programs while a fast one has room (the engine is many small
 *  files; the chosen drive still takes the models). It also takes another port when a ComfyUI already answers on the usual one.
 *  A setup that was `begun` stays where it is, and what it already has there is room it does not need again. */
async function placeEngine(deps: Deps, workspaceId: string, choice: Choice, drives: Drive[], begun: boolean, log: (line: string) => void) {
  const before = engineRoot(), kept = enginePlace().engineRoot;
  const place: EnginePlace = {...enginePlace()};
  if (choice.reuse) {
    const worker = (await deps.pool.query("SELECT origin FROM workers WHERE workspace_id=$1 AND id=$2 AND kind<>'cloud'", [workspaceId, choice.reuse])).rows[0];
    const folders = worker && onThisComputer(worker.origin) ? await comfyFolders(worker.origin).catch(() => undefined) : undefined;
    const keys = ["checkpoints", "diffusion_models", "text_encoders", "vae", "loras", "clip_vision", "controlnet", "upscale_models", "latent_upscale_models", "model_patches"];
    /* Also a mapped or USB drive the scan does not list: it is read, never written. */
    const here = (key: string) => folders!.all(key).filter(folder => localFolder(folder) && existsSync(path.parse(folder).root));
    if (folders) place.reads = Object.fromEntries(keys.map(key => [key, here(key)] as const).filter(([, list]) => list.length));
  }
  const usual = driveOf(engineRoot(), drives), wanted = drives.find(drive => drive.path.toLowerCase() === choice.drive?.toLowerCase());
  const full = !begun && !!usual && !fitsOn(usual, ENGINE_BYTES);
  const fast = [...drives].filter(drive => !drive.slow && fitsOn(drive, ENGINE_BYTES)).sort(byRoom)[0];
  const target = !begun && (choice.reuse || full || usual?.slow && fast) ? fast ?? wanted ?? [...drives].sort(byRoom)[0] : undefined;
  if (target && target.path !== usual?.path) place.engineRoot = path.join(target.path, "CreativeField", "engine");
  const at = target ?? usual;
  const requireRoom = (bytes: number) => {
    if (at && !fitsOn(at, Math.max(0, bytes))) throw new HttpError(409, `Setting up needs about 15 GB free on drive ${at.path.replace(/[\\/:]+$/, "")}. Free some space there, then try again.`);
  };
  const there = await bytesIn(place.engineRoot ?? engineRoot());
  requireRoom(ENGINE_BYTES - there);
  const wantedRoot = place.engineRoot;
  if (place.engineRoot) place.engineRoot = await engineParts.folder(path.dirname(path.dirname(place.engineRoot)), place.engineRoot);
  if (!place.port && await engineParts.answers(ENGINE_ORIGIN)) {
    let port = Number(new URL(ENGINE_ORIGIN).port) + 1;
    while (port < 8250 && await engineParts.answers(`http://127.0.0.1:${port}`)) port++;
    place.port = port;
  }
  storeEnginePlace(place);
  slowDrive = !!at?.slow;
  if (engineRoot() !== before) carryStorage(before);
  /* The folder an earlier setup began in was not only ours: the new one starts empty. */
  if (wantedRoot && place.engineRoot !== wantedRoot) {
    let freed = 0;
    if (kept === wantedRoot && existsSync(kept)) {
      const uses = [modelRoot(), extraModelRoot(), ...Object.values(enginePlace().reads ?? {}).flat()].filter((folder): folder is string => !!folder);
      const stays = await removeHalfMade(kept, uses);
      if (!stays) freed = there;
      log(stays ? `== the unfinished engine in ${kept} is no longer used. It was not removed: ${stays}.` : `== the unfinished engine in ${kept} is no longer used and was removed.`);
    }
    requireRoom(ENGINE_BYTES - await bytesIn(place.engineRoot!) - freed);
  }
}

/** The drive ("Q:") of a kept folder that is not connected any more. */
const goneDrive = (...folders: (string | undefined)[]) => folders.map(folder => folder && path.parse(folder).root)
  .find(root => root && !existsSync(root))?.replace(/[\\/]+$/, "");
/** Said instead of the system's own error when a setup would write to such a drive. */
function requireDrives(canChoose: boolean, ...folders: (string | undefined)[]) {
  const gone = goneDrive(...folders);
  if (gone) throw new HttpError(409, `Drive ${gone} is not connected. Plug it in and try again${canChoose ? ", or choose another place" : ""}.`);
}

/** "Set it up for me", also taken up again after the app was closed (`starts`: app starts this setup already took). */
export async function startEngineSetup(deps: Deps, workspaceId: string, choice: Choice, starts = 0): Promise<EngineState> {
  const {pool, catalogue} = deps;
  if (running) throw new HttpError(409, "The engine is already being installed.");
  if (rollbackRunning()) throw new HttpError(409, "The engine is being switched. Try again in a minute.");
  /* Claimed before the first await: a second press meets the 409 above. */
  const controller = running = new AbortController();
  /* What an earlier try left behind is old; a failure's reason stays in the queue (unfinished). */
  state = undefined;
  let started = false;
  try {
    /* An engine is installed: only the rest of the first setup runs again (start, connect, starter pictures),
       unless the person asked for the update the manifest offers ({update: true}; the old runtime stays as previous). */
    if (choice.packs) chooseStarterPacks(choice.packs);
    const update = choice.update === true && !!offeredUpdate();
    if (engineInstall() && !update) { void continueFirstSetup({pool, catalogue, workspaceId, origin: await ownEngineOrigin(), install: engineInstall(), starts, log: () => undefined, onUpdate: emitEngineUpdate}); return engineState(); }
    const hardware = await engineParts.hardware();
    const target = torchTarget(hardware.platform, hardware.arch, hardware.gpus);
    if (!target) throw new HttpError(409, "This computer has no graphics card the engine can use. CreativeField uses the cloud instead.");
    const updating = !!engineInstall(), earlier = readQueue();
    const canChoose = !updating && !modelRootForced();
    /* The engine's kept drive is gone and the person pressed with another place on the screen: it starts over there. */
    const moved = !updating && !!choice.drive && !!goneDrive(enginePlace().engineRoot);
    if (moved) storeEnginePlace({...enginePlace(), engineRoot: undefined});
    const logFile = path.join(logsDir(), "engine-install.log");
    const log = (line: string) => { try { mkdirSync(logsDir(), {recursive: true}); appendFileSync(logFile, `${line}\n`); } catch { /* logging never stops the install */ } };
    if (!updating) await placeEngine(deps, workspaceId, choice, hardware.drives, !moved && !!earlier?.engine, log);
    requireDrives(canChoose, engineRoot());
    /* The drive counts only while it can still be picked (no engine yet). Files that are there never move. */
    if (choice.drive && !updating && !modelRootForced()) {
      const hasFiles = await hasModelFilesAsync(modelRoot());
      try { chooseDrive(choice.drive, hardware.drives, hasFiles); } catch (error) { throw new HttpError(400, (error as Error).message); }
    }
    requireDrives(canChoose, modelRoot(), extraModelRoot());
    const drive = choice.drive ?? earlier?.drive;
    const queue = {workerId: "", packs: choice.packs ?? chosenStarterPacks(), ...(drive ? {drive} : {}), starts, engine: {workspaceId}};
    /* Stop pressed while the drives were looked at: nothing is left to take up at the next start. */
    if (!updating && !controller.signal.aborted) writeQueue(queue);
    const manifest = cachedEngineManifest(), root = engineRoot();
    log(`== engine ${manifest.engine} for ${target}, ${new Date().toISOString()}`);
    let step: EngineStep = "uv";
    state = {state: "installing", step, detail: "Starting", engine: manifest.engine, startedAt: Date.now()};
    emitEngineUpdate();
    started = true;
    const startedAt = Date.now();
    void engineParts.install({
      root, modelRoot: modelRoot(), manifest, target, log,
      signal: controller.signal,
      onState: next => { state = next.state === "installing" ? {...next, startedAt} : next; if (next.state === "installing" && next.step !== step) { noteInstall(step); step = next.step; } emitEngineUpdate(); },
    }).then(async () => {
      const install = engineInstall(root);
      if (install) await rememberInstall(engineOrigin(), install);
      noteInstall(step);
      log("== ready");
      /* An update: the engine running now moves to the new runtime by itself (rollback.ts); a failed check puts the old one back. */
      if (updating) await switchAfterUpdate({root, origin: engineOrigin(), log}).catch(error => log(`== update switch: ${(error as Error).message}`));
      const settled = engineInstall();
      if (updating && settled) await rememberInstall(engineOrigin(), settled); // a failed switch put the old runtime back
      // Straight on to a first picture: start it, connect it, download the starter pictures (first-setup.ts).
      const setupPromise = continueFirstSetup({pool, catalogue, workspaceId, origin: engineOrigin(), install: engineInstall(), log, onUpdate: emitEngineUpdate});
      state = undefined;
      emitEngineUpdate();
      void setupPromise;
    }).catch(error => {
      state = failure(step, error);
      if (!controller.signal.aborted) noteInstall(step, error);
      if (!controller.signal.aborted && !updating) writeQueue({...queue, engine: {workspaceId, reason: (state as {reason?: string}).reason}});
      emitEngineUpdate();
      log(`== failed at ${step}: ${(error as Error).message}`);
      // The half-made folder goes; the active engine, if any, is untouched.
      void removeQuietly(enginePaths(root, manifest.engine).partial, log);
    }).finally(() => { running = undefined; });
    return engineState();
  } finally {
    if (!started) running = undefined;
  }
}

/** Starts a setup may take before it waits for the person. */
const MAX_SETUP_STARTS = 3;
/** Presses on Stop that met a setup: a resume refused afterwards does not put the queue back. */
let stops = 0;

export async function resumeEngineSetup(deps: Deps): Promise<void> {
  const queue = readQueue();
  if (!queue?.engine) return;
  if (queue.starts >= MAX_SETUP_STARTS) {
    state = {state: "failed", step: "uv", engine: cachedEngineManifest().engine, reason: queue.engine.reason ?? "Setting up did not finish after three tries. Check the internet connection and the free space, then try again."} as EngineState;
    emitEngineUpdate();
    return;
  }
  writeQueue({...queue, starts: queue.starts + 1});
  const stopsBefore = stops;
  try { await startEngineSetup(deps, queue.engine.workspaceId, {packs: queue.packs}, queue.starts + 1); }
  catch (error) {
    if (running) return; // a press came first and is setting up
    if (stops !== stopsBefore) return emitEngineUpdate(); // Stop was pressed: it stays stopped
    /* Refused before it began (no room, no graphics card): said, with Try again, never a silent idle. */
    const reason = error instanceof HttpError ? error.message : "Setting up could not go on. Try again; if it happens again, restart the computer.";
    state = {state: "failed", step: "uv", reason};
    writeQueue({...queue, starts: queue.starts + 1, engine: {...queue.engine, reason}});
    emitEngineUpdate();
    throw error;
  }
}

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

  /* The app was closed while the engine was being set up: it goes on by itself (setup-queue.ts). */
  if (config.localSingleUser) app.addHook("onReady", async () => { void resumeEngineSetup({pool, catalogue}).catch(error => console.log(`== engine setup resume failed: ${(error as Error).message}`)); });

  app.post(`${base}/install`, async request => {
    const {workspaceId} = params.parse(request.params);
    await member(pool, request, workspaceId, "admin");
    local(request.ip);
    /* A drive off this computer is refused, not dropped with the rest of a body that cannot be read. */
    z.object({drive: driveField}).parse({drive: (request.body as {drive?: unknown} | null)?.drive});
    return startEngineSetup({pool, catalogue}, workspaceId, installBody.catch({}).parse(request.body ?? {}));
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
      const engine = await rollbackEngine({root: engineRoot(), origin: engineOrigin(), log});
      const install = engineInstall();
      if (install) await rememberInstall(engineOrigin(), install);
      emitEngineUpdate();
      return {engine};
    } catch (error) { throw new HttpError(409, (error as Error).message); }
  });

  app.post(`${base}/stop`, async request => {
    const {workspaceId} = params.parse(request.params);
    await member(pool, request, workspaceId, "admin");
    local(request.ip);
    /* Stopped on purpose: the next app start does not take it up again. */
    if (running) { forgetQueue(); stops++; }
    running?.abort();
    return {stopping: !!running};
  });
}
