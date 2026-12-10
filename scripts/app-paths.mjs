// Decides where a CreativeField installation keeps its files. Pure: no file access of its own,
// so the desktop shell, the Start file and tests share one answer.
//
//   custom     COMFYFIELD_HOME is set: the caller knows best (tests, Railway, an existing setup).
//   portable   a `portable` folder sits next to the app: everything stays inside it, nothing on the system.
//   installed  a packaged app without that folder: settings per minor version, so an update never
//              overwrites the previous version's settings and going back just works.
//   dev        a source checkout: `.comfyfield` in the project, as before.
//
// Layout (installed):
//   <appData>/CreativeField/<X.Y>/     settings, database, logs      -> home (per version)
//   <documents>/CreativeField Projects projects and media            -> storageRoot (shared)
//   <localData>/CreativeField-Engine   engine runtimes and models    -> engineRoot (shared, user may move it)

import path from "node:path";

export const APP_FOLDER = "CreativeField";

/** "0.4.9" -> "0.4": settings are kept per minor version. */
export function versionKey(version) {
  const match = /^(\d+)\.(\d+)/.exec(String(version ?? ""));
  if (!match) throw new Error(`Not a version: ${version}`);
  return `${Number(match[1])}.${Number(match[2])}`;
}

const order = (key) => key.split(".").map(Number);
export function compareVersionKeys(a, b) {
  const [a1, a2] = order(a), [b1, b2] = order(b);
  return a1 - b1 || a2 - b2;
}

/** The per-user base folder for settings on this system. */
export function settingsBase({ platform, env, homedir }) {
  if (platform === "win32") return path.join(env.APPDATA || path.join(homedir, "AppData", "Roaming"), APP_FOLDER);
  if (platform === "darwin") return path.join(homedir, "Library", "Application Support", APP_FOLDER);
  return path.join(env.XDG_CONFIG_HOME || path.join(homedir, ".config"), APP_FOLDER);
}

function sharedEngineRoot({ platform, env, homedir }) {
  if (platform === "win32") return path.join(env.LOCALAPPDATA || path.join(homedir, "AppData", "Local"), `${APP_FOLDER}-Engine`);
  if (platform === "darwin") return path.join(homedir, "Library", "Application Support", `${APP_FOLDER}-Engine`);
  return path.join(env.XDG_DATA_HOME || path.join(homedir, ".local", "share"), `${APP_FOLDER}-Engine`);
}

/**
 * @param {{appDir: string, version: string, packaged: boolean, platform: string,
 *          env: Record<string, string|undefined>, homedir: string, exists: (p: string) => boolean}} input
 *   appDir: the folder holding the app (next to the .exe / .app when packaged, the project root otherwise).
 */
export function resolveAppPaths(input) {
  const { appDir, version, packaged, env, exists } = input;
  const withRoots = (mode, home, storageRoot, engineRoot) => ({
    mode, home, version: versionKey(version),
    storageRoot: env.STORAGE_ROOT ? path.resolve(env.STORAGE_ROOT) : storageRoot,
    engineRoot,
    modelRoot: env.COMFYFIELD_MODEL_ROOT ? path.resolve(env.COMFYFIELD_MODEL_ROOT) : path.join(engineRoot, "models"),
  });
  if (env.COMFYFIELD_HOME) {
    const home = path.resolve(env.COMFYFIELD_HOME);
    return withRoots("custom", home, path.join(home, "storage"), home);
  }
  const portable = path.join(appDir, "portable");
  if (exists(portable)) return withRoots("portable", portable, path.join(portable, "projects"), path.join(portable, "engine"));
  if (packaged) {
    const base = settingsBase(input);
    return withRoots("installed", path.join(base, versionKey(version)),
      path.join(input.homedir, "Documents", `${APP_FOLDER} Projects`), sharedEngineRoot(input));
  }
  const home = path.join(appDir, ".comfyfield");
  return withRoots("dev", home, path.join(home, "storage"), home);
}

/**
 * The newest earlier version whose settings can be carried over, or undefined.
 * @param {string[]} folderNames names found in the settings base folder
 */
export function previousVersion(folderNames, version) {
  const current = versionKey(version);
  return folderNames
    .filter((name) => /^\d+\.\d+$/.test(name) && compareVersionKeys(name, current) < 0)
    .sort(compareVersionKeys)
    .at(-1);
}

/** Folders of a version home that are copied when the user carries settings over. Logs and scratch stay behind. */
export const CARRIED_OVER = ["app.env", "postgres", "comfy-install.json", "worker-tokens", "worker-commands.json", "engine.json"];
