/* Folders with names like "Jürgen" or "テスト" (a Windows account is enough: %APPDATA% carries it). The database
   programs on Windows read their paths in the system code page: initdb cannot create such a folder, and the path they
   write into postmaster.pid does not read back. The data and the programs stay where they are; PostgreSQL alone gets
   them through a link with a plain path, in a folder of this account only:
   %ProgramData%\CreativeField-<random>\<random>\{home, postgres-programs}. <home>/plain-path.json remembers it, for
   that home only: a copied settings folder gets its own. */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readlinkSync, rmdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

export const isPlain = (target) => process.platform !== "win32" || /^[\x20-\x7e]*$/.test(target);
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const onSystemDrive = (name) => path.join(process.env.SystemDrive ?? "", path.sep, name);
const system = (...parts) => path.join(process.env.SystemRoot || onSystemDrive("Windows"), "System32", ...parts);
let account;
const mySid = () => (account ??= /S-1-[\d-]+/.exec(execFileSync(system("whoami.exe"), ["/user", "/fo", "csv", "/nh"], { encoding: "utf8", windowsHide: true }))[0]);

const icacls = (...args) => execFileSync(system("icacls.exe"), args, { stdio: "ignore", windowsHide: true });

/** Takes every other account's rights away: this one, the system and administrators keep them, also for what is made
 *  inside afterwards. */
export function closeToOthers(folder) {
  icacls(folder, "/inheritance:r", "/grant:r", `*${mySid()}:(OI)(CI)F`, "*S-1-5-18:(OI)(CI)F", "*S-1-5-32-544:(OI)(CI)F");
}

/** Adds this account's own right and takes nothing away: the inherited rights stay, so another account or PC that a
 *  data folder moves to reads it as before. */
export function addOurs(folder, run = icacls) {
  run(folder, "/grant", `*${mySid()}:(OI)(CI)F`);
}

/** Owner and rights of real folders (no links), one "owner <sid>" or "rule <sid>" line each; undefined when they cannot
 *  be read, or one is a link or no folder. */
function access(folders) {
  const script = "$ErrorActionPreference='Stop';$t=[Security.Principal.SecurityIdentifier];foreach($p in $env:CF_FOLDERS -split '\\|'){$a=[IO.Directory]::GetAccessControl($p);"
    + "'owner '+$a.GetOwner($t).Value;$a.GetAccessRules($true,$true,$t)|ForEach-Object{'rule '+$_.IdentityReference.Value}}";
  try {
    if (folders.some((entry) => !lstatSync(entry).isDirectory())) return undefined;
    return execFileSync(system("WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", script],
      { encoding: "utf8", windowsHide: true, env: { ...process.env, CF_FOLDERS: folders.join("|"), PSModulePath: "" } }).trim().split(/\r?\n/);
  } catch { return undefined; }
}
// Another account can neither own a folder nor hand it to administrators.
const owners = () => [mySid(), "S-1-5-32-544"];
const sid = (line) => line.slice(line.indexOf(" ") + 1);

/** Owned by this account (or administrators, as an elevated start creates them), and nobody but it, the system and
 *  administrators has any right. */
export function onlyOurs(folders) {
  const lines = access(folders);
  return !!lines && lines.every((line) => (line.startsWith("owner ") ? owners() : [...owners(), "S-1-5-18"]).includes(sid(line)));
}

/** Made by this account (or an elevated start of it), whatever rights others have on it. */
export function ownedByUs(folder) {
  const lines = access([folder]);
  return !!lines && lines.filter((line) => line.startsWith("owner ")).every((line) => owners().includes(sid(line)));
}

/** The database's link folder and the one around it, asked once per start. */
const checked = new Set();
function isPrivate(folder) {
  if (checked.has(folder)) return true;
  const ok = onlyOurs([folder, path.dirname(folder)]);
  if (ok) checked.add(folder);
  return ok;
}

/** A new folder nobody else can read or change. Another account could put something into the first one before its
 *  rights are set, so the one that is used is made inside it afterwards, under a second random name. */
function privateFolder() {
  const base = process.env.ProgramData || onSystemDrive("ProgramData");
  const random = () => `CreativeField-${randomBytes(8).toString("hex")}`;
  const outer = path.join(base, random()), folder = path.join(outer, random());
  try {
    mkdirSync(outer);
    closeToOthers(outer);
    mkdirSync(folder);
  } catch (error) {
    for (const made of [folder, outer]) try { rmdirSync(made); } catch { /* never made */ }
    throw new Error(`CreativeField could not prepare a folder for its database in ${base} (${error.code ?? error.message}). Allow it there, then start again.`);
  }
  return folder;
}

/** `target` itself when its path is plain; otherwise the link `<private folder>/<name>` to it. */
export function plainPath(home, target, name) {
  if (isPlain(target)) return target;
  const record = path.join(home, "plain-path.json");
  let kept;
  try { kept = JSON.parse(readFileSync(record, "utf8")); } catch { /* first time */ }
  let folder = kept?.folder;
  if (!folder || !kept.home || !same(kept.home, home) || !isPlain(folder) || !isPrivate(folder)) {
    folder = privateFolder();
    mkdirSync(home, { recursive: true });
    writeFileSync(record, JSON.stringify({ folder, home: path.resolve(home) }));
  }
  const link = path.join(folder, name);
  let points;
  try { points = readlinkSync(link); } catch { /* not there yet */ }
  if (points && same(points, target)) return link;
  if (points) rmdirSync(link); // the link only, never what it leads to
  symlinkSync(path.resolve(target), link, "junction");
  return link;
}

/** The database folder as PostgreSQL's programs can read it. */
export function plainData(databaseDir) {
  const directory = path.resolve(databaseDir), home = path.dirname(directory);
  return isPlain(directory) ? directory : path.join(plainPath(home, home, "home"), path.basename(directory));
}

/** PostgreSQL's programs, reached by a plain path (an app installed under such a folder name). */
export async function pgBinaries(home) {
  const found = await import(`@embedded-postgres/${process.platform === "win32" ? "windows" : process.platform}-${process.arch}`);
  if (isPlain(found.pg_ctl)) return found;
  const bin = path.join(plainPath(home, path.dirname(path.dirname(found.pg_ctl)), "postgres-programs"), "bin");
  return Object.fromEntries(["pg_ctl", "initdb", "postgres"].map((name) => [name, path.join(bin, path.basename(found[name]))]));
}
