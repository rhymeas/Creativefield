// CreativeField's own ComfyUI node packs (part grid, LaMa remove, detail pass, H3 engine, NAG, P&P refine, OpenJutsu
// roles). They ship inside the app under scripts/<pack> and are listed in engine/engine-manifest.json `ownNodes`;
// nobody copies them by hand.
//
// Placing one: copy its files (no tests, caches or acceptance kits) into custom_nodes/<name>.new.disabled, write a stamp
// (.creativefield-pack.json: the SHA-256 of the shipped files), then swap it in for the old folder (moved aside first).
//   absent                      -> placed
//   stamped, same files         -> current (nothing copied)
//   stamped, files changed      -> placed  (an app update brought new pack files)
//   unstamped folder            -> placed only when `replaceUnstamped` (engine install, a tool's Install); kept
//                                  otherwise, because it is a hand copy in the person's own ComfyUI
//   link or junction            -> kept: a developer linked it on purpose; deleting through it would delete the source
// Where: the engine install (install.ts, before its requirements step), a tool's Install on a connected ComfyUI
// (model-install.ts installNodePack), and every app start for the engine's runtimes and for packs the app placed
// before (syncOwnPacks, called from engine/routes.ts). A tool's Install remembers the custom_nodes folder it placed a
// pack in (rememberPackFolder), so a ComfyUI the app never installed itself also gets the pack's updates.
import {execFile} from "node:child_process";
import {createHash} from "node:crypto";
import {existsSync, lstatSync, readdirSync, readFileSync} from "node:fs";
import {cp, mkdir, rename, writeFile} from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {promisify} from "node:util";
import {loadEngineManifest, type EngineManifest} from "./manifest";
import {localFolder, localWord, engineRoot, homePath} from "../paths";
import {removeTree} from "../../scripts/remove-folder.mjs";

export type OwnPack = EngineManifest["ownNodes"][number];
export type PlaceResult = "placed" | "current" | "kept";
export const STAMP_FILE = ".creativefield-pack.json";
/** `requirements`: the hash of the requirements.txt installed into this ComfyUI's Python, set only after that install
    succeeded (noteRequirementsInstalled). A copy placed where no Python was known keeps the older hash, so the next
    Install still installs them (seen 2026-12-13: an app-start update marked bitsandbytes as installed; it was not). */
export type Stamp = {pack: string; source: string; sha256: string; requirements?: string; cudaRuntime?: string};

/** The app's own folder (scripts/ lives there in a checkout and in the installed app). */
export const appRoot = () => fileURLToPath(new URL("../../", import.meta.url));

/** The own packs this app version ships; empty when the manifest cannot be read. */
export function ownPacks(): OwnPack[] {
  try { return loadEngineManifest().ownNodes; } catch { return []; }
}

/** The own pack that registers this node class, if any. */
export const ownPackProviding = (nodeClass: string, packs = ownPacks()) => packs.find(pack => pack.provides.includes(nodeClass));

/** The own pack that registers this model folder (sams, inpaint), if any. */
export const ownPackFolder = (folder: string, packs = ownPacks()) => packs.find(pack => pack.folders?.includes(folder));

export const SKIP = (name: string) => name === "__pycache__" || name === "acceptance" || name.endsWith(".pyc") || /^test_.*\.py$/.test(name) || name === STAMP_FILE;

/** The files a pack ships, relative and sorted ("/" separated). */
export function packFiles(source: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
      if (SKIP(entry.name)) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), rel);
      else if (entry.isFile()) out.push(rel);
    }
  };
  walk(source, "");
  return out.sort();
}

/** SHA-256 over the shipped files' names and contents; line endings normalised, so a checkout with CRLF and the
    installed app agree. */
export function packHash(source: string): string {
  const hash = createHash("sha256");
  for (const rel of packFiles(source)) {
    const bytes = readFileSync(path.join(source, rel));
    hash.update(rel).update("\0").update(/\.(py|json|txt|md)$/.test(rel) ? bytes.toString("utf8").replace(/\r\n/g, "\n") : bytes).update("\0");
  }
  return hash.digest("hex");
}

export const requirementsText = (folder: string) => { try { return readFileSync(path.join(folder, "requirements.txt"), "utf8").replace(/\r\n/g, "\n").trim(); } catch { return undefined; } };
export const textHash = (text: string) => createHash("sha256").update(text).digest("hex");

/** Records in the pack's stamp that its requirements.txt (`file`, inside the placed pack) is installed. */
export async function noteRequirementsInstalled(file: string) {
  const target = path.dirname(file), stamp = readStamp(target), text = requirementsText(target);
  if (!stamp || !text) return;
  await writeFile(path.join(target, STAMP_FILE), `${JSON.stringify({...stamp, requirements: textHash(text)} satisfies Stamp, null, 2)}\n`);
}

export function readStamp(target: string): Stamp | undefined {
  try { const stamp = JSON.parse(readFileSync(path.join(target, STAMP_FILE), "utf8")) as Stamp; return typeof stamp?.sha256 === "string" ? stamp : undefined; }
  catch { return undefined; }
}

export const isLink = (target: string) => { try { return lstatSync(target).isSymbolicLink(); } catch { return false; } };

/** Deletes a folder, retrying while Windows (virus scanner, a running ComfyUI's cache) holds a file in it. */
export async function removeFolder(folder: string) { await removeTree(folder, {maxRetries: 10, retryDelay: 500}); }

async function renameWhenFree(from: string, to: string) {
  for (let attempt = 0; ; attempt++) {
    try { await rename(from, to); return; }
    catch (error) {
      if (attempt >= 20 || !["EPERM", "EBUSY", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
}

/** Puts a finished folder in the place of the old one. The old one is moved to `aside` first and deleted afterwards,
    unless `keep` says it is somebody's own copy. When the last step fails, the old one goes back. */
export async function swapFolder(fresh: string, target: string, aside: string, log: (line: string) => void = () => undefined, keep = false) {
  const name = path.basename(target), had = existsSync(target);
  if (!keep) await removeFolder(aside).catch(() => undefined);
  if (had) {
    try { await renameWhenFree(target, aside); }
    catch (error) {
      await removeFolder(fresh).catch(() => undefined);
      throw new Error(`${name} is in use by a running program, so it was left as it is; it is updated at the next start. (${(error as NodeJS.ErrnoException).code ?? (error as Error).message})`);
    }
  }
  try { await renameWhenFree(fresh, target); }
  catch (error) { if (had) await renameWhenFree(aside, target).catch(() => undefined); throw error; }
  if (had && !keep) await removeFolder(aside).catch(error => log(`${name}: the old copy stays in ${aside} for now (${(error as Error).message})`));
}

export type PlaceOptions = {root?: string; log?: (line: string) => void; replaceUnstamped?: boolean};

/** Puts one own pack into `customNodes`. Says whether its requirements must be installed (`requirements`). */
export async function placeOwnPack(pack: OwnPack, customNodes: string, {root = appRoot(), log = () => undefined, replaceUnstamped = false}: PlaceOptions = {}):
  Promise<{result: PlaceResult; requirements?: string}> {
  const source = path.join(root, pack.path), target = path.join(customNodes, pack.name);
  if (!existsSync(path.join(source, "__init__.py"))) throw new Error(`The app is missing its ${pack.name} add-on (${pack.path}). Reinstall CreativeField.`);
  if (isLink(target)) { log(`own pack ${pack.name}: linked by hand, left as it is`); return {result: "kept"}; }
  const sha256 = packHash(source), stamp = existsSync(target) ? readStamp(target) : undefined;
  const requirements = requirementsText(source);
  const pending = () => requirements && stamp?.requirements !== textHash(requirements) ? path.join(target, "requirements.txt") : undefined;
  if (stamp?.sha256 === sha256 && stamp.cudaRuntime === pack.cudaRuntime) return {result: "current", requirements: pending()};
  if (existsSync(target) && !stamp && !replaceUnstamped) { log(`own pack ${pack.name}: a copy not placed by the app, left as it is`); return {result: "kept"}; }
  /* ComfyUI skips folders ending in .disabled: a swap that stops half way never leaves a second copy it would load.
     The old folder is moved aside first (a move fails whole while a running ComfyUI or helper holds it), never
     emptied in place. */
  const fresh = `${target}.new.disabled`, aside = `${target}.old.disabled`;
  await removeFolder(fresh);
  await mkdir(fresh, {recursive: true});
  for (const rel of packFiles(source)) await cp(path.join(source, rel), path.join(fresh, rel), {force: true});
  await writeFile(path.join(fresh, STAMP_FILE), `${JSON.stringify({pack: pack.name, source: pack.path, sha256, cudaRuntime: pack.cudaRuntime, ...(stamp?.requirements ? {requirements: stamp.requirements} : {})} satisfies Stamp, null, 2)}\n`);
  await swapFolder(fresh, target, aside, log);
  log(`own pack ${pack.name}: ${stamp ? "updated" : "placed"}`);
  /* Requirements only when they are new, changed or never installed: an update that touched only code installs nothing. */
  return {result: "placed", requirements: pending()};
}

/** Places every pack in `packs`; returns the requirements files that still need installing. */
export async function placeOwnPacks(packs: OwnPack[], customNodes: string, options: PlaceOptions = {}) {
  const requirements: string[] = [], placed: string[] = [];
  for (const pack of packs) {
    const outcome = await placeOwnPack(pack, customNodes, options);
    if (outcome.result === "placed") placed.push(pack.name);
    if (outcome.requirements) requirements.push(outcome.requirements);
  }
  return {placed, requirements};
}

const run = promisify(execFile);

/** Installs requirements files with the Python of a ComfyUI: uv for CreativeField's engine (its venv has no pip),
    pip for any other ComfyUI. */
export async function installRequirements(files: string[], python: {python: string; uv?: string; env?: NodeJS.ProcessEnv; constraints?: string}, isolated?: {target: string; pin: string}) {
  if (!files.length && !isolated) return;
  const args = isolated ? ["--target", isolated.target, "--only-binary", ":all:", "--no-deps", isolated.pin] : files.flatMap(file => ["-r", file]);
  if (python.uv) await run(python.uv, ["pip", "install", "--python", python.python, ...args, ...(python.constraints && existsSync(python.constraints) ? ["-c", python.constraints] : [])], {env: python.env ?? process.env, timeout: 20 * 60_000, maxBuffer: 1 << 26, windowsHide: true});
  else {
    /* A venv made with uv has no pip (the HyperFlow worker's ComfyUI-H3 venv): uv installs into it instead. */
    const pip = await run(python.python, ["-s", "-m", "pip", "--version"], {timeout: 60_000, windowsHide: true}).then(() => true, () => false);
    if (pip) await run(python.python, ["-s", "-m", "pip", "install", ...args], {timeout: 20 * 60_000, maxBuffer: 1 << 26, windowsHide: true});
    else {
      const appUv = path.join(engineRoot(), "tools", process.platform === "win32" ? "uv.exe" : "uv");
      await run(existsSync(appUv) ? appUv : "uv", ["pip", "install", "--python", python.python, ...args], {timeout: 20 * 60_000, maxBuffer: 1 << 26, windowsHide: true})
        .catch(error => { throw new Error((error as NodeJS.ErrnoException).code === "ENOENT" ? `This ComfyUI's Python has neither pip nor uv to install packages with (${python.python}).` : (error as Error).message); });
    }
  }
}

export type SyncTarget = {customNodes: string; python?: {python: string; uv?: string; env?: NodeJS.ProcessEnv; constraints?: string};
  /** The engine's own runtimes get every pack; a person's own ComfyUI only gets updates of packs the app placed. */
  engine: boolean};

const folderQueues = new Map<string, Promise<unknown>>();
export const folderKey = (customNodes: string) => path.resolve(customNodes).toLowerCase();
/** One placement at a time per custom_nodes folder: two would meet in `<name>.new.disabled`. Not to be nested. */
export function inPackFolder<T>(customNodes: string, work: () => Promise<T>): Promise<T> {
  const key = folderKey(customNodes), result = (folderQueues.get(key) ?? Promise.resolve()).then(work);
  const settled: Promise<void> = result.then(() => undefined, () => undefined)
    .then(() => { if (folderQueues.get(key) === settled) folderQueues.delete(key); });
  folderQueues.set(key, settled);
  return result;
}

/** At app start: brings the shipped own packs to every target. Never throws; says what it did in the log. */
export async function syncOwnPacks(targets: SyncTarget[], {packs = ownPacks(), root = appRoot(), log = () => undefined}: {packs?: OwnPack[]; root?: string; log?: (line: string) => void} = {}) {
  for (const target of targets) {
    if (!existsSync(target.customNodes)) continue;
    try {
      const chosen = target.engine ? packs : packs.filter(pack => pack.everywhere || readStamp(path.join(target.customNodes, pack.name)));
      const {placed, requirements} = await inPackFolder(target.customNodes, () => placeOwnPacks(chosen, target.customNodes, {root, log, replaceUnstamped: target.engine}));
      if (placed.length) log(`own packs in ${target.customNodes}: ${placed.join(", ")}; they load at the next ComfyUI start`);
      if (requirements.length && target.python) {
        await installRequirements(requirements, target.python);
        for (const file of requirements) await noteRequirementsInstalled(file);
      }
    } catch (error) { log(`own packs in ${target.customNodes}: ${(error as Error).message}`); }
  }
}

/* Folders a tool's Install placed an own pack in, with the Python that installs the pack's requirements there. */
type PackFolder = {customNodes: string; python?: string};
const packFoldersFile = () => homePath("own-pack-folders.json");

export function rememberedPackFolders(file = packFoldersFile()): PackFolder[] {
  try {
    const list = JSON.parse(readFileSync(file, "utf8")) as unknown;
    /* Only this computer's disks: an older list may name a network share, for the folder or for its Python. */
    return Array.isArray(list) ? list.filter((entry): entry is PackFolder => localFolder(entry?.customNodes))
      .map(entry => !entry.python || localWord(entry.python) ? entry : {customNodes: entry.customNodes}) : [];
  } catch { return []; }
}

export async function rememberPackFolder(customNodes: string, python: string | undefined, file = packFoldersFile()) {
  const key = path.resolve(customNodes).toLowerCase();
  const list = rememberedPackFolders(file).filter(entry => path.resolve(entry.customNodes).toLowerCase() !== key);
  list.push({customNodes: path.resolve(customNodes), ...(python ? {python} : {})});
  await mkdir(path.dirname(file), {recursive: true});
  const part = `${file}.part`;
  await writeFile(part, JSON.stringify(list, null, 2));
  await rename(part, file);
}
