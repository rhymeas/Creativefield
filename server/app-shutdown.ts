/* Clean local shutdown (,): remembers which local ComfyUI workers CreativeField itself started
   and which were stopped on purpose, so Quit unloads and cleanly stops only CreativeField-started
   workers, leaves every other ComfyUI alone, and keeps WorkerReviver from bringing them right back. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Pool } from "pg";
import { lookOnce, noteLaunch, ownedEngine, QUIT_LOOK_MS, recordedOrigins, stopProven, writeDownEngine } from "../scripts/engine-owner.mjs";
import { supervisedOrigin } from "./worker-supervised";
import {homeDir} from "./paths";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

const resolveHomeDir = (override?: string): string => homeDir(process.env, override);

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

/** Before a start: written down at once, so a quit in the first seconds still ends it. `has`: words of its command line. */
export function noteWorkerLaunch(origin: string, has: string[], homeDir?: string): void {
  if (!isLoopbackOrigin(origin)) return;
  markWorkerStartedByApp(origin, homeDir);
  try { noteLaunch(resolveHomeDir(homeDir), origin, has); } catch { /* the start goes on; the exact record follows */ }
}

/** `pid`: the process just started. It is written down with its start time and command line; only that proves later
 *  that an engine is ours (scripts/engine-owner.mjs). */
export function markWorkerStartedByApp(origin: string, homeDir?: string, pid?: number): void {
  if (!isLoopbackOrigin(origin)) return;
  const target = normalizeOrigin(origin);
  if (pid) void writeDownEngine(resolveHomeDir(homeDir), target, pid).catch(() => false);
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
  ownedProcess?: (homeDir: string, origin: string) => Promise<number | undefined>;
  /** False: not shown to be gone; the engine stays written down. */
  stopProcess?: (origin: string, pid: number) => Promise<boolean | void>;
  isSupervised?: (origin: string) => boolean;
  log?: (line: string) => void;
};

export type ShutdownLocalWorkersResult = {
  unloaded: string[];
  stopped: string[];
};

/** Unload and cleanly stop the local workers CreativeField started itself; a found or added ComfyUI is left alone. */
export async function shutdownLocalWorkers(options: ShutdownLocalWorkersOptions = {}): Promise<ShutdownLocalWorkersResult> {
  const env = options.env ?? process.env;
  if (env.LOCAL_SINGLE_USER !== "1") return { unloaded: [], stopped: [] };
  const platform = options.platform ?? process.platform;
  const homeDir = resolveHomeDir(options.homeDir ?? env.COMFYFIELD_HOME);
  const request = options.request ?? fetch;
  /* One question to the system for all engines. */
  const look = lookOnce({ timeout: QUIT_LOOK_MS });
  const ownedProcess = options.ownedProcess ?? ((home: string, origin: string) => ownedEngine(home, origin, look));
  const stopProcess = options.stopProcess ?? (async (origin: string, pid: number) => {
    const proven = (await look(new URL(origin).port || "80")).processes.get(pid);
    await request(`${origin}/free`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ unload_models: true, free_memory: true }), signal: AbortSignal.timeout(2_000) }).catch(() => undefined);
    return !proven || stopProven(proven);
  });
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
  const port = (origin: string) => new URL(origin).port || "80";
  for (const origin of [...listAppStartedWorkers(homeDir), ...recordedOrigins(homeDir)]) {
    if (![...targets.keys()].some(known => port(known) === port(origin))) targets.set(origin, { origin, apiPrefix: "" });
  }

  const unloaded: string[] = [];
  const stopped: string[] = [];

  await Promise.allSettled([...targets.entries()].map(async ([norm, target]) => {
    const pid = await ownedProcess(homeDir, target.origin).catch(() => undefined);
    if (!pid) return;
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

    if (platform === "win32" && !isSupervised(target.origin)) {
      if (await stopProcess(target.origin, pid).then(done => done !== false, () => false)) {
        stopped.push(norm);
        log(`[quit] Stopped local worker ${norm}`);
        markWorkerStoppedOnPurpose(norm, homeDir);
      } else log(`[quit] Could not stop local worker ${norm}; it stays written down`);
      return;
    }

    await unload();
  }));

  return { unloaded: unloaded.sort(), stopped: stopped.sort() };
}
