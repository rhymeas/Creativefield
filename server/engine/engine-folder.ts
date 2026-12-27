// Where the engine goes on a drive the setup moves it to. A folder made in a drive's root is writable by every account
// of the computer, and the engine holds programs CreativeField runs: the folder around it is made for this account,
// the system and administrators only. Drives without rights (exFAT, FAT32) cannot be closed and stay as they are.
// Folders that are already there are never changed; one that is not only ours is left alone and a new one is made.
import {execFile} from "node:child_process";
import {randomBytes} from "node:crypto";
import {existsSync, lstatSync, mkdirSync, readdirSync, rmdirSync} from "node:fs";
import path from "node:path";
import {promisify} from "node:util";
import {closeToOthers, onlyOurs} from "../../scripts/plain-path.mjs";
import {HttpError} from "../auth";

const NO_RIGHTS = /^(exfat|fat32|fat)$/i;

async function driveFormat(drive: string): Promise<string> {
  try {
    const {stdout} = await promisify(execFile)("powershell", ["-NoProfile", "-NonInteractive", "-Command", "[IO.DriveInfo]::new($env:CF_DRIVE).DriveFormat"],
      {timeout: 10_000, windowsHide: true, env: {...process.env, CF_DRIVE: path.parse(drive).root}});
    return stdout.trim();
  } catch { return ""; } // unknown: treated as a drive with rights
}

const there = (file: string) => { try { lstatSync(file); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== "ENOENT"; } };

/** Makes the folder for this account only; false (and nothing left behind) when that did not work. */
function makeOurs(folder: string) {
  try {
    mkdirSync(folder);
    closeToOthers(folder);
    // Something put in before the rights were set: not used.
    if (!readdirSync(folder).length && onlyOurs([folder])) return true;
  } catch { /* below */ }
  try { rmdirSync(folder); } catch { /* never made, or not empty */ }
  return false;
}

/** The engine folder to use on `drive`. `kept` is the one an earlier, unfinished setup chose there. */
export async function engineFolderOn(drive: string, kept?: string, format: (drive: string) => Promise<string> = driveFormat): Promise<string> {
  const usual = path.join(drive, "CreativeField", "engine");
  if (process.platform !== "win32" || !existsSync(drive) || NO_RIGHTS.test(await format(drive))) return kept ?? usual;
  for (const folder of new Set([...(kept ? [kept] : []), usual])) {
    const top = path.dirname(folder);
    if (there(top) ? onlyOurs([top, ...(there(folder) ? [folder] : [])]) : makeOurs(top)) return folder;
  }
  const fresh = path.join(drive, `CreativeField-${randomBytes(4).toString("hex")}`);
  if (!makeOurs(fresh)) throw new HttpError(409, "CreativeField cannot make a folder of its own on that drive. Choose another drive.");
  return path.join(fresh, "engine");
}
