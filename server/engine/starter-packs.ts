// Starter packs at the first setup (masterplan step 5.3): the choices this computer gets (the catalog's `starter`
// packs for its tier; "Later" is choosing none), how much each still has to download, which drives can hold the
// files and which one is suggested, and the order in which the first setup downloads the packs' tools
// (first-setup.ts). Reads only; the one write is chooseDrive, which saves the folder through server/paths.ts.
import {accessSync, constants, existsSync, mkdirSync, readdirSync, statSync} from "node:fs";
import {readdir, stat} from "node:fs/promises";
import path from "node:path";
import type {CapabilityBundle, Requirement, WorkerInventory} from "../../src/capabilities/types";
import {fileState} from "../model-files";
import {termsOf, type ModelTerms} from "../../src/capabilities/model-terms";
import H3_TEXT_ENCODERS from "../../native-workflows/h3-text-encoders.json";
import {FOLDER_FALLBACK, installPlan, keptBytes, toolNodes} from "../model-install";
import {slimBytes, slimFiles, slimName} from "../slim-build";
import {defaultModelRoot, engineRoot, extraModelRoot, modelRoot, modelRootForced, storedModelRoot, storeExtraModelRoot, storeModelRoot} from "../paths";
import {byRoom, driveOf, fitsOn, type Drive, type Gpu} from "./hardware";
import type {ModelCatalog} from "./manifest";

/** The pack whose lead tool (text to picture) the dialog opens when the setup reaches it. */
export const PICTURES_PACK = "pictures";
type Sizes = Record<string, {bytes: number}>;

/** One place in the download queue: candidates, best first; the first whose files can all be fetched is taken.
 *  `opens`: the picture tool the dialog opens. */
export type QueueSlot = {candidates: string[]; opens?: boolean};

/** The chosen packs plus the packs they bring (`with`), in catalog order, each once. Unknown ids are dropped. */
export function expandPacks(ids: string[], catalog: ModelCatalog): string[] {
  const wanted = new Set<string>();
  const add = (id: string) => {
    const pack = catalog.packs.find(found => found.id === id);
    if (!pack || wanted.has(id)) return;
    wanted.add(id);
    pack.with?.forEach(add);
  };
  ids.forEach(add);
  return catalog.packs.map(pack => pack.id).filter(id => wanted.has(id));
}

/** A pack's lead tool for this tier, then the leads of the smaller tiers (they fit too), each once. */
export function leadCandidates(packId: string, tier: string, catalog: ModelCatalog): string[] {
  const workflows = catalog.packs.find(pack => pack.id === packId)?.workflows as Record<string, string[] | undefined> | undefined;
  const tiers = catalog.tiers.map(found => found.id as string);
  return [...new Set(tiers.slice(Math.max(0, tiers.indexOf(tier))).map(id => workflows?.[id]?.[0]).filter((id): id is string => !!id))];
}

/** The download order for the chosen packs on this tier: per pack its lead tool (with fallbacks), then its other tools. */
export function packQueue(tier: string, packIds: string[], catalog: ModelCatalog): QueueSlot[] {
  const slots: QueueSlot[] = [];
  for (const id of expandPacks(packIds, catalog)) {
    const workflows = (catalog.packs.find(pack => pack.id === id)?.workflows as Record<string, string[] | undefined>)[tier];
    if (!workflows) continue;
    slots.push({candidates: leadCandidates(id, tier, catalog), ...(id === PICTURES_PACK ? {opens: true} : {})});
    for (const workflow of workflows.slice(1)) slots.push({candidates: [workflow]});
  }
  return slots;
}

/** Whether the Film Studio's film model renders on a card of this tier (engine/model-catalog.json `film`). */
export const filmFits = (tier: string, catalog: ModelCatalog) => !!catalog.tiers.find(found => found.id === tier)?.film;

/** The tool a slot gets: none when an earlier slot already took one of its candidates, otherwise the first usable. */
export function pickSlot(slot: QueueSlot, taken: Set<string>, usable: (id: string) => boolean): string | undefined {
  if (slot.candidates.some(id => taken.has(id))) return undefined;
  return slot.candidates.find(usable);
}

const bundleOf = (id: string, bundles: CapabilityBundle[]) => bundles.find(found => found.manifest.id === id);
/** The model files a tool's local route needs. */
export const modelNeeds = (bundle: CapabilityBundle): Requirement[] =>
  bundle.manifest.routes.find(route => route.execution === "local_comfy")?.requirements.filter(need => need.kind === "model") ?? [];

/** ComfyUI's old names of the same folders: it reads both, and earlier versions of the app saved there. */
const OLD_FOLDERS: Record<string, string> = {diffusion_models: "unet", unet_gguf: "unet", text_encoders: "clip"};

/** Whether a model file is already in the models folder (in its folder, or where a node pack would look for it).
 *  With its size known, a stub or cut-off file under its name does not count (model-files.ts). */
export function onDisk(root: string, need: Requirement, bytes?: number): boolean {
  const location = need.location ?? "";
  return [location, FOLDER_FALLBACK[location], OLD_FOLDERS[location]].filter((folder): folder is string => !!folder).some(folder => { const file = path.join(root, folder, need.name); return bytes ? fileState(file, bytes) === "usable" : existsSync(file); });
}

type Needed = {name: string; bytes: number; keeps?: number};
/** The tools a choice fetches and what they still need, each file once. `needs` answers for one tool: what it still
 *  lacks, or undefined when something it lacks has no download (the setup skips that tool too). */
export function planQueue<Item extends Needed>(tier: string, packs: string[], catalog: ModelCatalog, needs: (id: string) => Item[] | undefined) {
  const taken = new Set<string>(), items = new Map<string, Item>();
  let first = 0;
  for (const slot of packQueue(tier, packs, catalog)) {
    const id = pickSlot(slot, taken, found => !!needs(found));
    if (!id) continue;
    taken.add(id);
    for (const item of needs(id)!) items.set(item.name, item);
    if (taken.size === 1) first = [...items.values()].reduce((sum, item) => sum + item.bytes, 0);
  }
  return {tools: [...taken], items: [...items.values()], bytes: [...items.values()].reduce((sum, item) => sum + item.bytes, 0), first};
}

/** What a tool still downloads before there is a ComfyUI to ask: the install plan itself, against the files on disk. */
type ToolPlan = (bundle: CapabilityBundle, inventory: WorkerInventory) => {items: Needed[]; manual: string[]};

/** The tools the setup will fetch for a choice and what they still download: the files not on disk yet, each counted
 *  once. A tool with a missing file that has no download address is skipped, as the setup skips it. */
export function offerPlan(input: {tier: string; packs: string[]; catalog: ModelCatalog; bundles: CapabilityBundle[]; sizes: Sizes; root: string; has?: (root: string, need: Requirement, bytes?: number) => boolean; plan?: ToolPlan}) {
  const {tier, packs, catalog, bundles, sizes, root, has = onDisk, plan = installPlan} = input, slim = slimFiles();
  /* The names a file may have here: its own, its smaller copy, another H3 text encoder. */
  const files = (bundle: CapabilityBundle) => modelNeeds(bundle).flatMap(need => {
    const small = slim[need.name], names = H3_TEXT_ENCODERS.order.includes(need.name) ? H3_TEXT_ENCODERS.order : [need.name];
    return [...names.map(name => ({need: {...need, name}, bytes: sizes[name]?.bytes})), ...(small ? [{need: {...need, name: slimName(need.name, small)}, bytes: slimBytes(small)}] : [])];
  }).filter(file => has(root, file.need, file.bytes)).map(file => `${file.need.location}/${file.need.name}`);
  return planQueue(tier, packs, catalog, id => {
    const bundle = bundleOf(id, bundles), found = bundle && plan(bundle, {online: true, nodes: toolNodes(bundle), models: files(bundle), credentials: []});
    return found && !found.manual.length ? found.items : undefined;
  });
}
export const offerBytes = (input: Parameters<typeof offerPlan>[0]) => offerPlan(input).bytes;

/** Any real file in the models folder (ComfyUI's empty "put_..._here" markers do not count). */
export function hasModelFiles(root: string, depth = 3): boolean {
  let seen = 0;
  const walk = (folder: string, left: number): boolean => {
    let entries: import("node:fs").Dirent[];
    try { entries = readdirSync(folder, {withFileTypes: true}); } catch { return false; }
    for (const entry of entries) {
      if (++seen > 5000) return true; // a folder this full is somebody's model collection
      const file = path.join(folder, entry.name);
      if (entry.isFile()) { try { if (statSync(file).size >= 1024 ** 2) return true; } catch { /* gone */ } }
      else if (entry.isDirectory() && left > 0 && walk(file, left - 1)) return true;
    }
    return false;
  };
  return walk(root, depth);
}

/** Async version of hasModelFiles so route handlers do not block the event loop. */
export async function hasModelFilesAsync(root: string, depth = 3): Promise<boolean> {
  let seen = 0;
  const walk = async (folder: string, left: number): Promise<boolean> => {
    let entries: import("node:fs").Dirent[];
    try { entries = await readdir(folder, {withFileTypes: true}); } catch { return false; }
    for (const entry of entries) {
      if (++seen > 5000) return true; // a folder this full is somebody's model collection
      const file = path.join(folder, entry.name);
      if (entry.isFile()) { try { if ((await stat(file)).size >= 1024 ** 2) return true; } catch { /* gone */ } }
      else if (entry.isDirectory() && left > 0 && await walk(file, left - 1)) return true;
    }
    return false;
  };
  return walk(root, depth);
}

/** The models folder on a drive: the default folder when it lives there, otherwise CreativeField\models at its root. */
export function folderOn(drive: Drive, drives: Drive[], fallback = defaultModelRoot()): string {
  return driveOf(fallback, drives)?.path === drive.path ? fallback : path.join(drive.path, "CreativeField", "models");
}

/** The engine's drive when the files fit there with 5 GB to spare, otherwise the drive with the most free space. */
export function suggestDrive(drives: Drive[], bytes: number, engineDir = engineRoot()): Drive | null {
  const home = driveOf(engineDir, drives);
  const fast = [...drives].sort(byRoom).find(found => !found.slow && fitsOn(found, bytes));
  if (home && fitsOn(home, bytes) && !(home.slow && fast)) return home;
  return fast ?? [...drives].sort(byRoom)[0] ?? null;
}

/** `first`: what has to arrive before the first tool works; the rest follows while the person works. */
export type StarterOffer = {id: string; title: string; summary: string; with: string[]; bytes: number; first: number;
  /** What stays once files needed only to make a smaller copy are gone. */ stays: number; /** Where a maker does not license what it brings. */ terms: ModelTerms[]};
/** The starter packs of this tier with what each still downloads, the recommended (smallest) one first. A pack is offered only
 *  when at least one of its own tools can be fetched: Video that brings only Pictures is not Video. */
export function packOffers(tier: string, catalog: ModelCatalog, plan: (packs: string[]) => {tools: string[]; items: Needed[]; bytes: number; first: number}, /** The setup would add the editor: none is there yet. */ addsFilm = true): (StarterOffer & {files: number})[] {
  if (tier === "C") return [];
  return [...catalog.packs].sort((a, b) => Number(!!b.recommended) - Number(!!a.recommended)).flatMap(pack => {
    const own = (pack.workflows as Record<string, string[] | undefined>)[tier];
    if (!pack.starter || !own) return [];
    const {tools, items, bytes, first} = plan([pack.id]);
    const mine = new Set([...own, ...leadCandidates(pack.id, tier, catalog)]);
    if (!tools.some(id => mine.has(id))) return [];
    const brings = expandPacks([pack.id], catalog).filter(id => id !== pack.id).map(id => catalog.packs.find(found => found.id === id)!.title);
    const summary = addsFilm && filmFits(tier, catalog) ? `${pack.summary} Film Studio is added too.` : pack.summary;
    return [{id: pack.id, title: pack.title, summary, with: brings, bytes, first, stays: keptBytes(items), terms: termsOf(items.map(item => item.name)), files: items.length}];
  });
}
export type StarterView = {
  gpu: Pick<Gpu, "vendor" | "name" | "vramGb"> | null;
  offers: StarterOffer[];
  drives: Drive[];
  /** Where the files go: the chosen or suggested drive while the choice is open, else the models folder's drive. */
  drive: string | null;
  /** The drive for new files can still be picked: first setup, no folder of the person's own, no engine yet. */
  choosable: boolean;
  /** Models are already there and are used: a ComfyUI of the person's, or files in the models folder. */
  found?: "comfy" | "files";
  /** A drive the found ComfyUI does not read, where CreativeField can set up its own engine instead. */
  own?: {drive: Drive; engineBytes: number};
};

export function starterView(input: {gpus: Gpu[]; drives: Drive[]; tier: string; catalog: ModelCatalog; bundles: CapabilityBundle[]; sizes: Sizes; engineInstalled: boolean; root?: string; plan?: ToolPlan; hasFiles?: boolean}): StarterView {
  const {gpus, drives, tier, catalog, bundles, sizes, engineInstalled, root = modelRoot(), plan, hasFiles} = input;
  const best = [...gpus].sort((a, b) => b.vramGb - a.vramGb)[0];
  const offers: StarterOffer[] = packOffers(tier, catalog, packs => offerPlan({tier, packs, catalog, bundles, sizes, root, plan})).map(({files: _files, ...offer}) => offer);
  const files = hasFiles ?? hasModelFiles(root);
  const choosable = !modelRootForced() && !engineInstalled;
  /* The folder picked before; with files already there, their drive is preferred over the engine's. */
  const stored = extraModelRoot() ?? (files ? undefined : storedModelRoot());
  /* For the recommended pick, the smallest: asked for the largest, a slow drive with more room won over a fast one
     that takes what the person gets (2026-12-27). A bigger pick moves on in StarterChoice.tsx. */
  const suggested = () => suggestDrive(drives, offers[0]?.bytes ?? 0, files ? root : undefined);
  const drive = !choosable ? driveOf(root, drives) : stored ? driveOf(stored, drives) ?? suggested() : suggested();
  return {gpu: best ? {vendor: best.vendor, name: best.name, vramGb: best.vramGb} : null, offers, drives, drive: drive?.path ?? null, choosable, ...(files ? {found: "files" as const} : {})};
}

/** Saves the picked drive's models folder (paths.ts storage.json) after checking CreativeField can write there.
 *  With files already in the models folder they stay, and another drive becomes a second folder for new files. */
export function chooseDrive(drivePath: string, drives: Drive[], hasFiles = hasModelFiles(modelRoot())): string {
  const drive = drives.find(found => found.path.toLowerCase() === drivePath.trim().toLowerCase());
  if (!drive) throw new Error("That drive was not found. Choose another drive.");
  if (hasFiles && driveOf(modelRoot(), drives)?.path === drive.path) { storeExtraModelRoot(undefined); return modelRoot(); }
  const folder = folderOn(drive, drives);
  try { mkdirSync(folder, {recursive: true}); accessSync(folder, constants.W_OK); }
  catch { throw new Error("CreativeField cannot save files on that drive. Choose another drive."); }
  if (hasFiles) storeExtraModelRoot(folder); else storeModelRoot(folder);
  return folder;
}
