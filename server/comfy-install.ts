/* The ComfyUI on this computer: finding it, remembering which one this person uses, and starting it.
   Remembered in <home>/comfy-install.json, written only (a) when the person confirms a found folder in the Connect
   dialog, or (b) from a ComfyUI they already connected, which reports its own folders. Start runs only a remembered
   install that is still a ComfyUI install at that moment, never whatever a search turns up. */
import {spawn} from "node:child_process";
import {closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync} from "node:fs";
import {mkdir, writeFile} from "node:fs/promises";
import path from "node:path";
// @ts-expect-error plain ESM helper shared with the start scripts
import {findComfyInstalls, portableAt} from "../scripts/find-comfy.mjs";
import {markWorkerStartedByApp, noteWorkerLaunch} from "./app-shutdown";
import {ignoreForeignComfy} from "./config";
import {engineRoot, homePath, localFolder, logsDir} from "./paths";
// @ts-expect-error plain ESM helper shared with the start scripts
import {processAlive} from "../scripts/supervisor-lock.mjs";
import {LAUNCH_OUTSIDE_SCRIPT} from "./worker-restart";

/** args: extra start arguments, used by CreativeField's own engine (its data folders live outside the version folder). */
export type ComfyInstall = {kind: "portable"; home: string; python: string; main: string; args?: string[]} | {kind: "desktop"; home: string; exe: string};
type Saved = {origin: string; install: ComfyInstall};
type Store = Record<string, ComfyInstall>;
const key = (origin: string) => origin.replace(/\/$/, "").toLowerCase();
function store(): Store { try { const data = JSON.parse(readFileSync(file(), "utf8")); return data && typeof data === "object" ? data as Store : {}; } catch { return {}; } }

const file = () => homePath("comfy-install.json");

/** Searches the disk now; pass through a one-minute cache only for display. */
let cache: {at: number; installs: ComfyInstall[]} | undefined;
export function comfyInstalls(fresh = false): ComfyInstall[] {
  if (ignoreForeignComfy()) return [];
  if (fresh || !cache || Date.now() - cache.at > 60_000) cache = {at: Date.now(), installs: findComfyInstalls({root: process.cwd()}) as ComfyInstall[]};
  return cache.installs;
}

/** A remembered install that counts: every one, or only CreativeField's own engine while the testing switch is on.
 *  The others stay in the file. */
const counts = (install: ComfyInstall | undefined): install is ComfyInstall => !!install?.home
  && (!ignoreForeignComfy() || path.resolve(install.home).toLowerCase().startsWith(path.join(engineRoot(), "runtimes", path.sep).toLowerCase()));

/** The install remembered for the ComfyUI at this address. */
export function savedInstall(origin: string): Saved | undefined {
  const install = store()[key(origin)];
  return counts(install) ? {origin, install} : undefined;
}

/** Every remembered install that counts (one per address). */
export const rememberedInstalls = (): ComfyInstall[] => Object.values(store()).filter(counts);

export async function rememberInstall(origin: string, install: ComfyInstall) {
  await mkdir(path.dirname(file()), {recursive: true});
  await writeFile(file(), JSON.stringify({...store(), [key(origin)]: install}, null, 2));
}

/** Learns the install from a running local ComfyUI the person connected: it reports its own folders. */
export async function rememberRunning(origin: string) {
  if (ignoreForeignComfy() || savedInstall(origin)) return;
  try {
    const response = await fetch(`${origin}/internal/folder_paths`, {signal: AbortSignal.timeout(3000)});
    const folders = await response.json() as Record<string, unknown>;
    const entry = folders.custom_nodes as string[] | [string[]] | undefined;
    const customNodes = Array.isArray(entry?.[0]) ? (entry![0] as string[])[0] : (entry as string[] | undefined)?.[0];
    /* Reported by ComfyUI and looked at on this disk: never a network path. */
    if (!localFolder(customNodes)) return;
    const base = path.dirname(customNodes);
    const install = (portableAt(path.dirname(base)) ?? portableAt(base) ?? comfyInstalls(true).find(found => found.kind === "desktop")) as ComfyInstall | undefined;
    if (install) await rememberInstall(origin, install);
  } catch { /* an older ComfyUI without that endpoint: Start stays manual */ }
}

/** Opens a capped log file for a hidden background ComfyUI process; falls back to ignoring stdio on any filesystem error. */
function openWorkerLog(port: string): number | "ignore" {
  try {
    const dir = logsDir();
    mkdirSync(dir, {recursive: true});
    const logPath = path.join(dir, `comfy-${port}.log`);
    const flag = existsSync(logPath) && statSync(logPath).size > 5 * 1024 * 1024 ? "w" : "a";
    return openSync(logPath, flag);
  } catch {
    return "ignore";
  }
}

/** What the caller may watch of a started ComfyUI. `pid` is there once it runs; `exitCode` once it has ended. */
export type Started = {pid?: number; exitCode: number | null};

const quoted = (part: string) => /[\s"&|<>^(),;=]/.test(part) || !part ? `"${part.replace(/"/g, '""')}"` : part;

/** Windows: a program started by this server directly with no console of its own shows one as soon as it, or the
 *  interpreter a venv's python.exe starts, needs it. Start-Process gives a hidden one that everything below inherits,
 *  and no living parent (server/worker-restart.ts). The command shell around it keeps both outputs in one log. */
function launchHidden(command: string[], cwd: string, logFile: string, onPid: (pid: number) => void): Started {
  const started: Started = {exitCode: null};
  const line = `/d /s /c "${command.map(quoted).join(" ")} >> ${quoted(logFile)} 2>&1"`;
  const helper = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", LAUNCH_OUTSIDE_SCRIPT], {windowsHide: true, stdio: ["ignore", "pipe", "ignore"],
    env: {...process.env, ...UTF8_PYTHON, CF_LAUNCH_EXE: process.env.ComSpec || "cmd.exe", CF_LAUNCH_ARGS: line, CF_LAUNCH_CWD: cwd, CF_LAUNCH_PID: "1"}});
  const failed = () => { if (started.pid === undefined) started.exitCode = 1; };
  helper.on("error", failed);
  /* The started program holds the helper's output open, so the number is read as it comes, not at the close. */
  let text = "";
  const out = helper.stdout as (NodeJS.ReadableStream & {destroy(): void}) | null;
  out?.on("data", (chunk: Buffer) => {
    text += String(chunk);
    const found = /^\s*(\d+)\r?\n/.exec(text);
    if (!found || started.pid !== undefined) return;
    started.pid = Number(found[1]);
    onPid(started.pid);
    out.destroy();
    const look = setInterval(() => {
      if (!processAlive(started.pid!)) { started.exitCode = 1; clearInterval(look); }
    }, 1000);
    look.unref();
  });
  helper.on("exit", code => { if (code) failed(); });
  helper.unref();
  return started;
}

/** Starts a portable install silently in the background (no extra console window), or launches a desktop app, on the port of `origin`. Throws a sentence a person can act on. */
/** Output into a file or pipe makes Windows Python use its old character set; an add-on that prints an emoji
    (ChatterBox) then fails to load. UTF-8 everywhere (seen 2026-12-10 on a fresh engine install). */
export const UTF8_PYTHON = {PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8"} as const;

export function launchInstall(install: ComfyInstall, origin: string): {child: Started; logFile?: string} {
  const port = new URL(origin).port || "8188";
  if (install.kind === "portable" ? !(existsSync(install.python) && existsSync(install.main)) : !existsSync(install.exe)) throw new Error("ComfyUI is no longer in the folder it was in. Start it yourself, then check again.");
  const logFd = install.kind === "portable" ? openWorkerLog(port) : "ignore";
  const logFile = install.kind === "portable" ? path.join(logsDir(), `comfy-${port}.log`) : undefined;
  const command = install.kind === "portable" ? [install.python, "-s", install.main, ...(/python_embeded/i.test(install.python) ? ["--windows-standalone-build"] : []), "--listen", "127.0.0.1", "--port", port, ...(install.args ?? [])] : [];
  try {
    let child: Started;
    noteWorkerLaunch(origin, install.kind === "portable" ? [install.main, `--port ${port}`] : [install.exe]);
    if (install.kind === "portable" && process.platform === "win32" && typeof logFd === "number") child = launchHidden(command, install.home, logFile!, pid => markWorkerStartedByApp(origin, undefined, pid));
    else {
      const direct = install.kind === "portable"
        ? spawn(command[0], command.slice(1), {cwd: install.home, detached: true, stdio: ["ignore", logFd, logFd], windowsHide: true, env: {...process.env, ...UTF8_PYTHON}})
        : spawn(install.exe, [], {cwd: install.home, detached: true, stdio: "ignore", windowsHide: true});
      direct.on("error", () => { /* the caller's wait for an answer reports it */ });
      direct.unref();
      child = direct;
    }
    markWorkerStartedByApp(origin, undefined, child.pid);
    return {child, logFile};
  } finally {
    if (typeof logFd === "number") { try { closeSync(logFd); } catch { /* ignore */ } }
  }
}
