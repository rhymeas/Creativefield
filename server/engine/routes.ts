// Engine install routes. Only the app on this computer, asked from this computer, installs an engine;
// one install at a time; it runs in the background and the first-start dialog shows its step.
import {appendFileSync, existsSync, mkdirSync} from "node:fs";
import path from "node:path";
import type {FastifyInstance} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {HttpError, member} from "../auth";
import {rememberedInstalls, rememberInstall, type ComfyInstall} from "../comfy-install";
import type {ServerConfig} from "../config";
import {engineRoot, logsDir, modelRoot} from "../paths";
import {comfyPython, sources} from "../model-install";
import {pickTier, scanHardware} from "./hardware";
import {engineArgs, enginePaths, failure, installEngine, readPointer, removeQuietly, runtimePython, TOTAL_MS, torchTarget, type EngineState, type EngineStep} from "./install";
import {loadEngineManifest, loadModelCatalog} from "./manifest";
import {rememberedPackFolders, syncOwnPacks, type SyncTarget} from "./own-packs";
import {updateOffer} from "./pointer";
import {canGoBack, engineRestartNeeded, rollbackEngine, rollbackRunning, rollbackState, switchAfterUpdate} from "./rollback";
import {chooseStarterPacks, continueFirstSetup, firstSetup} from "./first-setup";
import {chooseDrive, starterView} from "./starter-packs";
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
  return existsSync(path.join(home, "main.py")) ? {kind: "portable", home, python: paths.python(paths.runtime), main: path.join(home, "main.py"), args: engineArgs(root)} : undefined;
}

/** The update the manifest offers; none while that engine is the previous runtime still on disk (going back covers it). */
function offeredUpdate(root = engineRoot()) {
  return updateOffer({active: readPointer(enginePaths(root, "").state).active, previous: canGoBack(root)}, loadEngineManifest());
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

let state: EngineState | undefined;
let running: AbortController | undefined;
export function engineState(): EngineState {
  if (state && state.state !== "ready") return state;
  const install = engineInstall();
  return install ? {state: "ready", engine: readPointer(enginePaths(engineRoot(), "").state).active!, runtime: path.dirname(install.home)} : state ?? {state: "idle"};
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
  /* An app update may bring new own-pack files: bring them to the engine now; ComfyUI loads them at its next start. */
  if (config.localSingleUser) {
    const logFile = path.join(logsDir(), "engine-install.log");
    void syncOwnPacks(ownPackTargets(), {log: line => { try { mkdirSync(logsDir(), {recursive: true}); appendFileSync(logFile, `${line}
`); } catch { /* logging never stops it */ } }});
  }
  const local = (ip: string) => { if (!config.localSingleUser || !LOOPBACK.has(ip)) throw new HttpError(403, "The engine can only be installed from the app on this computer."); };

  app.get(base, async request => {
    const {workspaceId} = params.parse(request.params);
    await member(pool, request, workspaceId);
    if (!config.localSingleUser) return {state: "idle", available: false};
    const hardware = await scanHardware();
    const catalog = loadModelCatalog();
    return {
      ...engineState(), available: torchTarget(hardware.platform, hardware.arch, hardware.gpus) !== null, setup: firstSetup(),
      /* The first setup's choice (starter-packs.ts): the card, what each pack still downloads, the drives. */
      starter: starterView({gpus: hardware.gpus, drives: hardware.drives, tier: pickTier(hardware, catalog), catalog, bundles: catalogue, sizes: sources.models, engineInstalled: !!engineInstall()}),
      /* Developer Mode controls: a newer engine in this version's manifest, and the runtime kept for going back. */
      update: offeredUpdate() ?? null, previous: canGoBack(engineRoot()) ?? null, rollback: rollbackState() ?? null, restartNeeded: engineRestartNeeded(),
    };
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
      const hardware = await scanHardware(), catalog = loadModelCatalog();
      const view = starterView({gpus: hardware.gpus, drives: hardware.drives, tier: pickTier(hardware, catalog), catalog, bundles: catalogue, sizes: sources.models, engineInstalled: !!engineInstall()});
      if (view.choosable) { try { chooseDrive(choice.drive, hardware.drives); } catch (error) { throw new HttpError(400, (error as Error).message); } }
    }
    if (engineInstall() && !(wantsUpdate && offeredUpdate())) { void continueFirstSetup({pool, catalogue, workspaceId, origin: ENGINE_ORIGIN, install: engineInstall(), log: () => undefined}); return engineState(); }
    const hardware = await scanHardware();
    const target = torchTarget(hardware.platform, hardware.arch, hardware.gpus);
    if (!target) throw new HttpError(409, "This computer has no graphics card the engine can use. CreativeField uses the cloud instead.");
    const manifest = loadEngineManifest(), root = engineRoot(), controller = new AbortController();
    mkdirSync(logsDir(), {recursive: true});
    const logFile = path.join(logsDir(), "engine-install.log");
    const log = (line: string) => { try { appendFileSync(logFile, `${line}\n`); } catch { /* logging never stops the install */ } };
    log(`== engine ${manifest.engine} for ${target}, ${new Date().toISOString()}`);
    const updating = !!engineInstall();
    let step: EngineStep = "uv";
    running = controller;
    state = {state: "installing", step, detail: "Starting", engine: manifest.engine};
    void installEngine({
      root, modelRoot: modelRoot(), manifest, target, log,
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(TOTAL_MS)]),
      onState: next => { state = next; if (next.state === "installing") step = next.step; },
    }).then(async () => {
      const install = engineInstall(root);
      if (install) await rememberInstall(ENGINE_ORIGIN, install);
      state = undefined;
      log("== ready");
      /* An update: the engine running now moves to the new runtime by itself (rollback.ts); a failed check puts the old one back. */
      if (updating) await switchAfterUpdate({root, origin: ENGINE_ORIGIN, log}).catch(error => log(`== update switch: ${(error as Error).message}`));
      const settled = engineInstall();
      if (updating && settled) await rememberInstall(ENGINE_ORIGIN, settled); // a failed switch put the old runtime back
      // Straight on to a first picture: start it, connect it, download the starter pictures (first-setup.ts).
      void continueFirstSetup({pool, catalogue, workspaceId, origin: ENGINE_ORIGIN, install: engineInstall(), log});
    }).catch(error => {
      state = failure(step, error);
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
