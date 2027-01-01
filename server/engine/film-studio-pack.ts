// The Film Studio's part of ComfyUI: H3 Editor by Igor LS (GPL-3.0) with CreativeField's additions, and the node packs
// its renders use. Pinned in engine/engine-manifest.json `filmStudio`, fetched from their own repositories (never
// shipped with the app), placed without git or a command line on Windows, Mac and Linux.
//
// Placing the editor:
//   fetch the pinned commit into <name>.new.disabled   (ComfyUI skips folders ending in .disabled)
//   -> scripts/h3-editor-cf/apply.py on that copy      (all or nothing: any mismatch throws, nothing was placed)
//   -> its Python packages, checked by importing them
//   -> stamp (.creativefield-pack.json: commit + hash of the additions) -> swapped in for the old folder
//   What is there      -> what happens
//   absent             -> placed
//   stamped, same      -> current (nothing fetched)
//   stamped, older     -> placed again (an app update changed the additions or the pin). The editor it replaces may have
//                         been changed by hand: it stays as <name>.previous.disabled, one copy, the newest. While a
//                         program holds a file of the copy there, the new one takes <name>.previous-2.disabled; the
//                         next update that can, removes the older. Both held: the update stops with a reason
//   unstamped          -> replaced by an Install or Update, and the old folder stays beside it as
//                         <name>.before-creativefield.disabled
//   link or junction   -> kept: a developer linked it on purpose
// Who calls it: the engine install (install.ts), every app start for the app's own engine (engine/routes.ts), and
// Film Studio's Install or Update (server/film-studio-install.ts through model-install.ts). Another ComfyUI is
// changed by that press, or by a setup that finds no editor there (engine/setup-film-studio.ts).
import {execFile} from "node:child_process";
import {createHash} from "node:crypto";
import {existsSync, readdirSync, readFileSync, statSync} from "node:fs";
import {mkdtemp, rename, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {promisify} from "node:util";
import {UTF8_PYTHON} from "../comfy-install";
import {fetchRepoAt} from "./install";
import {loadEngineManifest, type EngineManifest} from "./manifest";
import {appRoot, folderKey, inPackFolder, installRequirements, isLink, noteRequirementsInstalled, placeOwnPack, readStamp, removeFolder, requirementsText, SKIP, STAMP_FILE, swapFolder, textHash, type PlaceResult, type Stamp, type SyncTarget} from "./own-packs";
import {removeTree} from "../../scripts/remove-folder.mjs";

const run = promisify(execFile);
export type FilmStudioParts = NonNullable<EngineManifest["filmStudio"]>;
type Repo = FilmStudioParts["editor"];
type Python = NonNullable<SyncTarget["python"]>;

/** What this app version installs; undefined when the manifest cannot be read. */
export function filmStudioParts(): FilmStudioParts | undefined {
  try { return loadEngineManifest().filmStudio; } catch { return undefined; }
}

/** Everything apply.py reads. native-workflows counts as a whole: apply.py picks its workflows by their role. */
const INPUTS = ["scripts/h3-editor-cf", "scripts/h3-editor-theme.css", "src/ds/brand.json", "scripts/h3-editor-embed.js", "scripts/h3-editor-grade.js", "scripts/prompt-interpreter/interpreter.json", "native-workflows"];

/** The editor's stamp: the pinned commit and the additions of this app version, line endings normalised. */
export function editorHash(commit: string, root = appRoot()) {
  const hash = createHash("sha256").update(commit);
  const add = (relative: string) => {
    const full = path.join(root, relative);
    let entries;
    try { entries = readdirSync(full, {withFileTypes: true}); }
    catch { if (existsSync(full)) hash.update(relative).update("\0").update(readFileSync(full, "utf8").replace(/\r\n/g, "\n")).update("\0"); return; }
    for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : 1)) {
      if (SKIP(entry.name) || /^test[-_]/.test(entry.name) || entry.isFile() && !/\.(py|js|json)$/.test(entry.name)) continue;
      add(`${relative}/${entry.name}`);
    }
  };
  for (const input of INPUTS) add(input);
  return hash.digest("hex");
}

/* Reading native-workflows takes a third of a second and the page asks every few seconds: kept until an install runs.
   An app update restarts the server. */
const editorHashes = new Map<string, string>();
function keptEditorHash(commit: string, root: string) {
  const key = `${root}|${commit}`, hash = editorHashes.get(key) ?? editorHash(commit, root);
  editorHashes.set(key, hash);
  return hash;
}

export type EnsureOptions = {
  /** The Python of that ComfyUI. */ python: Python;
  root?: string; log?: (line: string) => void; signal?: AbortSignal;
  /** An Install the person asked for also replaces a copy the app did not place. */ replaceUnstamped?: boolean;
  /** Installs a requirements file; the engine install leaves it to its own packages step (`false`). */
  install?: ((files: string[], python: Python) => Promise<void>) | false;
  fetchRepo?: typeof fetchRepoAt; parts?: FilmStudioParts;
};

const lastLine = (error: unknown) => {
  const {stderr, message} = error as {stderr?: string; message: string};
  return (stderr || message).trim().split(/\r?\n/).pop() ?? message;
};
const python = (tool: Python, args: string[]) =>
  run(tool.python, ["-B", ...args], {env: {...tool.env ?? process.env, ...UTF8_PYTHON}, timeout: 5 * 60_000, maxBuffer: 1 << 26, windowsHide: true});

/** Folders in custom_nodes that hold the same pack: its folder name or its repository's name, in any case. */
function copiesOf(repo: Repo, customNodes: string, editor: boolean) {
  const names = new Set([repo.name.toLowerCase(), path.basename(repo.repo).toLowerCase()]);
  return readdirSync(customNodes).filter(name => !name.endsWith(".disabled") && (names.has(name.toLowerCase())
    /* The editor can also sit under a name of its own (ComfyUI Manager): two copies would fight over one address. */
    || editor && existsSync(path.join(customNodes, name, "editor_api.py")) && existsSync(path.join(customNodes, name, "editor", "editor.js"))));
}

const foreignOf = (copies: string[], customNodes: string) => copies.filter(name => !readStamp(path.join(customNodes, name)));
/** Whether an editor of any kind sits here: ours, the person's own or a linked one. */
export function hasFilmStudio(customNodes: string, parts = filmStudioParts()) {
  return !!parts && existsSync(customNodes) && copiesOf(parts.editor, customNodes, true).length > 0;
}
/** The custom_nodes folder of a ComfyUI's list that the Film Studio belongs in: the one that holds an editor, else the
    first. A second editor beside one in a later folder would fight with it over one address. */
export const filmStudioFolder = (folders: string[], parts = filmStudioParts()): string | undefined => folders.find(folder => hasFilmStudio(folder, parts)) ?? folders[0];
/** A node pack a person brought works as it is: placeRepo leaves it, also on an Install. */
const ownPackCopy = (foreign: string[], customNodes: string) => foreign.some(name => existsSync(path.join(customNodes, name, "__init__.py")));

async function placeRepo(repo: Repo, customNodes: string, sha256: string, options: EnsureOptions, prepare?: (folder: string) => Promise<void>): Promise<{result: PlaceResult; requirements?: string}> {
  const {log = () => undefined, install = installRequirements, fetchRepo = fetchRepoAt} = options;
  const signal = options.signal ?? new AbortController().signal;
  const copies = copiesOf(repo, customNodes, !!prepare);
  const target = path.join(customNodes, copies.find(name => name.toLowerCase() === repo.name.toLowerCase()) ?? repo.name);
  const stamp = existsSync(target) ? readStamp(target) : undefined;
  const wanted = (folder: string) => { const text = requirementsText(folder); return text && stamp?.requirements !== textHash(text) ? path.join(folder, "requirements.txt") : undefined; };
  if (isLink(target)) { log(`${repo.name}: linked by hand, left as it is`); return {result: "kept"}; }
  if (stamp?.sha256 === sha256) {
    const requirements = wanted(target);
    if (requirements && install) { await install([requirements], options.python); await noteRequirementsInstalled(requirements); return {result: "current"}; }
    return {result: "current", requirements};
  }
  /* Another copy, or one the app did not place. The node packs work as they are; the editor needs our additions. */
  const foreign = foreignOf(copies, customNodes);
  if (foreign.length && (!options.replaceUnstamped || !prepare && ownPackCopy(foreign, customNodes))) {
    log(`${repo.name}: a copy not placed by the app, left as it is`);
    return {result: "kept"};
  }
  const fresh = `${path.join(customNodes, repo.name)}.new.disabled`;
  const downloads = await mkdtemp(path.join(tmpdir(), "creativefield-pack-"));
  let requirements: string | undefined;
  const aside: [from: string, to: string][] = [];
  try {
    await removeFolder(fresh);
    try { await fetchRepo(repo.repo, repo.commit, fresh, downloads, signal, log); }
    catch (error) { throw new Error(`Could not download ${repo.name}: ${(error as Error).message}`); }
    if (!existsSync(path.join(fresh, "__init__.py"))) throw new Error(`The download of ${repo.name} is not complete. Try again.`);
    for (const extra of ["tests", ".github", "colab"]) await removeFolder(path.join(fresh, extra));
    await prepare?.(fresh);
    requirements = wanted(fresh);
    let installed = stamp?.requirements;
    if (requirements && install) { await install([requirements], options.python); installed = textHash(requirementsText(fresh)!); }
    if (prepare && install) await python(options.python, ["-c", "import imageio_ffmpeg, gguf"])
      .catch(error => { throw new Error(`The Film Studio's Python packages did not load: ${lastLine(error)}`); });
    signal.throwIfAborted();
    await writeFile(path.join(fresh, STAMP_FILE), `${JSON.stringify({pack: repo.name, source: `${repo.repo}@${repo.commit}`, sha256, ...(installed ? {requirements: installed} : {})} satisfies Stamp, null, 2)}\n`);
    /* Somebody's own copies are moved aside, not deleted. */
    for (const name of foreign) {
      const own = path.join(customNodes, name);
      if (own === target) continue;
      const to = asideFor(own);
      await rename(own, to);
      aside.push([own, to]);
    }
    const keep = existsSync(target) && !stamp;
    /* The stamp records no hashes of the placed files, so a change made by hand cannot be told: the editor always stays. */
    const slots = [`${target}.previous.disabled`, `${target}.previous-2.disabled`];
    const previous = prepare && stamp && existsSync(target) ? await freeSlot(slots) : undefined;
    await swapFolder(fresh, target, keep ? asideFor(target) : previous ?? `${target}.old.disabled`, log, keep || !!previous);
    if (previous) log(`${repo.name}: the earlier copy is kept in ${previous}`);
    if (previous === slots[0] && !await removedSoon(slots[1])) log(`${repo.name}: an older copy stays in ${slots[1]} for now`);
  } catch (error) {
    /* Nothing new took their place: they go back, so an editor still loads at the next ComfyUI start. */
    for (const [from, to] of aside) await rename(to, from).catch(() => log(`${repo.name}: your copy stays in ${to}`));
    await removeFolder(fresh).catch(() => undefined);
    throw error;
  } finally { await removeTree(downloads).catch(() => undefined); }
  log(`${repo.name}: ${stamp ? "updated" : "placed"}`);
  return {result: "placed", requirements: requirements && !install ? path.join(target, "requirements.txt") : undefined};
}

/** Removes an old copy with a few short tries; false while a program holds a file in it. removeFolder's long retries
    held the update, and with it the one install, for minutes. Links in it are removed, never followed. */
async function removedSoon(folder: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try { await removeTree(folder); return true; }
    catch { await new Promise(resolve => setTimeout(resolve, 300)); }
  }
  return false;
}

/** The first of these names that is free or can be freed. */
async function freeSlot(slots: string[]) {
  for (const slot of slots) if (await removedSoon(slot)) return slot;
  throw new Error("An earlier copy of the Film Studio is still in use, so it was not updated. Restart the computer, then try again.");
}

function asideFor(folder: string) {
  for (let count = 1; ; count++) {
    const name = `${folder}.before-creativefield${count > 1 ? `-${count}` : ""}.disabled`;
    if (!existsSync(name)) return name;
  }
}

/* The folders the Film Studio is being placed into right now, or waits to be. */
const placing = new Map<string, number>();
/** Whether the Film Studio is being placed into this folder; without one, into any. */
export const filmStudioPlacing = (customNodes?: string) => customNodes === undefined ? placing.size > 0 : placing.has(folderKey(customNodes));

/** Brings the whole Film Studio into one custom_nodes folder. Throws with a plain reason; what was there still works. */
export async function ensureFilmStudio(customNodes: string, options: EnsureOptions) {
  const key = folderKey(customNodes);
  editorHashes.clear();
  placing.set(key, (placing.get(key) ?? 0) + 1);
  try { return await inPackFolder(customNodes, () => placeFilmStudio(customNodes, options)); }
  finally {
    const left = placing.get(key)! - 1;
    if (left) placing.set(key, left); else placing.delete(key);
  }
}

async function placeFilmStudio(customNodes: string, options: EnsureOptions) {
  const parts = options.parts ?? filmStudioParts(), root = options.root ?? appRoot(), install = options.install ?? installRequirements;
  if (!parts) throw new Error("This app version does not say what the Film Studio needs. Reinstall CreativeField.");
  const placed: string[] = [], requirements: string[] = [];
  const took = (name: string, outcome: {result: PlaceResult; requirements?: string}) => {
    if (outcome.result === "placed") placed.push(name);
    if (outcome.requirements) requirements.push(outcome.requirements);
  };
  for (const pack of parts.packs) took(pack.name, await placeRepo(pack, customNodes, textHash(pack.commit), options));
  const own = loadEngineManifest().ownNodes.filter(pack => parts.own.includes(pack.name));
  for (const pack of own) {
    const outcome = await placeOwnPack(pack, customNodes, {root, log: options.log, replaceUnstamped: options.replaceUnstamped});
    if (outcome.requirements && install) { await install([outcome.requirements], options.python); await noteRequirementsInstalled(outcome.requirements); outcome.requirements = undefined; }
    took(pack.name, outcome);
  }
  /* The editor last: when it answers, everything it uses is there. */
  took(parts.editor.name, await placeRepo(parts.editor, customNodes, editorHash(parts.editor.commit, root), options, async folder => {
    try { await python(options.python, [path.join(root, "scripts", "h3-editor-cf", "apply.py"), folder]); }
    catch (error) {
      options.log?.(`apply.py: ${(error as {stderr?: string}).stderr ?? (error as Error).message}`);
      throw new Error("CreativeField's part of the Film Studio did not fit the editor it downloaded, so nothing was changed. Update CreativeField, then try again.");
    }
  }));
  return {placed, requirements};
}

/** Whether the Film Studio in this custom_nodes folder is what this app version places: the editor's stamp, and the
    stamps of the node packs the app placed. A linked editor is the developer's own; with no editor in this folder
    there is nothing an update could replace. */
export function filmStudioCurrent(customNodes: string, parts = filmStudioParts(), root = appRoot()) {
  if (!parts || !existsSync(customNodes)) return true;
  const stampOf = (name: string) => readStamp(path.join(customNodes, name))?.sha256;
  const editors = copiesOf(parts.editor, customNodes, true), wanted = keptEditorHash(parts.editor.commit, root);
  if (!editors.length || editors.some(name => isLink(path.join(customNodes, name)))) return true;
  return editors.some(name => stampOf(name) === wanted)
    && parts.packs.every(pack => {
      const copies = copiesOf(pack, customNodes, false);
      /* What placeRepo would keep, an update cannot change: it must not stay on offer. */
      return isLink(path.join(customNodes, copies.find(name => name.toLowerCase() === pack.name.toLowerCase()) ?? pack.name))
        || ownPackCopy(foreignOf(copies, customNodes), customNodes)
        || copies.every(name => (stampOf(name) ?? textHash(pack.commit)) === textHash(pack.commit));
    });
}

/** When the newest Film Studio files here were placed (their stamps): a ComfyUI started before that still runs the old
    ones. Undefined when the app placed none. */
export function filmStudioPlacedAt(customNodes: string, parts = filmStudioParts()) {
  if (!parts || !existsSync(customNodes)) return undefined;
  const names = [...copiesOf(parts.editor, customNodes, true), ...parts.packs.flatMap(pack => copiesOf(pack, customNodes, false))];
  const times = names.map(name => path.join(customNodes, name)).filter(folder => !isLink(folder))
    .flatMap(folder => statSync(path.join(folder, STAMP_FILE), {throwIfNoEntry: false})?.mtimeMs ?? []);
  return times.length ? Math.max(...times) : undefined;
}

/** At app start: the app's own engine gets this version's Film Studio; another ComfyUI waits for the person's press.
    Never throws: offline or in use, the copy there keeps working and the next start tries again. */
export async function syncFilmStudio(targets: SyncTarget[], options: Omit<EnsureOptions, "python"> = {}) {
  const {log = () => undefined} = options, parts = options.parts ?? filmStudioParts();
  if (!parts) return;
  for (const target of targets) {
    if (!target.python || !existsSync(target.python.python) || !existsSync(target.customNodes)) continue;
    if (!target.engine) continue;
    try {
      const {placed} = await ensureFilmStudio(target.customNodes, {...options, parts, python: target.python});
      if (placed.length) log(`Film Studio in ${target.customNodes}: ${placed.join(", ")}; loads at the next ComfyUI start`);
    } catch (error) { log(`Film Studio in ${target.customNodes}: ${(error as Error).message}`); }
  }
}
