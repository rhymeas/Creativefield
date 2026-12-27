// Detached cleanup for Ctrl+C and Windows console-close (X) exit (,).
// Plain ESM so it runs quickly outside the closing console without TypeScript compilation.
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { hiddenControl } from "./postgres-lifecycle.mjs";
import { pgBinaries, plainData } from "./plain-path.mjs";
import { afterOwnStart } from "./start-owner.mjs";

const execFileAsync = promisify(execFile);
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const GRACE_MS = 5_000;

function isLoopbackOrigin(origin) {
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && LOOPBACK.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function normalizeOrigin(origin) {
  try {
    return new URL(origin).origin.toLowerCase();
  } catch {
    return String(origin).replace(/\/$/, "").toLowerCase();
  }
}

function readOriginList(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((item) => typeof item === "string" && isLoopbackOrigin(item)).map(normalizeOrigin))];
  } catch {
    return [];
  }
}

function writeOriginList(file, origins) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify([...new Set(origins)], null, 2)}\n`, "utf8");
}

function defaultAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error?.code === "EPERM"; }
}

async function defaultFindWorkerProcess(port) {
  const script = `$c=Get-NetTCPConnection -LocalPort ${Number(port)} -State Listen -ErrorAction SilentlyContinue|Select-Object -First 1;if($c){$all=@{};`
    + `Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CommandLine,ExecutablePath|ForEach-Object{$all[[int]$_.ProcessId]=$_};$p=$all[[int]$c.OwningProcess];`
    + String.raw`$py=([regex]::Match([string]$p.CommandLine,'[^\\/\s\x22]+\.py')).Value;while`
    + `($py){$q=$all[[int]$p.ParentProcessId];if($q -and ([string]$q.CommandLine).Contains($py)){$p=$q}else{break}};`
    + `@{pid=$p.ProcessId;commandLine=$p.CommandLine;exe=$p.ExecutablePath}|ConvertTo-Json -Compress};exit 0`;
  const { stdout } = await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout: 60_000 });
  const found = stdout.trim() ? JSON.parse(stdout) : undefined;
  return found?.pid ? found : undefined;
}

function defaultRunPgCtl(file, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, hiddenControl);
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve();
    };
    const timer = setTimeout(() => { child.kill(); finish(new Error("PostgreSQL stop timed out")); }, 35_000);
    child.on("error", finish);
    child.on("exit", (code) => finish(code === 0 ? null : new Error(`PostgreSQL stop exited ${code}`)));
  });
}

async function unloadOrigin(origin, request) {
  try {
    const res = await request(`${origin}/free`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ unload_models: true, free_memory: true }),
      signal: AbortSignal.timeout(5_000),
    });
    return !!res?.ok;
  } catch {
    return false;
  }
}

export async function runShutdownCleanup(options = {}, deps = {}) {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const homeDir = options.homeDir ? path.resolve(options.homeDir) : path.resolve(env.COMFYFIELD_HOME?.trim() || ".comfyfield");
  const request = deps.request ?? fetch;
  const findProcess = deps.findProcess ?? defaultFindWorkerProcess;
  const killTask = deps.killTask ?? ((args) => execFileAsync("taskkill.exe", args, { windowsHide: true, timeout: 20_000 }));
  const isAlive = deps.isAlive ?? defaultAlive;
  const wait = deps.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const read = deps.readFile ?? readFile;
  const canonical = deps.realpath ?? realpath;
  const binaries = deps.binaries ?? (() => pgBinaries(homeDir));
  const execPgCtl = deps.execPgCtl ?? defaultRunPgCtl;
  const log = deps.log ?? console.log;

  const terminatePid = async (pid) => {
    if (!Number.isInteger(pid) || pid <= 0 || !isAlive(pid)) return false;
    if (platform === "win32") {
      await killTask(["/PID", String(pid), "/T"]).catch(() => undefined);
      for (let waited = 0; waited < GRACE_MS && isAlive(pid); waited += 250) await wait(250);
      if (isAlive(pid)) await killTask(["/PID", String(pid), "/T", "/F"]).catch(() => undefined);
      return true;
    }
    try { process.kill(pid, "SIGTERM"); } catch { /* ignore */ }
    for (let waited = 0; waited < GRACE_MS && isAlive(pid); waited += 250) await wait(250);
    if (isAlive(pid)) { try { process.kill(pid, "SIGKILL"); } catch { /* ignore */ } }
    return true;
  };

  let serverStopped = false;
  if (Number.isInteger(options.serverPid) && options.serverPid > 0) {
    serverStopped = await terminatePid(options.serverPid);
  }

  const startedFile = path.join(homeDir, "started-workers.json");
  const stoppedFile = path.join(homeDir, "worker-stopped.json");
  const appStarted = readOriginList(startedFile);
  const configured = [env.COMFYFIELD_COMFY_ORIGIN?.trim() || "http://127.0.0.1:8188", env.COMFYFIELD_HYPERFLOW_ORIGIN?.trim()]
    .filter((origin) => origin && isLoopbackOrigin(origin))
    .map(normalizeOrigin);
  const allTargets = [...new Set([...appStarted, ...configured])];
  const appSet = new Set(appStarted);
  const unloaded = [];
  const stoppedWorkers = [];

  await Promise.allSettled(allTargets.map(async (origin) => {
    if (appSet.has(origin) && platform === "win32") {
      await unloadOrigin(origin, request);
      const port = new URL(origin).port || "80";
      const found = await findProcess(port).catch(() => undefined);
      if (found?.pid) {
        await terminatePid(found.pid);
        stoppedWorkers.push(origin);
        log(`[cleanup] Stopped local worker ${origin}`);
      }
      const nextStopped = [...readOriginList(stoppedFile), origin];
      writeOriginList(stoppedFile, nextStopped);
      return;
    }
    if (await unloadOrigin(origin, request)) unloaded.push(origin);
    if (appSet.has(origin)) writeOriginList(stoppedFile, [...readOriginList(stoppedFile), origin]);
  }));

  if (existsSync(startedFile)) writeOriginList(startedFile, []);

  let postgresStopped = false;
  if (options.pgDir) {
    const pgDir = path.resolve(options.pgDir);
    const pidFile = path.join(pgDir, "postmaster.pid");
    try {
      const text = await read(pidFile, "utf8");
      const lines = text.trim().split(/\r?\n/);
      const pid = Number(lines[0]);
      const dir = await canonical(lines[1]);
      const expectedDir = await canonical(pgDir);
      const pidPort = Number(lines[3]);
      const key = (value) => (platform === "win32" ? value.toLowerCase() : value);
      if (Number.isInteger(pid) && pid > 0 && key(dir) === key(expectedDir) && (!options.pgPort || pidPort === Number(options.pgPort))) {
        const { pg_ctl } = await binaries();
        await execPgCtl(pg_ctl, ["-D", deps.binaries ? expectedDir : plainData(pgDir), "-m", "fast", "-w", "-t", "30", "stop"]).catch(async () => {
          try { await read(pidFile, "utf8"); } catch (error) { if (error?.code === "ENOENT") return; }
        });
        postgresStopped = true;
      }
    } catch {
      /* Missing or non-owned postmaster.pid: nothing to stop. */
    }
  }

  return { serverStopped, unloaded: unloaded.sort(), stoppedWorkers: stoppedWorkers.sort(), postgresStopped };
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--home") out.homeDir = argv[++i];
    else if (flag === "--pg-dir") out.pgDir = argv[++i];
    else if (flag === "--pg-port") out.pgPort = Number(argv[++i]);
    else if (flag === "--server-pid") out.serverPid = Number(argv[++i]);
    else if (flag === "--token") out.token = argv[++i];
  }
  return out;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const options = parseArgs(process.argv.slice(2));
  // Waits for its own start to end, then cleans up what that start left behind (a clean stop leaves nothing).
  // A newer start on this folder owns everything in it: then this helper ends without touching anything.
  const home = path.resolve(options.homeDir ?? (process.env.COMFYFIELD_HOME?.trim() || ".comfyfield"));
  await afterOwnStart(home, options.token, () => runShutdownCleanup(options)).catch(() => process.exit(1));
}
