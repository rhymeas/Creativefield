// Starter packs at the first setup (masterplan step 5.3): the choices this computer gets (the catalog's `starter`
// packs for its tier; "Later" is choosing none), how much each still has to download, which drives can hold the
// files and which one is suggested, and the order in which the first setup downloads the packs' tools
// (first-setup.ts). Reads only; the one write is chooseDrive, which saves the folder through server/paths.ts.
import {accessSync, constants, existsSync, mkdirSync, readdirSync, statSync} from "node:fs";
import path from "node:path";
import type {CapabilityBundle, Requirement} from "../../src/capabilities/types";
import {FOLDER_FALLBACK} from "../model-install";
import {defaultModelRoot, engineRoot, modelRoot, modelRootForced, storedModelRoot, storeModelRoot} from "../paths";
import {driveOf, fitsOn, type Drive, type Gpu} from "./hardware";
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

/** The tool a slot gets: none when an earlier slot already took one of its candidates, otherwise the first usable. */
export function pickSlot(slot: QueueSlot, taken: Set<string>, usable: (id: string) => boolean): string | undefined {
  if (slot.candidates.some(id => taken.has(id))) return undefined;
  return slot.candidates.find(usable);
}

const bundleOf = (id: string, bundles: CapabilityBundle[]) => bundles.find(found => found.manifest.id === id);
/** The model files a tool's local route needs. */
export const modelNeeds = (bundle: CapabilityBundle): Requirement[] =>
  bundle.manifest.routes.find(route => route.execution === "local_comfy")?.requirements.filter(need => need.kind === "model") ?? [];

/** Whether a model file is already in the models folder (in its folder, or where a node pack would look for it). */
export function onDisk(root: string, need: Requirement): boolean {
  const location = need.location ?? "";
  return [location, FOLDER_FALLBACK[location]].filter((folder): folder is string => !!folder).some(folder => existsSync(path.join(root, folder, need.name)));
}

/** The tools the setup will fetch for a choice and what they still download: the files not on disk yet, each counted
 *  once. A tool with a missing file that has no download address is skipped, as the setup skips it. */
export function offerPlan(input: {tier: string; packs: string[]; catalog: ModelCatalog; bundles: CapabilityBundle[]; sizes: Sizes; root: string; has?: (root: string, need: Requirement) => boolean}) {
  const {tier, packs, catalog, bundles, sizes, root, has = onDisk} = input;
  const missing = (bundle: CapabilityBundle) => modelNeeds(bundle).filter(need => !has(root, need));
  const usable = (id: string) => { const bundle = bundleOf(id, bundles); return !!bundle && missing(bundle).every(need => !!sizes[need.name]); };
  const taken = new Set<string>(), names = new Set<string>();
  for (const slot of packQueue(tier, packs, catalog)) {
    const id = pickSlot(slot, taken, usable);
    if (!id) continue;
    taken.add(id);
    for (const need of missing(bundleOf(id, bundles)!)) names.add(need.name);
  }
  return {tools: [...taken], bytes: [...names].reduce((sum, name) => sum + (sizes[name]?.bytes ?? 0), 0)};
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

/** The models folder on a drive: the default folder when it lives there, otherwise CreativeField\models at its root. */
export function folderOn(drive: Drive, drives: Drive[], fallback = defaultModelRoot()): string {
  return driveOf(fallback, drives)?.path === drive.path ? fallback : path.join(drive.path, "CreativeField", "models");
}

/** The engine's drive when the files fit there with 5 GB to spare, otherwise the drive with the most free space. */
export function suggestDrive(drives: Drive[], bytes: number, engineDir = engineRoot()): Drive | null {
  const home = driveOf(engineDir, drives);
  if (home && fitsOn(home, bytes)) return home;
  return [...drives].sort((a, b) => b.freeGb - a.freeGb)[0] ?? null;
}

export type StarterOffer = {id: string; title: string; summary: string; with: string[]; bytes: number};
export type StarterView = {
  gpu: Pick<Gpu, "vendor" | "name" | "vramGb"> | null;
  offers: StarterOffer[];
  drives: Drive[];
  /** Where the files go: the chosen or suggested drive while the choice is open, else the models folder's drive. */
  drive: string | null;
  /** The drive can still be picked: first setup, no folder of the person's own, nothing installed or downloaded yet. */
  choosable: boolean;
};

export function starterView(input: {gpus: Gpu[]; drives: Drive[]; tier: string; catalog: ModelCatalog; bundles: CapabilityBundle[]; sizes: Sizes; engineInstalled: boolean; root?: string}): StarterView {
  const {gpus, drives, tier, catalog, bundles, sizes, engineInstalled, root = modelRoot()} = input;
  const best = [...gpus].sort((a, b) => b.vramGb - a.vramGb)[0];
  /* A pack is offered only when at least one of its own tools can be fetched: Video that brings only Pictures is not Video. */
  const offers = tier === "C" ? [] : catalog.packs.flatMap(pack => {
    const own = (pack.workflows as Record<string, string[] | undefined>)[tier];
    if (!pack.starter || !own) return [];
    const plan = offerPlan({tier, packs: [pack.id], catalog, bundles, sizes, root});
    const mine = new Set([...own, ...leadCandidates(pack.id, tier, catalog)]);
    if (!plan.tools.some(id => mine.has(id))) return [];
    const brings = expandPacks([pack.id], catalog).filter(id => id !== pack.id).map(id => catalog.packs.find(found => found.id === id)!.title);
    return [{id: pack.id, title: pack.title, summary: pack.summary, with: brings, bytes: plan.bytes}];
  });
  const choosable = !modelRootForced() && !engineInstalled && !hasModelFiles(root);
  const stored = storedModelRoot();
  const largest = Math.max(0, ...offers.map(offer => offer.bytes));
  const drive = !choosable ? driveOf(root, drives) : stored ? driveOf(stored, drives) ?? suggestDrive(drives, largest) : suggestDrive(drives, largest);
  return {gpu: best ? {vendor: best.vendor, name: best.name, vramGb: best.vramGb} : null, offers, drives, drive: drive?.path ?? null, choosable};
}

/** Saves the picked drive's models folder (paths.ts storage.json) after checking CreativeField can write there. */
export function chooseDrive(drivePath: string, drives: Drive[]): string {
  const drive = drives.find(found => found.path.toLowerCase() === drivePath.trim().toLowerCase());
  if (!drive) throw new Error("That drive was not found. Choose another drive.");
  const folder = folderOn(drive, drives);
  try { mkdirSync(folder, {recursive: true}); accessSync(folder, constants.W_OK); }
  catch { throw new Error("CreativeField cannot save files on that drive. Choose another drive."); }
  storeModelRoot(folder);
  return folder;
}
