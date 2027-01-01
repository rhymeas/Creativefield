import { spawn, type ChildProcess } from "node:child_process";
import { access } from "node:fs/promises";
import path from "node:path";
import { markWorkerStartedByApp, noteWorkerLaunch } from "./app-shutdown";

/** `pid`: the command shell that runs the start script, when this call launched one. */
export type LocalComfyStartResult = { state: "launch_requested" | "already_starting"; pid?: number };
/** `own`: false when the person's own ComfyUI is started again; it does not become this app's. */
export type LocalComfyStarter = (origin: string, own?: boolean) => Promise<LocalComfyStartResult>;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

function matchesLoopbackOrigin(origin: string, configuredOrigin: string): boolean {
  try {
    const url = new URL(origin);
    const configured = new URL(configuredOrigin);
    return url.protocol === "http:" && configured.protocol === "http:" && LOOPBACK.has(url.hostname) && LOOPBACK.has(configured.hostname) && !url.username && !url.password && !configured.username && !configured.password && url.pathname === "/" && configured.pathname === "/" && !url.search && !url.hash && !configured.search && !configured.hash && (url.port || "80") === (configured.port || "80");
  } catch {
    return false;
  }
}

export function managedLocalComfyFamily(origin: string, env: NodeJS.ProcessEnv = process.env) {
  const hyperflowOrigin = env.COMFYFIELD_HYPERFLOW_ORIGIN?.trim();
  if (hyperflowOrigin && env.COMFYFIELD_HYPERFLOW_START_SCRIPT?.trim() && matchesLoopbackOrigin(origin, hyperflowOrigin)) return "hyperflow";
  if (matchesLoopbackOrigin(origin, env.COMFYFIELD_COMFY_ORIGIN?.trim() || "http://127.0.0.1:8188")) return "default";
}

export function managedLocalComfyOrigin(origin: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return managedLocalComfyFamily(origin, env) !== undefined;
}

export function createLocalComfyStarter(options: {
  root?: string;
  platform?: NodeJS.Platform;
  now?: () => number;
  launch?: (command: string, args: string[], options: Parameters<typeof spawn>[2]) => ChildProcess;
  env?: NodeJS.ProcessEnv;
  onStarted?: (origin: string, pid?: number) => void;
  onLaunch?: (origin: string, has: string[]) => void;
} = {}): LocalComfyStarter {
  const root = options.root ?? process.cwd();
  const platform = options.platform ?? process.platform;
  const now = options.now ?? Date.now;
  const launch = options.launch ?? spawn;
  const env = options.env ?? process.env;
  const onStarted = options.onStarted ?? (options.launch ? undefined : (origin: string, pid?: number) => markWorkerStartedByApp(origin, env.COMFYFIELD_HOME, pid));
  const onLaunch = options.onLaunch ?? (options.launch ? undefined : (origin: string, has: string[]) => noteWorkerLaunch(origin, has, env.COMFYFIELD_HOME));
  const lastLaunch = new Map<string, number>();

  return async (origin, own = true) => {
    const family = managedLocalComfyFamily(origin, env);
    if (!family) throw new Error("The managed starter only supports configured local ComfyUI workers.");
    if (platform !== "win32") throw new Error("Start ComfyUI on this computer, then check the worker again.");
    const current = now();
    const last = lastLaunch.get(family);
    if (last !== undefined && current - last < 30_000) return { state: "already_starting" };

    const configuredScript = family === "hyperflow" ? env.COMFYFIELD_HYPERFLOW_START_SCRIPT : env.COMFYFIELD_COMFY_START_SCRIPT;
    const script = path.resolve(configuredScript?.trim() || path.join(root, "scripts", "start-comfy.bat"));
    // cmd.exe interprets these characters even inside quotes. A local operator
    // may choose a script, but never inject extra shell commands through its path.
    if(/["%&|<>^!\r\n]/.test(script) || !/\.(?:bat|cmd)$/i.test(script))throw new Error("Invalid local ComfyUI startup script path.");
    lastLaunch.set(family, current);
    try {
      await access(script);
      const command = process.env.ComSpec ?? "cmd.exe";
      if (own) onLaunch?.(origin, [script]);
      let pid: number | undefined;
      await new Promise<void>((resolve, reject) => {
        const child = launch(command, ["/d", "/s", "/c", script.includes(" ")?`"${script}"`:script], {
          cwd: root,
          detached: true,
          stdio: "ignore",
          windowsHide: true,
        });
        child.once("error", reject);
        child.once("spawn", () => { child.unref(); pid = child.pid; if (own) onStarted?.(origin, pid); resolve(); });
      });
      return { state: "launch_requested", ...(pid ? { pid } : {}) };
    } catch (error) {
      lastLaunch.delete(family);
      throw error;
    }
  };
}

export const startLocalComfy = createLocalComfyStarter();
