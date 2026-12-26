/* Where a tool's files go for a ComfyUI that is already set up: into the folders that ComfyUI reads. When it reads
   models from several drives, the person may pick one of them; files never go where ComfyUI would not find them. */
import path from "node:path";
import {driveOf, scanHardware, type Drive} from "./engine/hardware";
import {FOLDER_FALLBACK, type InstallItem} from "./model-install";

type Folders = {first: (key: string) => string | undefined; all: (key: string) => string[]};
export type InstallPlace = {drive: string | null; drives: Drive[]};

const foldersFor = (folders: Folders, location: string) => {
  const own = folders.all(location);
  return own.length ? own : folders.all(FOLDER_FALLBACK[location] ?? "");
};
const sameDrive = (folder: string, drive: string) => path.resolve(folder).toLowerCase().startsWith(drive.toLowerCase());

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

/** The drives that can take every one of these files, and the one they go to without a choice. */
export async function installPlace(folders: Folders, items: InstallItem[], scan: () => Promise<Drive[]> = async () => (await scanHardware()).drives): Promise<InstallPlace> {
  const locations = [...new Set(items.filter(item => item.kind === "model").map(item => item.location ?? ""))].filter(location => foldersFor(folders, location).length);
  if (!locations.length) return {drive: null, drives: []};
  const all = await scan();
  const drives = all.filter(drive => locations.every(location => foldersFor(folders, location).some(folder => driveOf(folder, all)?.path === drive.path)));
  const first = driveOf(folderFor(folders, locations[0])!, all);
  return {drive: first?.path ?? null, drives: drives.length ? drives : first ? [first] : []};
}
