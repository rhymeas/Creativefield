/* A local ComfyUI that died is started again (, user 2026-12-03: "i cant use any tool right now... no fibo no qwen
   no minimax image" - the HyperFlow worker had exited at 20:27 with no error, and nothing brought it back for ten hours).
   run-watch.ts and worker-restart.ts handle a worker that is frozen (it listens but its job hangs); this handles one that
   is gone (nothing listens on its port any more).

   Stall rule (CONVE-2997):
   - sign of life: the worker monitor's probe (every minute) answers;
   - limit: two probes in a row failed and nothing listens on the port;
   - freed: the worker is started again, the way it was started before: the HyperFlow start script, the exact command
     line it last ran with (remembered here when it was seen running), or the install remembered in comfy-install.json.
   Only on this computer (LOCAL_SINGLE_USER=1, loopback, Windows), only an enabled worker (disable it to keep it off), only
   one that answered within the last day (a worker left off for days stays off), at most once in 15 minutes, and not
   again after three starts that did not bring it back, until it answers once more. Every start is said in the log. */
import {supervisedOrigin} from "./worker-supervised";
import { existsSync, readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { launchInstall, ownRuntime, savedInstall } from "./comfy-install";
import { managedLocalComfyFamily, startLocalComfy } from "./local-comfy-start";
import { argumentLine, checkedCommand, isOwnWrapper, launchFolder, launchOutsideServer, relaunchAnswered, relaunching, splitCommandLine, stillStarting, workerProcess, type Launched } from "./worker-restart";
import { clearWorkerStoppedOnPurpose, isWorkerStoppedOnPurpose, markWorkerStartedByApp, noteWorkerLaunch } from "./app-shutdown";
// @ts-expect-error plain ESM helper shared with the start scripts
import {processAlive} from "../scripts/supervisor-lock.mjs";
import {homePath} from "./paths";
import {checkedLaunch, LaunchRefused} from "./engine/extra-models";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
export const REVIVE_GAP_MS = 15 * 60_000;
export const REVIVE_WITHIN_MS = 24 * 60 * 60_000;
export const REVIVE_TRIES = 3;

type Remembered = { exe: string; commandLine: string };
const commandsFile = () => homePath("worker-commands.json");
const key = (origin: string) => origin.replace(/\/$/, "").toLowerCase();
function commands(): Record<string, Remembered> { try { return JSON.parse(readFileSync(commandsFile(), "utf8")) as Record<string, Remembered>; } catch { return {}; } }
/** Only one that passes the check (worker-restart.ts; it may be older than the check); another stays in the file. */
export function rememberedCommand(origin: string): Remembered | undefined {
  const command = commands()[key(origin)];
  return command && checkedCommand(command.exe, command.commandLine) ? command : undefined;
}

/** Only a previously observed Python ComfyUI on this exact port may be replayed at login.
 * Other local tools (including test servers) also appear in the worker inventory. */
export function comfyCommand(command:Remembered,port:string){
  const [exe,...args]=splitCommandLine(command.commandLine);
  if(exe?.toLowerCase()!==command.exe.toLowerCase()||!/[\\/]python(?:w)?\.exe$/i.test(exe))return false;
  const script=args[0]==="-s"?args[1]:args[0];
  if(!script||!/(^|[\\/])main\.py$/i.test(script))return false;
  const at=args.indexOf("--port"),listen=args.indexOf("--listen");
  return (at<0?"8188":args[at+1])===port && (listen<0||LOOPBACK.has(args[listen+1]));
}

export type ReviveWorker = { origin: string; kind?: string; enabled?: boolean; inventory?: { online?: boolean; probeFailures?: number; lastOnlineAt?: string } };
export type ReviveInput = { worker: ReviveWorker; env: NodeJS.ProcessEnv; platform: NodeJS.Platform; now: number; lastStart?: number; starts: number; startable: boolean; stoppedOnPurpose?: boolean };

/** Why this worker is not started again now, or undefined when it should be. */
export function reviveRefusal({ worker, env, platform, now, lastStart, starts, startable, stoppedOnPurpose }: ReviveInput): string | undefined {
  let url: URL;
  try { url = new URL(worker.origin); } catch { return "invalid address"; }
  if (env.LOCAL_SINGLE_USER !== "1" || worker.kind !== "local" || !LOOPBACK.has(url.hostname)) return "only a ComfyUI on this computer is started";
  if (worker.enabled === false) return "disabled";
  if (stoppedOnPurpose) return "stopped on purpose";
  if (platform !== "win32") return "start it by hand on this system";
  const inventory = worker.inventory ?? {};
  if (inventory.online) return "online";
  if ((inventory.probeFailures ?? 0) < 2) return "waits for a second failed probe";
  const last = inventory.lastOnlineAt ? Date.parse(inventory.lastOnlineAt) : NaN;
  if (!Number.isFinite(last) || now - last > REVIVE_WITHIN_MS) return "has not answered for a day: left off";
  if (lastStart !== undefined && now - lastStart < REVIVE_GAP_MS) return "started less than 15 minutes ago";
  if (starts >= REVIVE_TRIES) return `did not come back after ${REVIVE_TRIES} starts`;
  if (!startable) return "no way to start it is known";
  return undefined;
}

/** A start script runs through a command shell (local-comfy-start.ts): the starter's own answer, marked as that, so its
 *  exit code arrives here. When the starter launched nothing, that is said on. */
const withScript = (origin: string) => ({ says: "with its start script", start: async (): Promise<Launched | "already_starting"> => {
  const started = await startLocalComfy(origin);
  return started.state === "already_starting" ? started.state : Object.assign(started, { shell: true });
} });

export const REFUSED_COMMAND = "CreativeField did not start ComfyUI: its last start command uses a folder or option CreativeField cannot check. Start ComfyUI yourself.";

/** How this worker is started again: its start script, its last command line, or its remembered install. */
export function startMethod(origin: string, env: NodeJS.ProcessEnv = process.env, boot=false): { says: string; start: () => Promise<Launched | "already_starting" | void> } | undefined {
  const family = managedLocalComfyFamily(origin, env);
  if (family === "hyperflow" || (boot && family==="default" && env.COMFYFIELD_COMFY_START_SCRIPT?.trim())) return withScript(origin);
  const saved = savedInstall(origin);
  /* The own engine is started from its install, with arguments made now: its last command line is not replayed. */
  const own = !!saved && ownRuntime(saved.install.home), stored = commands()[key(origin)];
  /* The app's own command shell, recorded by an earlier look: the remembered install starts the same ComfyUI. */
  const wrapper = !!saved && !!stored && isOwnWrapper(stored.commandLine);
  const command = own || wrapper ? undefined : rememberedCommand(origin);
  /* Said, and nothing else is started in its place. */
  if (!own && !wrapper && !command && stored) return { says: "not by itself", start: async () => { throw new LaunchRefused(REFUSED_COMMAND); } };
  if (command && existsSync(command.exe) && (!boot||comfyCommand(command,new URL(origin).port))) {
    const [exe, ...args] = splitCommandLine(command.commandLine);
    /* Never the stored line itself: the program gets exactly the words that were checked. */
    const rest = argumentLine(args);
    return { says: "with the command line it last ran with", start: async () => {
      const script = args.find(arg => /\.py$/i.test(arg)), cwd = launchFolder(command.exe, args);
      checkedLaunch({words: [command.exe, exe, ...args], refusal: REFUSED_COMMAND, list: {args, cwd, script}});
      noteWorkerLaunch(origin, [rest || command.exe], env.COMFYFIELD_HOME);
      const pid = await launchOutsideServer(exe || command.exe, rest, cwd);
      markWorkerStartedByApp(origin, env.COMFYFIELD_HOME, pid);
      return { pid };
    } };
  }
  if (saved) return { says: "from its remembered install", start: async () => launchInstall(saved.install, origin).child };
  if (family === "default" && (env.COMFY_HOME?.trim() || env.COMFYFIELD_COMFY_START_SCRIPT?.trim())) return withScript(origin);
  return undefined;
}

type Start = { at: number; count: number; failed?: boolean; launched?: Launched };

/* When Start (open) launches again after the last launch, while nothing listens on the port:

   what the launch gave back    its process   "being started"     Start launches again
   id of the program itself     lives         until 10 minutes    after 10 minutes
   id of the program itself     gone          ends at once        at once
   shell of a start script      lives         until 10 minutes    after 10 minutes
   shell of a start script      gone, code 0  until 3 minutes     after 15 minutes
   shell of a start script      ended, error  ends at once        at once
   no process id                unknown       until 3 minutes     after 15 minutes
   start failed                 -             ends at once        at once
   starter launched nothing     -             no new start        as the starter decides

   A script may detach ComfyUI and end cleanly, so a gone shell proves nothing; one that ends with an error started
   nothing. Once the worker answered, the start is forgotten.
   The monitor (afterProbe) keeps its own 15 minutes. */
/** The two "after 15 minutes" rows: a copy may still come up although nothing is known to run. */
function mayStillComeUp(last: Start | undefined, now: number) {
  if (!last || last.failed || now - last.at >= REVIVE_GAP_MS || last.launched?.exitCode != null) return false;
  const pid = last.launched?.pid;
  return pid === undefined || (!!last.launched!.shell && !processAlive(pid));
}

/** The worker monitor's side: what it saw running is remembered, what died is started again. */
export class WorkerReviver {
  private launching=new Set<string>();
  /** A fresh app session intentionally reopens workers stopped by Quit.
   * Do not use stale inventory, the crash age limit or the previous session's stop marker. */
  async open(worker:ReviveWorker){
    const env=this.deps.env??process.env;
    if(env.LOCAL_SINGLE_USER!=="1"||(this.deps.platform??process.platform)!=="win32"||
       worker.kind!=="local"||!worker.enabled)return;
    const origin=key(worker.origin);
    if(!/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(origin))return;
    /* Being started by this app: its port is not open yet, and a second copy must not start. */
    if(this.beingStarted(origin))return "already_starting";
    const method=(this.deps.method??startMethod)(origin,env,true);
    if(!method)return;
    const url=new URL(origin),port=url.port;
    if(this.launching.has(port))return "already_starting";
    this.launching.add(port);
    try{
      if(supervisedOrigin(origin)||await (this.deps.listening??listens)(port,url.hostname==="[::1]"?"::1":"127.0.0.1"))return "already_online";
      /* Asked again: the monitor may have launched while the port was tested. */
      const now=(this.deps.now??Date.now)();
      if(this.beingStarted(origin)||mayStillComeUp(this.starts.get(origin),now))return "already_starting";
      const before=this.starts.get(origin),start={at:now,count:1} as Start;
      this.starts.set(origin,start);
      const launched=await method.start();
      if(launched==="already_starting"){this.restore(origin,before);return launched;}
      start.launched=launched||undefined;
      (this.deps.markStarted??(target=>markWorkerStartedByApp(target,env.COMFYFIELD_HOME)))(origin);
      (this.deps.log??console.log)(`[workers] Started ${origin} ${method.says}`);
      return "launch_requested";
    }catch(error){
      this.starts.delete(origin);
      throw error;
    }finally{this.launching.delete(port);}
  }
  private starts = new Map<string, Start>();
  /** Nothing was launched after all: the start noted before stands again. */
  private restore(origin: string, before: Start | undefined) {
    if (before) this.starts.set(origin, before); else this.starts.delete(origin);
  }
  /** For Start and the screens: this app is starting it again, so nothing is asked of the person until it answers, its
   *  process is gone or the wait for it is over (worker-restart.ts). */
  beingStarted(origin: string) {
    const now = (this.deps.now ?? Date.now)(), last = this.starts.get(key(origin));
    return relaunching(origin, now) || (!!last && !last.failed && stillStarting(last.at, last.launched, now));
  }
  private noted = new Set<string>();
  constructor(private deps: { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; now?: () => number; listening?: (port: string) => Promise<boolean>; method?: typeof startMethod; note?: (origin: string) => Promise<void>; log?: (line: string) => void; isStopped?: (origin: string) => boolean; clearStopped?: (origin: string) => void; markStarted?: (origin: string) => void } = {}) {}

  /** After each probe. Resolves with what was done, for the log and the tests. */
  async afterProbe(worker: ReviveWorker): Promise<string | undefined> {
    const env = this.deps.env ?? process.env, origin = key(worker.origin);
    const isStopped = this.deps.isStopped ?? (target => isWorkerStoppedOnPurpose(target, env.COMFYFIELD_HOME));
    const clearStopped = this.deps.clearStopped ?? (target => clearWorkerStoppedOnPurpose(target, env.COMFYFIELD_HOME));
    const markStarted = this.deps.markStarted ?? (target => markWorkerStartedByApp(target, env.COMFYFIELD_HOME));
    if (worker.inventory?.online) {
      /* A first failed probe still reads online (workers.ts): only a real answer ends a start. */
      if (!worker.inventory.probeFailures) { this.starts.delete(origin); relaunchAnswered(origin); }
      clearStopped(worker.origin);
      if (!this.noted.has(origin) && env.LOCAL_SINGLE_USER === "1" && worker.kind === "local" && managedLocalComfyFamily(worker.origin, env) !== "hyperflow") {
        this.noted.add(origin);
        await (this.deps.note ?? noteRunning)(worker.origin).catch(() => undefined);
      }
      return undefined;
    }
    /* A worker with a supervisor of its own (worker-supervised.ts) is started again by it, never twice. */
    if (supervisedOrigin(worker.origin)) return undefined;
    const method = (this.deps.method ?? startMethod)(worker.origin, env), now = (this.deps.now ?? Date.now)(), last = this.starts.get(origin);
    const refusal = reviveRefusal({ worker, env, platform: this.deps.platform ?? process.platform, now, lastStart: last?.at, starts: last?.count ?? 0, startable: !!method, stoppedOnPurpose: isStopped(worker.origin) });
    if (refusal || relaunching(origin, now)) return undefined;
    const port = new URL(worker.origin).port || "80";
    /* Something still listens: a frozen worker, which run-watch's restart handles; two copies would fight over the GPU. */
    if (await (this.deps.listening ?? listens)(port).catch(() => true)) return undefined;
    /* Start may have launched while the port was tested. */
    if (this.starts.get(origin) !== last) return undefined;
    const start: Start = { at: now, count: (last?.count ?? 0) + 1 };
    this.starts.set(origin, start);
    const log = this.deps.log ?? console.warn;
    try {
      const launched = await method!.start();
      if (launched === "already_starting") { this.restore(origin, last); return undefined; }
      start.launched = launched || undefined;
      markStarted(worker.origin);
      const line = `Unblocker: ${worker.origin} stopped answering and nothing listened on its port; started it again ${method!.says}.`;
      log(line);return line;
    } catch (error) {
      this.starts.get(origin)!.failed = true;
      const line = `Unblocker: ${worker.origin} stopped answering; starting it again ${method!.says} failed: ${(error as Error).message}`;
      log(line);return line;
    }
  }
}

/** Whether anything accepts connections on this port of this computer: refused means nothing listens (a dead worker);
 *  a connection, or no answer within two seconds, counts as something there. (Asking the operating system through
 *  PowerShell failed outright when nothing listened, and that read as "still there": 2026-12-03, 8188 stayed down.) */
export function listens(port: string, host = "127.0.0.1"): Promise<boolean> {
  return new Promise(resolve => {
    const socket = createConnection({ port: Number(port), host });
    const done = (there: boolean) => { socket.destroy(); resolve(there); };
    socket.setTimeout(2_000, () => done(true));
    socket.once("connect", () => done(true));
    socket.once("error", error => done((error as NodeJS.ErrnoException).code !== "ECONNREFUSED"));
  });
}

/** Remembers the command line a local ComfyUI runs with, so it can be started the same way if it dies. */
export async function noteRunning(origin: string, find: typeof workerProcess = workerProcess) {
  if (process.platform !== "win32") return;
  const port = new URL(origin).port || "80", found = await find(port);
  if (!found) return;
  const all = commands();
  /* Started by this app with its log: the remembered install starts it the same way, so no command line is kept. */
  if (found.wrapped && savedInstall(origin)) {
    if (!all[key(origin)]) return;
    delete all[key(origin)];
    await writeFile(commandsFile(), JSON.stringify(all, null, 2));
    return;
  }
  const next = { exe: found.exe, commandLine: found.commandLine };
  if (all[key(origin)]?.commandLine === next.commandLine) return;
  await mkdir(path.dirname(commandsFile()), { recursive: true });
  await writeFile(commandsFile(), JSON.stringify({ ...all, [key(origin)]: next }, null, 2));
}
