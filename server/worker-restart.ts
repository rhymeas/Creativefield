/* Restarting a frozen local ComfyUI (run-watch.ts, stage 2). A job whose node hangs (2026-12-02: a SAM part grid at
   7 % GPU for 8.7 hours) ignores ComfyUI's cancel, so the worker keeps it and everything queued behind it. When a
   stopped job is still running a few minutes after its cancel, the worker is restarted, only on this computer
   (LOCAL_SINGLE_USER=1, loopback), at most once per worker in 15 minutes:
   - the managed HyperFlow worker through its own start script (COMFYFIELD_HYPERFLOW_START_SCRIPT);
   - any other ComfyUI with the exact command line it runs with now (read from the operating system before it is
     stopped), so flags someone started it with (for example --cache-lru 16) stay.
   Windows only for now; elsewhere the run's reason says to restart it. */
import {supervisedOrigin} from "./worker-supervised";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { managedLocalComfyFamily, startLocalComfy } from "./local-comfy-start";

const run = promisify(execFile);
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const RESTART_GAP_MS = 15 * 60_000;
const restarted = new Map<string, number>();

/** A Windows command line as its arguments (quotes group, as CommandLineToArgvW reads ordinary lines). */
export function splitCommandLine(line: string): string[] {
  const args: string[] = [];
  let current = "", quoted = false, has = false;
  for (const ch of line) {
    if (ch === '"') { quoted = !quoted; has = true; continue; }
    if (!quoted && /\s/.test(ch)) { if (has) { args.push(current); current = ""; has = false; } continue; }
    current += ch; has = true;
  }
  if (has) args.push(current);
  return args;
}

/** Where to start it: the nearest folder above the program in which its relative script exists
 *  (`python_embeded\python.exe -s ComfyUI\main.py` starts in the portable folder). */
export function launchFolder(exe: string, args: readonly string[], exists: (path: string) => boolean = existsSync): string {
  const script = args.find(arg => /\.py$/i.test(arg) && !isAbsolute(arg));
  let dir = dirname(exe);
  if (!script) return dir;
  for (let i = 0; i < 4; i++) { if (exists(join(dir, script))) return dir; const up = dirname(dir); if (up === dir) break; dir = up; }
  return dirname(exe);
}

/** The process to stop and to start again: the one listening, or the outermost parent that runs the same script. A venv's
 *  python.exe starts the real interpreter as a child with the same command line; stopping only the child left the
 *  parent, and the HyperFlow start script then refused to start another worker. */
/* `exit 0`: with nothing listening, Get-NetTCPConnection fails the whole command even with SilentlyContinue. */
export async function workerProcess(port: string): Promise<{ pid: number; commandLine: string; exe: string } | undefined> {
  const script = `$c=Get-NetTCPConnection -LocalPort ${Number(port)} -State Listen -ErrorAction SilentlyContinue|Select-Object -First 1;if($c){$all=@{};`
    + `Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CommandLine,ExecutablePath|ForEach-Object{$all[[int]$_.ProcessId]=$_};$p=$all[[int]$c.OwningProcess];`
    + String.raw`$py=([regex]::Match([string]$p.CommandLine,'[^\\/\s\x22]+\.py')).Value;while`
    + `($py){$q=$all[[int]$p.ParentProcessId];if($q -and ([string]$q.CommandLine).Contains($py)){$p=$q}else{break}};`
    + `@{pid=$p.ProcessId;commandLine=$p.CommandLine;exe=$p.ExecutablePath}|ConvertTo-Json -Compress};exit 0`;
  const { stdout } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout: 60_000 });
  const found = stdout.trim() ? JSON.parse(stdout) : undefined;
  return found?.pid && found.commandLine && found.exe ? found : undefined;
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** Stops a worker so the graphics driver gets its pinned memory back: a hard kill alone can leave CUDA's page-locked
 *  host memory held until a reboot. First the models are unloaded (/free), then a normal stop, and only a process that
 *  is still there after GRACE_MS is killed. */
export const GRACE_MS = 5_000;
export async function stopGracefully(origin: string, pid: number, deps: { request?: typeof fetch; kill?: (args: string[]) => Promise<unknown>; isAlive?: (pid: number) => boolean; wait?: (ms: number) => Promise<unknown> } = {}) {
  const request = deps.request ?? fetch, isAlive = deps.isAlive ?? alive, wait = deps.wait ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const kill = deps.kill ?? (args => run("taskkill.exe", args, { windowsHide: true, timeout: 20_000 }));
  await request(`${origin}/free`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ unload_models: true, free_memory: true }), signal: AbortSignal.timeout(5_000) }).catch(() => undefined);
  await kill(["/PID", String(pid), "/T"]).catch(() => undefined);
  for (let waited = 0; waited < GRACE_MS && isAlive(pid); waited += 500) await wait(500);
  if (isAlive(pid)) await kill(["/PID", String(pid), "/T", "/F"]).catch(() => undefined);
}

/** Starts a worker that does not belong to this server's process tree: a child of the server died with it when the
 *  server was restarted (2026-12-02, ComfyUI 8188). PowerShell's Start-Process leaves no living parent and hides its
 *  console so restarting a worker never pops open an extra window; the program, its arguments and folder travel as
 *  environment variables, so nothing is quoted twice. The folder is escaped ([ ] are wildcards to Start-Process), and
 *  a failed start ends the script with an error, so the caller hears of it at once. */
export const LAUNCH_OUTSIDE_SCRIPT = "$ErrorActionPreference='Stop';$a=@{FilePath=$env:CF_LAUNCH_EXE;WorkingDirectory=[WildcardPattern]::Escape($env:CF_LAUNCH_CWD);WindowStyle='Hidden'};if($env:CF_LAUNCH_ARGS){$a.ArgumentList=$env:CF_LAUNCH_ARGS};"
  /* CF_LAUNCH_PID: the program is a command shell around another one; answers with that one's process number. */
  + "if(-not $env:CF_LAUNCH_PID){Start-Process @a;exit};$p=Start-Process @a -PassThru;$c=$null;"
  + "for($i=0;$i -lt 50 -and -not $c -and -not $p.HasExited;$i++){Start-Sleep -Milliseconds 100;$c=Get-CimInstance Win32_Process -Filter \"ParentProcessId=$($p.Id) AND Name<>'conhost.exe'\"};"
  + "if($c){@($c)[0].ProcessId}else{$p.Id}";
export async function launchOutsideServer(exe: string, argumentLine: string, cwd: string) {
  await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", LAUNCH_OUTSIDE_SCRIPT], { windowsHide: true, timeout: 60_000, env: { ...process.env, CF_LAUNCH_EXE: exe, CF_LAUNCH_ARGS: argumentLine, CF_LAUNCH_CWD: cwd } });
}

/** Restarts the frozen ComfyUI at `origin`; says what happened in one sentence. */
export async function restartFrozenWorker(origin: string, env: NodeJS.ProcessEnv = process.env, now = Date.now()): Promise<string> {
  let url: URL;
  try { url = new URL(origin); } catch { return "not restarted: invalid address"; }
  if (env.LOCAL_SINGLE_USER !== "1" || !LOOPBACK.has(url.hostname)) return "not restarted: only a ComfyUI on this computer is restarted";
  if (supervisedOrigin(origin, now)) return "not restarted: its supervisor owns its restarts (worker-supervised.ts)";
  if (process.platform !== "win32") return "not restarted: restart it by hand on this system";
  if (now - (restarted.get(url.origin) ?? 0) < RESTART_GAP_MS) return "not restarted: it was restarted less than 15 minutes ago";
  const port = url.port || "80", found = await workerProcess(port);
  if (!found) return "not restarted: nothing listens there any more";
  restarted.set(url.origin, now);
  return relaunchWorker(url.origin, found, env);
}

/** Stops the worker found by workerProcess and starts it again: the managed HyperFlow worker through its start script,
 *  any other with the command line it ran with (for a venv, the venv's own python.exe, not the interpreter it spawned:
 *  started without the venv, ComfyUI could not import its packages). Used for a frozen worker and by a tool's Install. */
export async function relaunchWorker(origin: string, found: { pid: number; commandLine: string; exe: string }, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  await stopGracefully(origin, found.pid);
  if (managedLocalComfyFamily(origin, env) === "hyperflow") { await startLocalComfy(origin); return "restarted with its start script"; }
  const [exe, ...args] = splitCommandLine(found.commandLine);
  await launchOutsideServer(exe || found.exe, found.commandLine.slice(found.commandLine.indexOf(exe) + exe.length).replace(/^"/, "").trim(), launchFolder(found.exe, args));
  return "restarted with the command line it ran with";
}
