// The engine folder an unfinished setup left behind when the setup moved away from it. It is removed only when nothing
// in it can be anyone else's: the folder may be open to others, so whatever cannot be told apart as written by a setup
// (a Python, packages, unpacked sources) keeps it where it is. Every other answer is the reason it stays.
import {execFile} from "node:child_process";
import {lstatSync, readdirSync, renameSync} from "node:fs";
import path from "node:path";
import {promisify} from "node:util";
import {ownedByUs} from "../../scripts/plain-path.mjs";
import {removeTree} from "../../scripts/remove-folder.mjs";

/** The files a setup writes that can be told by their name, per folder ("/" between the parts). */
const OURS = [
  /^storage\.json(\.part)?$/,
  /^downloads\/[\w.-]+-[0-9a-f]{40}\.tar\.gz(\.sha256|\.part)?$/,
  /^downloads\/uv-[\w-]+\.(zip|tar\.gz)(\.part)?$/,
  /^downloads\/uv\/([\w-]+\/)?uv[wx]?(\.exe)?$/,
  /^tools\/uv(\.exe)?$/,
];
/** A setup at work shows a sign of life within this time (install.ts STALL_MS). */
const QUIET_MS = 10 * 60_000;

/** Whether a program was started from `folder` or names it in its command line; true when that cannot be asked. */
async function programsIn(folder: string): Promise<boolean> {
  try {
    const [command, args] = process.platform === "win32"
      ? ["powershell", ["-NoProfile", "-NonInteractive", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8;Get-CimInstance Win32_Process|ForEach-Object{$_.ExecutablePath;$_.CommandLine}"]] as const
      : ["ps", ["-axo", "command="]] as const;
    const {stdout} = await promisify(execFile)(command, [...args], {timeout: 20_000, windowsHide: true, maxBuffer: 1 << 25});
    const plain = (text: string) => text.replaceAll("\\", "/").toLowerCase();
    return plain(stdout).includes(`${plain(folder)}/`);
  } catch { return true; }
}

/** Why `folder` cannot be told to be only a setup's own, idle leftovers; undefined when it can. */
function foreign(folder: string, now: number): string | undefined {
  const walk = (at: string): string | undefined => {
    for (const name of readdirSync(path.join(folder, at))) {
      const inner = at ? `${at}/${name}` : name, found = lstatSync(path.join(folder, inner));
      if (now - found.mtimeMs < QUIET_MS) return "something in it was written in the last 10 minutes, so another setup may be using it";
      const reason = found.isDirectory() ? walk(inner) : found.isFile() && OURS.some(own => own.test(inner)) ? undefined : `it holds ${inner}, which may not be CreativeField's`;
      if (reason) return reason;
    }
    return undefined;
  };
  return walk("");
}

/** Removes the folder, or says why it was left. Never throws. `uses`: folders the app reads models from. */
export async function removeHalfMade(folder: string, uses: string[], now = Date.now()): Promise<string | undefined> {
  try {
    const inside = (other: string) => !path.relative(folder, other).startsWith("..") && !path.isAbsolute(path.relative(folder, other));
    if (!ownedByUs(folder)) return "this account did not make it";
    if (uses.some(inside)) return "models are read from a folder inside it";
    const reason = foreign(folder, now);
    if (reason) return reason;
    if (await programsIn(folder)) return "a program is running from it";
    /* Windows renames no folder with an open file in it: nobody is writing there now. */
    const aside = `${folder}.removing`;
    try { renameSync(folder, aside); } catch { return "a file in it is open"; }
    try { await removeTree(aside, {maxRetries: 5}); } catch { return `it could only be removed in part; the rest is in ${aside}`; }
    return undefined;
  } catch (error) { return `it could not be looked through (${(error as NodeJS.ErrnoException).code ?? (error as Error).message})`; }
}
