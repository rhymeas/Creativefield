/* Where CreativeField keeps its own files (, rule 1 of the creativefield-architecture skill).
   The one place the server derives its home folder. Whoever starts the server (Start file, desktop shell,
   Railway) decides the folder and passes it as COMFYFIELD_HOME; scripts/app-paths.mjs holds that decision
   (dev checkout, portable folder, installed app with a folder per version). Unset, it is `.comfyfield`
   in the current folder, as it always was.

   Never join process.cwd() with ".comfyfield" elsewhere: an installed app's current folder is read-only.
   test/paths-guard.test.ts keeps it that way. */
import {mkdirSync, readFileSync, renameSync, writeFileSync} from "node:fs";
import path from "node:path";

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

export function storedModelRoot(env: NodeJS.ProcessEnv = process.env): string | undefined {
  try {
    const stored = (JSON.parse(readFileSync(storageFile(env), "utf8")) as {modelRoot?: unknown}).modelRoot;
    return typeof stored === "string" && path.isAbsolute(stored.trim()) ? path.resolve(stored.trim()) : undefined;
  } catch { return undefined; }
}

/** Saves the first setup's choice. It never moves files: callers offer it only before any model is there. */
export function storeModelRoot(folder: string, env: NodeJS.ProcessEnv = process.env) {
  const file = storageFile(env), part = `${file}.part`;
  mkdirSync(path.dirname(file), {recursive: true});
  writeFileSync(part, `${JSON.stringify({modelRoot: path.resolve(folder)}, null, 2)}\n`);
  renameSync(part, file);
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
  return path.resolve(env.COMFYFIELD_ENGINE_ROOT?.trim() || path.join(homeDir(env), "engine"));
}
