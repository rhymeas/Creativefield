/* Clean local shutdown (,): remembers which local ComfyUI workers CreativeField itself started
   and which were stopped on purpose, so Quit unloads every local worker, cleanly stops only CreativeField-started
   workers, and keeps WorkerReviver from bringing them right back. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Pool } from "pg";
import { stopGracefully, workerProcess } from "./worker-restart";
import { supervisedOrigin } from "./worker-supervised";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

function resolveHomeDir(homeDir?: string): string {
  return path.resolve(homeDir?.trim() || process.env.COMFYFIELD_HOME?.trim() || ".comfyfield");
}

export function normalizeOrigin(origin: string): string {
  try {
    return new URL(origin).origin.toLowerCase();
  } catch {
    return origin.replace(/\/$/, "").toLowerCase();
  }
}

export function isLoopbackOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && LOOPBACK.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function readOriginList(file: string): string[] {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((item): item is string => typeof item === "string" && isLoopbackOrigin(item)).map(normalizeOrigin))];
  } catch {
    return [];
  }
}

function writeOriginList(file: string, origins: readonly string[]): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify([...new Set(origins)], null, 2)}\n`, "utf8");
}

const startedFile = (homeDir?: string) => path.join(resolveHomeDir(homeDir), "started-workers.json");
const stoppedFile = (homeDir?: string) => path.join(resolveHomeDir(homeDir), "worker-stopped.json");

export function listAppStartedWorkers(homeDir?: string): string[] {
  return readOriginList(startedFile(homeDir));
}

export function markWorkerStartedByApp(origin: string, homeDir?: string): void {
  if (!isLoopbackOrigin(origin)) return;
  const target = normalizeOrigin(origin);
  const started = readOriginList(startedFile(homeDir));
  if (!started.includes(target)) writeOriginList(startedFile(homeDir), [...started, target]);
  const stopped = readOriginList(stoppedFile(homeDir));
  if (stopped.includes(target)) writeOriginList(stoppedFile(homeDir), stopped.filter(item => item !== target));
}

export function markWorkerStoppedOnPurpose(origin: string, homeDir?: string): void {
  if (!isLoopbackOrigin(origin)) return;
  const target = normalizeOrigin(origin);
  const started = readOriginList(startedFile(homeDir));
  if (started.includes(target)) writeOriginList(startedFile(homeDir), started.filter(item => item !== target));
  const stopped = readOriginList(stoppedFile(homeDir));
  if (!stopped.includes(target)) writeOriginList(stoppedFile(homeDir), [...stopped, target]);
}

export function clearWorkerStoppedOnPurpose(origin: string, homeDir?: string): void {
  if (!isLoopbackOrigin(origin)) return;
  const target = normalizeOrigin(origin);
  const stopped = readOriginList(stoppedFile(homeDir));
  if (stopped.includes(target)) writeOriginList(stoppedFile(homeDir), stopped.filter(item => item !== target));
}

export function isWorkerStoppedOnPurpose(origin: string, homeDir?: string): boolean {
  if (!isLoopbackOrigin(origin)) return false;
  const target = normalizeOrigin(origin);
  return existsSync(stoppedFile(homeDir)) && readOriginList(stoppedFile(homeDir)).includes(target);
}

export type ShutdownLocalWorkersOptions = {
  pool?: Pick<Pool, "query">;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDir?: string;
  request?: typeof fetch;
  findProcess?: (port: string) => Promise<{ pid: number; commandLine?: string; exe?: string } | undefined>;
  stopProcess?: (origin: string, pid: number) => Promise<void>;
  isSupervised?: (origin: string) => boolean;
  log?: (line: string) => void;
};

export type ShutdownLocalWorkersResult = {
  unloaded: string[];
  stopped: string[];
};

/** Unload every reachable loopback local worker and cleanly stop only the ones CreativeField started itself. */
export async function shutdownLocalWorkers(options: ShutdownLocalWorkersOptions = {}): Promise<ShutdownLocalWorkersResult> {
  const env = options.env ?? process.env;
  if (env.LOCAL_SINGLE_USER !== "1") return { unloaded: [], stopped: [] };
  const platform = options.platform ?? process.platform;
  const homeDir = resolveHomeDir(options.homeDir ?? env.COMFYFIELD_HOME);
  const request = options.request ?? fetch;
  const findProcess = options.findProcess ?? workerProcess;
  const stopProcess = options.stopProcess ?? ((origin: string, pid: number) => stopGracefully(origin, pid));
  const isSupervised = options.isSupervised ?? ((origin: string) => supervisedOrigin(origin));
  const log = options.log ?? console.log;

  const targets = new Map<string, { origin: string; apiPrefix: string }>();
  if (options.pool) {
    try {
      const rows = (await options.pool.query("SELECT origin, api_prefix, kind FROM workers WHERE kind='local'")).rows as Array<{ origin?: string; api_prefix?: string | null }>;
      for (const row of rows) {
        if (row.origin && isLoopbackOrigin(row.origin)) {
          const norm = normalizeOrigin(row.origin);
          if (!targets.has(norm)) targets.set(norm, { origin: norm, apiPrefix: row.api_prefix ?? "" });
        }
      }
    } catch {
      /* Database may already be closing or unreachable; still stop workers we launched. */
    }
  }
  const appStarted = new Set(listAppStartedWorkers(homeDir));
  for (const origin of appStarted) {
    if (!targets.has(origin)) targets.set(origin, { origin, apiPrefix: "" });
  }

  const unloaded: string[] = [];
  const stopped: string[] = [];

  await Promise.allSettled([...targets.entries()].map(async ([norm, target]) => {
    const startedByApp = appStarted.has(norm);
    const unload = async () => {
      try {
        const res = await request(`${target.origin}${target.apiPrefix}/free`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ unload_models: true, free_memory: true }),
          signal: AbortSignal.timeout(5_000),
        });
        if (res.ok) unloaded.push(norm);
      } catch {
        /* Worker is offline or refused connection. */
      }
    };

    if (startedByApp && platform === "win32" && !isSupervised(target.origin)) {
      const port = new URL(target.origin).port || "80";
      const found = await findProcess(port).catch(() => undefined);
      if (found?.pid) {
        await stopProcess(target.origin, found.pid).catch(() => undefined);
        stopped.push(norm);
        log(`[quit] Stopped local worker ${norm}`);
      } else {
        await unload();
      }
      markWorkerStoppedOnPurpose(norm, homeDir);
      return;
    }

    await unload();
  }));

  return { unloaded: unloaded.sort(), stopped: stopped.sort() };
}
