/* Where a tool's files go for a ComfyUI that is already set up: into the folders that ComfyUI reads. When it reads
   models from several drives, the person may pick one of them; files never go where ComfyUI would not find them. */
import {createWriteStream, existsSync, realpathSync} from "node:fs";
import path from "node:path";
import {z} from "zod";
import {driveOf, scanHardware, type Drive} from "./engine/hardware";
import {runtimeOf} from "./engine/install";
import {enginePlace, engineRoot, extraModelRoot, localPath, modelRoot} from "./paths";
import {FOLDER_FALLBACK, type InstallItem} from "./model-install";

type Folders = {first: (key: string) => string | undefined; all: (key: string) => string[]};
export type InstallPlace = {drive: string | null; drives: Drive[]};

/** `drive` in a request body: only a drive of this computer, because looking at a network share signs in to it. */
export const driveField = z.string().min(1).max(260).refine(localPath).optional();

const foldersFor = (folders: Folders, location: string) => {
  const own = folders.all(location);
  return own.length ? own : folders.all(FOLDER_FALLBACK[location] ?? "");
};
const sameDrive = (folder: string, drive: string) => path.resolve(folder).toLowerCase().startsWith(drive.toLowerCase());
const rootOf = (folder: string) => path.parse(path.resolve(folder)).root;
const driveName = (drive: string) => drive.replace(/[\\/]+$/, "") || drive;

/** The folder as the disk knows it: links and junctions followed, also above a part that is not there yet. */
function realFolder(folder: string): string {
  const full = path.resolve(folder);
  try { return realpathSync.native(full); }
  catch { const above = path.dirname(full); return above === full ? full : path.join(realFolder(above), path.basename(full)); }
}
const plain = (folder: string) => realFolder(folder).toLowerCase();

/** Whether a folder was only lent to the app's engine ("use my models", paths.ts `reads`): read, never written or
 *  deleted from. Our own models folders never count, also when the person's ComfyUI lists them too. */
export function lentFolders(): (folder: string) => boolean {
  const lent = new Set(Object.values(enginePlace().reads ?? {}).flat().map(plain));
  const ours = [modelRoot(), extraModelRoot()].filter((root): root is string => !!root).map(plain);
  return folder => {
    if (!lent.size) return false;
    const real = plain(folder);
    return !ours.some(root => real === root || real.startsWith(root + path.sep)) && lent.has(real);
  };
}

/** For CreativeField's own engine: the folder lists without the lent folders, so no download, copy or drive offer may
 *  lead there. */
export function ownFolders<T extends Folders & {base?: string}>(folders: T): T {
  if (!folders.base || !runtimeOf(realFolder(engineRoot()), realFolder(folders.base))) return folders;
  const lent = lentFolders();
  const all = (key: string) => folders.all(key).filter(folder => !lent(folder));
  return {...folders, all, first: (key: string) => all(key)[0]};
}

/** The same lists without the folders whose drive is not there: ComfyUI goes on listing an unplugged drive. */
export function onPresentDrives(folders: Folders): Folders {
  const all = (key: string) => folders.all(key).filter(folder => existsSync(rootOf(folder)));
  return {all, first: key => all(key)[0]};
}

/** The folder for one kind of file: on the picked drive when this ComfyUI reads one there, else its first folder.
 *  ComfyUI lists its old "unet" folder before "diffusion_models" beside it; the file goes to the one with the kind's own
 *  name, where the setup looks for it (a downloaded model was counted as missing, 2026-12-22). */
export function folderFor(folders: Folders, location: string, drive?: string) {
  const list = foldersFor(folders, location);
  const place = (drive ? list.find(folder => sameDrive(folder, drive)) : undefined) ?? list[0];
  if (!place) return place;
  const named = path.join(path.dirname(place), location);
  return list.find(folder => path.resolve(folder) === path.resolve(named)) ?? place;
}

/** The chosen drive is not there, or this ComfyUI reads none of these files' folders on it: folderFor would then take
 *  another drive without saying so. */
export function driveGone(folders: Folders, items: readonly Pick<InstallItem, "kind" | "location">[], drive: string) {
  if (!existsSync(drive)) return true;
  const lists = items.filter(item => item.kind === "model").map(item => foldersFor(folders, item.location ?? "")).filter(list => list.length);
  return !!lists.length && !lists.some(list => list.some(folder => sameDrive(folder, drive)));
}

/** The folder for one file. With no drive chosen, the folder that already holds its .part, else the drive this file
 *  went to before (`kept`). */
export function folderOfFile(folders: Folders, location: string, name: string, chosen?: string, kept?: string) {
  const begun = chosen ? undefined : foldersFor(folders, location).find(folder => existsSync(path.join(folder, `${name}.part`)));
  return begun ?? folderFor(folders, location, chosen ?? kept);
}

/* What a folder that is not there answers: an unplugged drive, or a link that leads to one. */
const FOLDER_CODES = ["ENOENT", "ENOTDIR", "ENODEV", "ENXIO", "EIO", "UNKNOWN"];
export const folderGone = (error: unknown) => FOLDER_CODES.includes((error as NodeJS.ErrnoException).code ?? "");
export const folderGoneSentence = (folder: string) => `The folder ${folder} is not available. Connect its drive, then press Try again.`;

/** The stream a download is written with. A write that fails (the drive is gone) rejects `write` or `close`; a stream
 *  nobody listens to would end the whole server process. */
export function partWriter(file: string, append: boolean) {
  const out = createWriteStream(file, {flags: append ? "a" : "w"});
  let failed: Error | undefined;
  const broke = new Promise<never>((_, reject) => out.on("error", error => { failed = error; reject(error); }));
  broke.catch(() => undefined);
  return {
    async write(chunk: Uint8Array) {
      if (failed) throw failed;
      if (!out.write(chunk)) await Promise.race([broke, new Promise(resolve => out.once("drain", resolve))]);
    },
    async close() {
      if (!failed) await Promise.race([broke, new Promise(resolve => out.end(resolve))]);
      if (failed) throw failed;
    },
  };
}

/** `other`: the drive Try again would use instead, when there is one. */
export const driveGoneSentence = (drive: string, other?: string) => `Drive ${driveName(drive)} is not available, so nothing was downloaded. Connect it, then press Try again.${other ? ` Without it, Try again downloads to drive ${driveName(other)}.` : ""}`;

/** Which drive an install may use, or the sentence that refuses it. The chosen drive is left only after the person was
 *  told that it is gone (`told`: the last reason shown for this install) and pressed again. */
export function driveChoice(folders: Folders, items: readonly (Pick<InstallItem, "kind" | "location"> & {name?: string})[], chosen?: string, told?: string, kept: Record<string, string> = {}): {drive?: string; refused?: string} {
  const present = onPresentDrives(folders), models = items.filter(item => item.kind === "model").map(item => item.location ?? "");
  /* Every folder for one of the files is on a drive that is not there. */
  const lost = models.find(location => foldersFor(folders, location).length && !foldersFor(present, location).length);
  /* The drive that was chosen, or else one a single file went to before, and that is not there now. */
  const away = chosen ? (driveGone(folders, items, chosen) ? chosen : undefined)
    : items.map(item => { const own = kept[item.name ?? ""]; return own && driveGone(folders, [item], own) ? own : undefined; }).find(Boolean);
  if (away) {
    const instead = lost === undefined ? models.map(location => folderFor(present, location)).find(Boolean) : undefined;
    const sentence = driveGoneSentence(away, instead && rootOf(instead));
    return instead && told === sentence ? {} : {refused: sentence};
  }
  return lost === undefined ? {drive: chosen} : {refused: driveGoneSentence(rootOf(foldersFor(folders, lost)[0]))};
}

/** The drive these files go to, where ComfyUI reads models from more than one: kept with the install, so Continue never
 *  moves them to another drive by itself. */
export function driveUsed(folders: Folders, items: readonly Pick<InstallItem, "kind" | "location">[], targets: string[]) {
  const listed = new Set(items.filter(item => item.kind === "model").flatMap(item => foldersFor(folders, item.location ?? "")).map(rootOf));
  const used = new Set(targets.map(rootOf));
  return listed.size > 1 && used.size === 1 ? [...used][0] : undefined;
}

/** The drive of each file, where ComfyUI reads models from more than one: a split install has no single drive. */
export function fileDrives(folders: Folders, targets: Iterable<[Pick<InstallItem, "location" | "name">, string]>) {
  const each: Record<string, string> = {};
  for (const [item, target] of targets) if (new Set(foldersFor(folders, item.location ?? "").map(rootOf)).size > 1) each[item.name] = rootOf(target);
  return each;
}

/** The drives that can take every one of these files, and the one they go to without a choice. */
export async function installPlace(folders: Folders, items: InstallItem[], scan: () => Promise<Drive[]> = async () => (await scanHardware()).drives): Promise<InstallPlace> {
  const locations = [...new Set(items.filter(item => item.kind === "model").map(item => item.location ?? ""))].filter(location => foldersFor(folders, location).length);
  if (!locations.length) return {drive: null, drives: []};
  const all = await scan();
  const drives = all.filter(drive => locations.every(location => foldersFor(folders, location).some(folder => driveOf(folder, all)?.path === drive.path)));
  /* A listed drive that is not there is passed over, as the download does. */
  const here = onPresentDrives(folders), folder = folderFor(here, locations[0]) ?? folderFor(folders, locations[0])!;
  const first = driveOf(folder, all);
  return {drive: first?.path ?? null, drives: drives.length ? drives : first ? [first] : []};
}
