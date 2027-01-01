/* Where CreativeField keeps its own files (, rule 1 of the creativefield-architecture skill).
   The one place the server derives its home folder. Whoever starts the server (Start file, desktop shell,
   Railway) decides the folder and passes it as COMFYFIELD_HOME; scripts/app-paths.mjs holds that decision
   (dev checkout, portable folder, installed app with a folder per version). Unset, it is `.comfyfield`
   in the current folder, as it always was.

   Never join process.cwd() with ".comfyfield" elsewhere: an installed app's current folder is read-only.
   test/paths-guard.test.ts keeps it that way. */
import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

/** The home folder. `override` is for callers that were handed one explicitly (tests, the shutdown helper). */
export function homeDir(env: NodeJS.ProcessEnv = process.env, override?: string): string {
  return path.resolve(override?.trim() || env.COMFYFIELD_HOME?.trim() || ".comfyfield");
}

/** A file or folder inside the home folder. */
export function homePath(...parts: string[]): string {
  return path.join(homeDir(), ...parts);
}

/** Scratch space for intermediate files; callers create their own sub-folder and remove it. */
export const tmpRoot = (): string => homePath("tmp");

/** Downloads that are not models (server/film-demos.ts). In the home folder, so a .part survives a restart. */
export const downloadsDir = (): string => homePath("downloads");

/** App and engine logs. */
export const logsDir = (): string => homePath("logs");

/** The models folder when nobody chose one: the installed app's shared folder (the desktop shell passes it as
 *  COMFYFIELD_DEFAULT_MODEL_ROOT), otherwise `models` in the home folder. */
export function defaultModelRoot(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(env.COMFYFIELD_DEFAULT_MODEL_ROOT?.trim() || path.join(homeDir(env), "models"));
}

/** The models folder picked at the first setup, kept beside the engine (shared across app versions, like the
 *  models): `<engine root>/storage.json` = {"modelRoot": "<the chosen drive>/CreativeField/models"}. */
export const storageFile = (env: NodeJS.ProcessEnv = process.env): string => path.join(engineRoot(env), "storage.json");

type Storage = {modelRoot?: string; extraModelRoot?: string};

function readStorage(env: NodeJS.ProcessEnv): Storage {
  try {
    const stored = JSON.parse(readFileSync(storageFile(env), "utf8")) as Record<string, unknown>;
    const folder = (value: unknown) => typeof value === "string" && path.isAbsolute(value.trim()) ? path.resolve(value.trim()) : undefined;
    return {modelRoot: folder(stored.modelRoot), extraModelRoot: folder(stored.extraModelRoot)};
  } catch { return {}; }
}

function writeStorage(value: Storage, env: NodeJS.ProcessEnv) {
  const file = storageFile(env), part = `${file}.part`;
  mkdirSync(path.dirname(file), {recursive: true});
  writeFileSync(part, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(part, file);
}

export const storedModelRoot = (env: NodeJS.ProcessEnv = process.env): string | undefined => readStorage(env).modelRoot;

/** Saves the first setup's choice. It never moves files: callers offer it only before any model is there. */
export function storeModelRoot(folder: string, env: NodeJS.ProcessEnv = process.env) {
  writeStorage({modelRoot: path.resolve(folder)}, env);
}

/** A second models folder for new files, picked at the first setup when the models folder already had files (those
 *  stay where they are). The engine reads both (server/engine/extra-models.ts). None with a forced models folder. */
export function extraModelRoot(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return modelRootForced(env) ? undefined : readStorage(env).extraModelRoot;
}

export function storeExtraModelRoot(folder: string | undefined, env: NodeJS.ProcessEnv = process.env) {
  writeStorage({modelRoot: storedModelRoot(env), ...(folder ? {extraModelRoot: path.resolve(folder)} : {})}, env);
}

/** The models choice goes along when an unfinished setup moves to another engine folder. The old folder may have been
 *  open to others, so only local folders are taken; a choice already made at the new place stays. */
export function carryStorage(from: string, env: NodeJS.ProcessEnv = process.env) {
  if (existsSync(storageFile(env))) return;
  try {
    const old = JSON.parse(readFileSync(path.join(from, "storage.json"), "utf8")) as Storage;
    const kept = Object.fromEntries((["modelRoot", "extraModelRoot"] as const).filter(key => localFolder(old[key])).map(key => [key, path.resolve(old[key]!)]));
    if (Object.keys(kept).length) writeStorage(kept, env);
  } catch { /* none chosen there */ }
}

/** The one answer to "where do the models live", read fresh each time so a choice counts without a restart:
 *  COMFYFIELD_MODEL_ROOT (the person's own setting) > the first setup's choice (storage.json) > the default. */
export function modelRoot(env: NodeJS.ProcessEnv = process.env): string {
  const forced = env.COMFYFIELD_MODEL_ROOT?.trim();
  return forced ? path.resolve(forced) : storedModelRoot(env) ?? defaultModelRoot(env);
}

/** Whether the models folder is the person's own setting, which the first setup never overrides. */
export const modelRootForced = (env: NodeJS.ProcessEnv = process.env): boolean => !!env.COMFYFIELD_MODEL_ROOT?.trim();

/** The engine: uv, Python and one folder per engine version under runtimes/. Kept apart from the app (an app
 *  update leaves it alone) and from the models (an engine update never touches them). */
export function engineRoot(env: NodeJS.ProcessEnv = process.env): string {
  return enginePlace(env).engineRoot ?? defaultEngineRoot(env);
}

const defaultEngineRoot = (env: NodeJS.ProcessEnv) => path.resolve(env.COMFYFIELD_ENGINE_ROOT?.trim() || path.join(homeDir(env), "engine"));

/** Where a first setup put the engine when that is not the usual place, the port it answers on when 8188 was taken,
 *  and model folders of the person's ComfyUI it reads too. Kept in the usual engine folder (shared across app
 *  versions); desktop/main.mjs reads engineRoot from it. */
export type EnginePlace = {engineRoot?: string; port?: number; reads?: Record<string, string[]>};

/** A folder on this computer's own drives by its form: an absolute path, never a network or device path, one line.
 *  Folders another program names (a ComfyUI, place.json) count only when they pass. */
export const localFolder = (value: unknown): value is string => typeof value === "string" && !/[\x00-\x1f\x7f\u0085\u2028\u2029]/.test(value)
  && (process.platform === "win32" ? /^[a-z]:[\\/]/i : /^\/(?!\/)/).test(value);

const localReads = (reads: unknown) => Object.fromEntries(Object.entries(reads && typeof reads === "object" ? reads : {})
  .map(([key, list]) => [key, Array.isArray(list) ? list.filter(localFolder) : []] as const).filter(([, list]) => list.length));

export function enginePlace(env: NodeJS.ProcessEnv = process.env): EnginePlace {
  try {
    const stored = JSON.parse(readFileSync(path.join(defaultEngineRoot(env), "place.json"), "utf8")) as EnginePlace;
    return {...stored, reads: localReads(stored.reads), engineRoot: localFolder(stored.engineRoot) ? path.resolve(stored.engineRoot) : undefined};
  } catch { return {}; }
}

/** Written only while no engine is installed: an installation keeps its place. */
export function storeEnginePlace(place: EnginePlace, env: NodeJS.ProcessEnv = process.env) {
  const file = path.join(defaultEngineRoot(env), "place.json");
  mkdirSync(path.dirname(file), {recursive: true});
  writeFileSync(file, `${JSON.stringify(place, null, 2)}\n`);
}

/** ffmpeg and ffprobe shipped with the desktop app (scripts/desktop-media-tools.mjs); absent in a checkout. */
export const mediaToolsDir = (): string => fileURLToPath(new URL("../media-tools", import.meta.url));
