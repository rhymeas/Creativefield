/* Restarting a frozen local ComfyUI (run-watch.ts, stage 2). A job whose node hangs (2026-12-02: a SAM part grid at
   7 % GPU for 8.7 hours) ignores ComfyUI's cancel, so the worker keeps it and everything queued behind it. When a
   stopped job is still running a few minutes after its cancel, the worker is restarted, only on this computer
   (LOCAL_SINGLE_USER=1, loopback), at most once per worker in 15 minutes:
   - the managed HyperFlow worker through its own start script (COMFYFIELD_HYPERFLOW_START_SCRIPT);
   - any other ComfyUI with the exact command line it runs with now (read from the operating system before it is
     stopped), so flags someone started it with (for example --cache-lru 16) stay.
   Also a ComfyUI this app did not start (AGENTS.md, "Nothing stays stuck"), but never while another program's job
   runs or waits on it.
   Windows only for now; elsewhere the run's reason says to restart it. */
import {supervisedOrigin} from "./worker-supervised";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { managedLocalComfyFamily, startLocalComfy } from "./local-comfy-start";
import { RELAUNCH_WAIT_MS, RESTART_WAIT_MS } from "../src/capabilities/worker-restart-wait";
import { markWorkerStartedByApp, noteWorkerLaunch } from "./app-shutdown";
import { identify, lookUp, ownedEngine, parentOf, type Look } from "../scripts/engine-owner.mjs";
// @ts-expect-error plain ESM helper shared with the start scripts
import {processAlive} from "../scripts/supervisor-lock.mjs";
import { homeDir, localCommand } from "./paths";
import { launchLogged } from "./comfy-install";
import { checkedLaunch, LaunchRefused, refreshModelList } from "./engine/extra-models";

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

/** The arguments as a command line that Windows splits into exactly these words again (none of them holds a quote). */
export const argumentLine = (args: readonly string[]) => args.map(arg => arg && !/\s/.test(arg) ? arg : `"${arg.replace(/\\+$/, "$&$&")}"`).join(" ");

/** The words of a command line this app may run again: every path a plain one on this computer. Not one with \"
 *  (Windows splits it differently than we do) or a batch file (it runs through the command shell). */
export function checkedCommand(exe: string, commandLine: string): string[] | undefined {
  if (commandLine.includes('\\"')) return undefined;
  const words = splitCommandLine(commandLine);
  return localCommand([exe, ...words]) && !/\.(bat|cmd)$/i.test(words[0] ?? "") ? words : undefined;
}
export const REFUSED_RESTART = "CreativeField did not restart ComfyUI: its start command uses a folder or option CreativeField cannot check, so it left ComfyUI running.";
export const REFUSED_RESTART_LIST = "CreativeField did not restart ComfyUI: its model folder list uses a folder CreativeField cannot check, or is written in a way it cannot read, so it left ComfyUI running.";

/** Where to start it: the nearest folder above the program in which its relative script exists
 *  (`python_embeded\python.exe -s ComfyUI\main.py` starts in the portable folder). */
export function launchFolder(exe: string, args: readonly string[], exists: (path: string) => boolean = existsSync): string {
  const script = args.find(arg => /\.py$/i.test(arg) && !isAbsolute(arg));
  let dir = dirname(exe);
  if (!script) return dir;
  for (let i = 0; i < 4; i++) { if (exists(join(dir, script))) return dir; const up = dirname(dir); if (up === dir) break; dir = up; }
  return dirname(exe);
}

/** `wrapped`: this app started it inside the command shell that writes its log. */
export type Found = { pid: number; commandLine: string; exe: string; started?: number; wrapped?: boolean };
const SHELL = /(^|[\\/])(cmd|powershell|pwsh)\.exe$/i;
/** The command line of the shell this app starts a ComfyUI with (comfy-install.ts launchHidden), also as earlier
 *  versions wrote it. */
export const isOwnWrapper = (commandLine: string) => /\s\/d \/s (\/v:off )?\/c ".* 2>&1"\s*$/.test(commandLine);

/** The process to stop and to start again: the one listening, or the outermost parent that runs the same script. A venv's
 *  python.exe starts the real interpreter as a child with the same command line; stopping only the child left the
 *  parent, and the HyperFlow start script then refused to start another worker. */
export async function workerProcess(port: string, look: Look = lookUp): Promise<Found | undefined> {
  const { listener, processes } = await look(port);
  let one = listener === undefined ? undefined : processes.get(listener);
  if (!one) return undefined;
  const py = /[^\\/\s"]+\.py/.exec(one.command)?.[0];
  /* Never into a command shell: its line is read by other rules than a program's. */
  for (let parent; py && (parent = parentOf(processes, one))?.command.includes(py) && !SHELL.test(parent.exe ?? "");) one = parent;
  const wrapped = isOwnWrapper(parentOf(processes, one)?.command ?? "");
  return one.command && one.exe ? { pid: one.pid, commandLine: one.command, exe: one.exe, started: one.started, ...(wrapped ? { wrapped } : {}) } : undefined;
}

/** Stops a worker so the graphics driver gets its pinned memory back: a hard kill alone can leave CUDA's page-locked
 *  host memory held until a reboot. First the models are unloaded (/free), then a normal stop, and only a process that
 *  is still there after GRACE_MS is killed. */
export const GRACE_MS = 5_000;
export async function stopGracefully(origin: string, pid: number, deps: { request?: typeof fetch; kill?: (args: string[]) => Promise<unknown>; isAlive?: (pid: number) => boolean; wait?: (ms: number) => Promise<unknown>; identify?: (pid: number) => Promise<string | undefined> } = {},
  /** Who this id was when it was looked up (start time and command line); asked now when not given. */
  expected?: string) {
  const request = deps.request ?? fetch, isAlive = deps.isAlive ?? processAlive as (pid: number) => boolean, wait = deps.wait ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const kill = deps.kill ?? (args => run("taskkill.exe", args, { windowsHide: true, timeout: 20_000 }));
  /* The id is killed only while it still belongs to the same process (start time and command line). */
  const who = () => (deps.identify ?? identify)(pid).catch(() => "unreadable");
  const was = expected ?? await who();
  await request(`${origin}/free`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ unload_models: true, free_memory: true }), signal: AbortSignal.timeout(5_000) }).catch(() => undefined);
  if (await who() !== was) return;
  await kill(["/PID", String(pid), "/T"]).catch(() => undefined);
  for (let waited = 0; waited < GRACE_MS && isAlive(pid); waited += 500) await wait(500);
  if (isAlive(pid) && await who() === was) await kill(["/PID", String(pid), "/T", "/F"]).catch(() => undefined);
}

/** Starts a worker that does not belong to this server's process tree: a child of the server died with it when the
 *  server was restarted (2026-12-02, ComfyUI 8188). PowerShell's Start-Process leaves no living parent and hides its
 *  console so restarting a worker never pops open an extra window; the program, its arguments and folder travel as
 *  environment variables, so nothing is quoted twice. The folder is escaped ([ ] are wildcards to Start-Process), and
 *  a failed start ends the script with an error, so the caller hears of it at once. */
export const LAUNCH_OUTSIDE_SCRIPT = "$ErrorActionPreference='Stop';$a=@{FilePath=$env:CF_LAUNCH_EXE;WorkingDirectory=[WildcardPattern]::Escape($env:CF_LAUNCH_CWD);WindowStyle='Hidden'};if($env:CF_LAUNCH_ARGS){$a.ArgumentList=$env:CF_LAUNCH_ARGS};"
  /* CF_LAUNCH_PID: the program is a command shell around another one; answers with that one's process number. */
  + "if(-not $env:CF_LAUNCH_PID){(Start-Process @a -PassThru).Id;exit};$p=Start-Process @a -PassThru;$c=$null;"
  + "for($i=0;$i -lt 50 -and -not $c -and -not $p.HasExited;$i++){Start-Sleep -Milliseconds 100;$c=Get-CimInstance Win32_Process -Filter \"ParentProcessId=$($p.Id) AND Name<>'conhost.exe'\"};"
  + "if($c){@($c)[0].ProcessId}else{$p.Id}";
export async function launchOutsideServer(exe: string, argumentLine: string, cwd: string): Promise<number | undefined> {
  const { stdout } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", LAUNCH_OUTSIDE_SCRIPT], { windowsHide: true, timeout: 60_000, env: { ...process.env, CF_LAUNCH_EXE: exe, CF_LAUNCH_ARGS: argumentLine, CF_LAUNCH_CWD: cwd } });
  return Number(stdout.trim()) || undefined;
}

/** A queue entry of this app: a job id it knows, or its own marks on the submission. */
const ourJob = (item: unknown[], jobs: ReadonlySet<string>) => {
  const extra = item?.[3] as { comfyfield?: unknown; client_id?: unknown } | undefined;
  return jobs.has(String(item?.[1])) || !!extra?.comfyfield || String(extra?.client_id ?? "").startsWith("comfyfield-");
};
/** What runs or waits there. */
async function queued(origin: string, request: typeof fetch) {
  const queue = await (await request(`${origin}/queue`, { signal: AbortSignal.timeout(5_000) })).json() as { queue_running: unknown[][]; queue_pending: unknown[][] };
  return [...queue.queue_running, ...queue.queue_pending];
}
/** Another program's job runs or waits there (a queue that cannot be read counts as one). */
export async function othersWork(origin: string, jobs: ReadonlySet<string>, request: typeof fetch) {
  try { return (await queued(origin, request)).some((item) => !ourJob(item, jobs)); }
  catch { return true; }
}
/** A job of this app runs or waits there. A queue that cannot be read says nothing here: othersWork refuses on it. */
export async function ownWork(origin: string, request: typeof fetch = fetch) {
  try { return (await queued(origin, request)).some((item) => ourJob(item, new Set())); }
  catch { return false; }
}

/** Restarts the frozen ComfyUI at `origin`; says what happened in one sentence. `jobs`: ids of this app's own jobs. */
export async function restartFrozenWorker(origin: string, env: NodeJS.ProcessEnv = process.env, now = Date.now(), jobs: Iterable<string> = [],
  deps: { request?: typeof fetch; find?: typeof workerProcess; relaunch?: typeof relaunchWorker } = {}): Promise<string> {
  let url: URL;
  try { url = new URL(origin); } catch { return "not restarted: invalid address"; }
  if (env.LOCAL_SINGLE_USER !== "1" || !LOOPBACK.has(url.hostname)) return "not restarted: only a ComfyUI on this computer is restarted";
  if (supervisedOrigin(origin, now)) return "not restarted: its supervisor owns its restarts (worker-supervised.ts)";
  if (process.platform !== "win32") return "not restarted: restart it by hand on this system";
  if (now - (restarted.get(url.origin) ?? 0) < RESTART_GAP_MS) return "not restarted: it was restarted less than 15 minutes ago";
  const port = url.port || "80", found = await (deps.find ?? workerProcess)(port);
  if (!found) return "not restarted: nothing listens there any more";
  if (await othersWork(url.origin, new Set(jobs), deps.request ?? fetch)) return "not restarted: a job of another program runs or waits on it";
  restarted.set(url.origin, now);
  return (deps.relaunch ?? relaunchWorker)(url.origin, found, env);
}

/** What a start gave back to tell whether the started program is still there. `shell`: the id is the command shell
 *  around a start script, which may end while the ComfyUI it started goes on. */
export type Launched = { pid?: number; exitCode?: number | null; shell?: boolean };
/** Whether a ComfyUI this app started still counts as being started: while its process lives, at most the time a run
 *  waits for it; without a process id, or once a script's shell ended, the time an install waits. */
export function stillStarting(at: number, launched: Launched | undefined, now: number) {
  if (launched?.exitCode != null) return false;
  const early = now - at < RELAUNCH_WAIT_MS;
  if (launched?.pid === undefined) return early;
  if (processAlive(launched.pid)) return now - at < RESTART_WAIT_MS;
  return !!launched.shell && early;
}

/** When this app stopped a ComfyUI to start it again, by address. Start and the reviver (worker-revive.ts) read it, so
 *  no second copy is launched while the new one is still opening its port. Ends when it answers, when its process is
 *  gone, when the install gave up on it, or at the latest as stillStarting says. */
const relaunches = new Map<string, { at: number } & Launched>();
const address = (origin: string) => origin.replace(/\/$/, "").toLowerCase();
export function relaunching(origin: string, now = Date.now()) {
  const mark = relaunches.get(address(origin));
  if (!mark) return false;
  if (stillStarting(mark.at, mark, now)) return true;
  relaunches.delete(address(origin));
  return false;
}
export const relaunchAnswered = (origin: string) => { relaunches.delete(address(origin)); };

/** Said when the start script of a restart ended with an error (local-comfy-start.ts keeps its exit code). */
export const SCRIPT_FAILED = "The ComfyUI start script failed, so ComfyUI did not come back. Start it again.";
/** Asked right after a restart: whether its start script has ended with an error by now. Holds on to that launch, so it
 *  still answers once a screen's look at relaunching() has dropped the mark. */
export function watchScript(origin: string) {
  const mark = relaunches.get(address(origin));
  return () => mark?.exitCode != null;
}

/** The install's wait for the ComfyUI it restarted. False: it did not come back, and the person is told to start it
 *  again, so the mark ends and their Start really launches. A failed start script ends the wait at once, with its reason. */
export async function waitForRelaunch(origin: string, deps: { answers: () => Promise<boolean>; pause: (ms: number) => Promise<unknown> }) {
  const step = 3_000, failed = watchScript(origin);
  for (let waited = 0; waited < RELAUNCH_WAIT_MS; waited += step) {
    await deps.pause(step);
    if (await deps.answers()) return true;
    if (failed()) { relaunchAnswered(origin); throw new LaunchRefused(SCRIPT_FAILED); }
  }
  relaunchAnswered(origin);
  return false;
}

/** Stops the worker found by workerProcess and starts it again: the managed HyperFlow worker through its start script,
 *  any other with the command line it ran with (for a venv, the venv's own python.exe, not the interpreter it spawned:
 *  started without the venv, ComfyUI could not import its packages). Used for a frozen worker and by a tool's Install. */
export async function relaunchWorker(origin: string, found: Found, env: NodeJS.ProcessEnv = process.env,
  deps: RelaunchDeps = {}): Promise<string> {
  /* Said before the stop, so a Start pressed at any point of it launches nothing; dated again once launched. */
  relaunches.set(address(origin), { at: Date.now() });
  try {
    const { said, launched } = await startAgain(origin, found, env, deps);
    /* The same object, not a copy: a start script's exit code is filled in on it later. */
    relaunches.set(address(origin), Object.assign(launched, { at: Date.now() }));
    return said;
  } catch (error) { relaunches.delete(address(origin)); throw error; }
}

type RelaunchDeps = { stop?: typeof stopGracefully; launch?: typeof launchOutsideServer; logged?: typeof launchLogged };
/** How long a restart looks for a start script that fails straight away, before it counts as started. */
const SCRIPT_LOOK_MS = 2_000;
async function startAgain(origin: string, found: Found, env: NodeJS.ProcessEnv, deps: RelaunchDeps): Promise<{ said: string; launched: Launched }> {
  const scripted = managedLocalComfyFamily(origin, env) === "hyperflow";
  /* Before the stop: what cannot be run again, or a list that cannot be written, leaves ComfyUI running, and the caller
     hears why. The HyperFlow worker is started by its own script, not by this line. */
  const words = scripted ? splitCommandLine(found.commandLine) : checkedCommand(found.exe, found.commandLine);
  if (!words) throw new LaunchRefused(REFUSED_RESTART);
  const [exe, ...args] = words;
  const cwd = launchFolder(found.exe, args);
  if (scripted) refreshModelList(args, cwd);
  else checkedLaunch({words: [found.exe, ...words], refusal: REFUSED_RESTART, listRefusal: REFUSED_RESTART_LIST, list: {args, cwd, script: args.find(arg => /\.py$/i.test(arg))}});
  /* Asked before the stop: the new process counts as ours only when the old one did. */
  const home = homeDir(env), ours = await ownedEngine(home, origin).catch(() => undefined);
  await (deps.stop ?? stopGracefully)(origin, found.pid, {}, found.started === undefined ? undefined : `${found.started} ${found.commandLine}`);
  if (scripted) {
    const launched = Object.assign(await startLocalComfy(origin, !!ours), { shell: true });
    for (let waited = 0; launched.pid !== undefined && launched.exitCode === undefined && waited < SCRIPT_LOOK_MS; waited += 100) await new Promise(resolve => setTimeout(resolve, 100));
    if (launched.exitCode !== undefined) throw new LaunchRefused(SCRIPT_FAILED);
    return { said: "restarted with its start script", launched };
  }
  const rest = argumentLine(args);
  if (ours) noteWorkerLaunch(origin, [rest || found.exe], home);
  const pid = found.wrapped ? await (deps.logged ?? launchLogged)([exe || found.exe, ...args], cwd, origin)
    : await (deps.launch ?? launchOutsideServer)(exe || found.exe, rest, cwd);
  if (ours) markWorkerStartedByApp(origin, home, pid);
  return { said: "restarted with the command line it ran with", launched: { pid } };
}
