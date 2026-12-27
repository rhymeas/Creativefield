// One-command start for the downloadable package.
//
//   npm start        (runs node scripts/start-local.mjs)
//
// Runs setup first if needed, starts the embedded PostgreSQL, starts the
// app server against .comfyfield/app.env, waits for /api/v1/health and
// opens the browser. Ctrl+C stops server and database cleanly.

import {createPersistentPostgres} from "./postgres-lifecycle.mjs";
import {runShutdownCleanup} from "./shutdown-cleanup.mjs";
import { existsSync } from "node:fs";
import { readFile, rename } from "node:fs/promises";
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ensureUsable, pagesBuilt } from "./install-health.mjs";
import { requireSupportedNode, UNFINISHED_DATABASE, SERVER_PORT, parseEnvContent, pgPort, resolveHomeDir } from "./local-setup-lib.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const homeDir = resolveHomeDir(projectRoot);
const pgDataDir = path.join(homeDir, "postgres");
const envPath = path.join(homeDir, "app.env");
let serverPort = SERVER_PORT;
const appUrl = () => `http://127.0.0.1:${serverPort}/#video`;

/* Self-healing start (Pad: Current state: release, start flow). Each failure either repairs itself once or ends
   with one sentence that says what to do; never a stack trace. */
const portFree = (port) => new Promise((resolve) => {
  const probe = net.createServer();
  probe.once("error", () => resolve(false));
  probe.once("listening", () => probe.close(() => resolve(true)));
  probe.listen(port, "127.0.0.1");
});
async function creativeFieldAt(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/v1/health`, { signal: AbortSignal.timeout(1500) });
    return response.ok && (await response.json()).status === "ready";
  } catch { return false; }
}
/* The desktop shell (desktop/main.mjs) runs this script as a child with a message channel: it gets the address
   instead of a browser tab, and asks for a clean stop with {type: "quit"}. */
const tellShell = (message) => { if (process.send) process.send(message); };
function openBrowser(target) {
  tellShell({ type: "ready", url: target });
  if (process.env.COMFYFIELD_NO_BROWSER) return;
  if (process.platform === "win32") {
    const command = process.env.ComSpec ?? "cmd.exe";
    spawn(command, ["/d", "/c", "start", "", target], { stdio: "ignore", detached: true, windowsHide: true }).unref();
    return;
  }
  const opener = process.platform === "darwin" ? ["open", [target]] : ["xdg-open", [target]];
  spawn(opener[0], opener[1], { stdio: "ignore", detached: true }).unref();
}
/** The app and its node editor need two ports side by side. Returns false when CreativeField already runs there. */
async function choosePort() {
  if (await portFree(serverPort) && await portFree(serverPort + 1)) return true;
  // The desktop shell always runs its own copy: another CreativeField on that port belongs to a different folder.
  if (!process.send && await creativeFieldAt(serverPort)) return false;
  for (let candidate = serverPort + 2; candidate < serverPort + 40; candidate += 2) {
    if (await portFree(candidate) && await portFree(candidate + 1)) {
      console.log(`[start] Port ${serverPort} is used by another program, so CreativeField uses ${candidate} this time.`);
      serverPort = candidate;
      return true;
    }
  }
  throw new Error(`Ports ${serverPort} to ${serverPort + 40} are all in use. Close other programs or restart the computer, then start again.`);
}
/** npm with one repair: a broken download cache is the usual cause, and npm can check it itself. "clean" installs
 *  exactly the lockfile from nothing; "update" keeps what fits. Development packages are asked for by name because
 *  the pages are built here, also on a computer with NODE_ENV=production. */
async function installOnce(mode) {
  const options = ["--include=dev", "--no-audit", "--no-fund"];
  try { await run("npm", [mode === "clean" ? "ci" : "install", ...options]); return; }
  catch {
    console.log("[start] Installing failed. Checking the download cache and trying once more...");
    try { await run("npm", ["cache", "verify"]); } catch { /* the retry below says what is wrong */ }
    try { await run("npm", ["ci", ...options]); }
    catch { throw new Error("Installing failed twice. Check the internet connection (a VPN or firewall can block it), then start again."); }
  }
}

function run(command, args) {
  // shell is only needed to resolve npm.cmd on Windows; executable paths
  // (which may contain spaces, e.g. the Node.js install folder) must not
  // go through a shell unquoted.
  const needsShell = process.platform === "win32" && !command.endsWith(".exe");
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: projectRoot, stdio: "inherit", shell: needsShell, windowsHide: true });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${command} exited with ${code}`))));
  });
}

/* Force-closing the desktop app (End task) makes Windows end every process the app started, this script and
   its clean-up helper included; only the database survives, because it is started outside that group. The
   watchdog is started outside the group the same way, waits for this script to disappear and then stops the
   database and unloads the workers. Other systems have no such group: a detached helper is enough there. */
function startWatchdog(dbPort) {
  const script = path.join(projectRoot, "scripts", "shutdown-cleanup.mjs");
  const args = [script, "--home", homeDir, "--pg-dir", pgDataDir, "--pg-port", String(dbPort), "--watch-pid", String(process.pid)];
  try {
    if (process.platform !== "win32") { spawn(process.execPath, args, { cwd: projectRoot, detached: true, stdio: "ignore" }).unref(); return; }
    const quoted = [process.execPath, ...args].map((part) => `"${part}"`).join(" ");
    const commandLine = `cmd.exe /d /c "set ELECTRON_RUN_AS_NODE=1&& ${quoted}"`;
    spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      "Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=$env:CF_WATCHDOG; CurrentDirectory=$env:CF_WATCHDOG_CWD} | Out-Null"],
      { stdio: "ignore", windowsHide: true, env: { ...process.env, CF_WATCHDOG: commandLine, CF_WATCHDOG_CWD: projectRoot } }).unref();
  } catch { /* without a watchdog a force-close leaves the database running; the next start takes it over */ }
}

export function healthRetryDelayMs(attempt) {
  const n = Number.isFinite(attempt) ? Math.max(0, Math.floor(attempt)) : 0;
  return Math.min(400, 50 * 2 ** Math.min(n, 3));
}

export const SERVER_RESTART_LIMIT = 3;
export const SERVER_RESTART_WINDOW_MS = 10 * 60_000;
/** Deliberate Quit exits with 0 and never triggers auto-restart; unexpected crashes and agent kills do. */
export const shouldAutoRestartServer = (code, healthyOnce, stopping) => !stopping && healthyOnce && code !== 0;
/** Returns updated restart timestamps if an unexpected server exit should restart, or null once the window cap is reached. */
export function nextServerRestarts(history, now, limit = SERVER_RESTART_LIMIT, windowMs = SERVER_RESTART_WINDOW_MS) {
  const recent = history.filter((t) => now - t < windowMs);
  if (recent.length >= limit) return null;
  return [...recent, now];
}

// Signal 0 only asks whether a process exists; it sends nothing.
export function processIsRunning(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === "EPERM"; }
}

// A crash or a console close event can leave postmaster.pid behind. Starting
// on that stale file ends in ECONNREFUSED, so move it aside once its process
// is gone. Returns the new path, or null when there was nothing stale.
export async function clearStalePostmaster(directory, io = {}) {
  const read = io.read ?? readFile, move = io.move ?? rename, running = io.running ?? processIsRunning;
  const file = path.join(directory, "postmaster.pid");
  let text;
  try { text = await read(file, "utf8"); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
  const pid = Number(String(text).trim().split(/\r?\n/)[0]);
  if (running(pid)) return null;
  const aside = `${file}.stale-${Date.now()}-${process.pid}`;
  await move(file, aside);
  console.log(`[start] Moved a stale postmaster.pid aside; process ${Number.isInteger(pid) && pid > 0 ? pid : "unknown"} is not running.`);
  return aside;
}

async function main() {
  requireSupportedNode();

  // Already running from here or another folder: open it. Never repair files a running copy is using.
  if (!process.send && await creativeFieldAt(serverPort)) {
    console.log(`[start] CreativeField is already running. Opening it: ${appUrl()}`);
    openBrowser(appUrl());
    return;
  }

  // A source download (GitHub ZIP or clone) has no built app yet: install and build once, so nobody
  // has to run npm install / npm run build by hand (GitHub issue #1: ENOENT on dist/index.html). Every start then
  // asks the database and esbuild whether they really run (GitHub issue #2: npm skipped their install scripts).
  await ensureUsable(projectRoot, { install: installOnce });
  if (!pagesBuilt(projectRoot)) {
    console.log("[start] First start: building the app. This takes a minute or two...");
    try { await run("npm", ["run", "build"]); }
    catch { throw new Error("Building the app failed. Delete the node_modules folder and start again; if it still fails, open an issue with the lines above."); }
  }

  if (!existsSync(envPath) || !existsSync(path.join(pgDataDir, "PG_VERSION")) || existsSync(path.join(homeDir, UNFINISHED_DATABASE))) {
    // A first setup beside another CreativeField (or any program on the database port) takes the next free port.
    if (!await portFree(pgPort())) {
      let free = pgPort() + 1;
      while (free < pgPort() + 40 && !await portFree(free)) free++;
      console.log(`[start] Database port ${pgPort()} is in use, so this copy uses ${free}.`);
      process.env.COMFYFIELD_PG_PORT = String(free);
    }
    console.log("[start] First run: running automated setup...");
    tellShell({ type: "stage", text: "Setting up your local database (first time only)" });
    await run(process.execPath, [path.join(projectRoot, "scripts", "setup-local.mjs")]);
  }

  if (!await choosePort()) {
    console.log(`[start] CreativeField is already running. Opening it: ${appUrl()}`);
    openBrowser(appUrl());
    return;
  }

  const envValues = parseEnvContent(await readFile(envPath, "utf8"));
  const dbMatch = /postgres:\/\/postgres:([^@]+)@/.exec(envValues.DATABASE_URL ?? "");
  if (!dbMatch) throw new Error(`Cannot read the database password from ${envPath}. Restore the matching app.env from a complete backup; keep the existing database and storage intact.`);
  await clearStalePostmaster(pgDataDir);
  // The database port can be taken by another program (or a second CreativeField folder). Our own database still
  // running from last time is fine; otherwise move to the next free port for this start.
  // The port written into app.env at setup is the one this database belongs to.
  const configuredDbPort = Number(/@[^/]+:(\d+)\//.exec(envValues.DATABASE_URL ?? "")?.[1]) || pgPort();
  let dbPort = configuredDbPort;
  const ownDatabaseRunning = existsSync(path.join(pgDataDir, "postmaster.pid"));
  if (!ownDatabaseRunning && !await portFree(dbPort)) {
    const wanted = dbPort;
    for (dbPort = wanted + 1; dbPort < wanted + 40 && !await portFree(dbPort); dbPort++);
    if (dbPort >= wanted + 40) throw new Error(`The database ports ${wanted} to ${wanted + 40} are all in use. Close other programs or restart the computer, then start again.`);
    console.log(`[start] Database port ${wanted} is used by another program, so CreativeField uses ${dbPort} this time.`);
  }
  // The launcher runs pg_ctl detached in its own process group, so a console
  // Ctrl+C meant for another program never reaches the postmaster.
  const pg = await createPersistentPostgres({
    databaseDir: pgDataDir,
    user: "postgres",
    password: decodeURIComponent(dbMatch[1]),
    port: dbPort,
    persistent: true,
  });
  tellShell({ type: "stage", text: "Starting your local database" });
  try { await pg.start(); }
  catch (error) { throw new Error(`The local database did not start (${error.message}). Restart the computer and start again; your projects are safe in the .comfyfield folder.`); }
  console.log("[start] Local PostgreSQL running.");

  // Variables set here win over app.env, so a moved port needs no file change.
  let server;
  let stopping = false;
  let healthyOnce = false;
  let serverRestarts = [];
  let databaseRestarts = 0;
  let checkingDatabase = false;
  // A dead database would otherwise leave the server answering nothing until
  // the next start. Restarting it once keeps the session open.
  async function keepDatabaseRunning() {
    if (stopping || checkingDatabase || databaseRestarts >= 1) return;
    checkingDatabase = true;
    try {
      let pid;
      try { pid = Number((await readFile(path.join(pgDataDir, "postmaster.pid"), "utf8")).trim().split(/\r?\n/)[0]); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
      if (pid !== undefined && processIsRunning(pid)) return;
      databaseRestarts += 1;
      console.error("[start] Local PostgreSQL stopped while the server was running. Restarting it once.");
      await clearStalePostmaster(pgDataDir);
      await pg.stop();
      await pg.start();
      console.log("[start] Local PostgreSQL is running again.");
    } catch (error) {
      console.error("[start] Local PostgreSQL could not be restarted:", error.message);
    } finally {
      checkingDatabase = false;
    }
  }
  const databaseMonitor = setInterval(() => void keepDatabaseRunning(), 3000);

  async function shutdown(code = 0, { detachCleanup = false, unloadWorkers = false } = {}) {
    if (stopping) return;
    stopping = true;
    clearInterval(databaseMonitor);
    if (detachCleanup) {
      const cleanupArgs = [
        path.join(projectRoot, "scripts", "shutdown-cleanup.mjs"),
        "--home", homeDir,
        "--pg-dir", pgDataDir,
        "--pg-port", String(dbPort),
        ...(server?.pid ? ["--server-pid", String(server.pid)] : []),
      ];
      try {
        spawn(process.execPath, cleanupArgs, {
          cwd: projectRoot,
          detached: true,
          windowsHide: true,
          stdio: "ignore",
          env: { ...process.env, ...envValues },
        }).unref();
      } catch { /* fallback below still kills child */ }
      server?.kill();
      process.exit(code);
    }
    server?.kill();
    if (unloadWorkers) {
      await runShutdownCleanup({ homeDir, env: { ...process.env, ...envValues }, log: console.log }).catch(() => undefined);
    }
    try { await pg.stop(); } catch (error) { console.error("[start] Database shutdown needs attention:",error.message); code=1; }
    process.exit(code);
  }
  process.on("SIGINT", () => void shutdown(0, { unloadWorkers: true }));
  process.on("SIGTERM", () => void shutdown(0, { unloadWorkers: true }));
  process.on("SIGHUP", () => void shutdown(0, { detachCleanup: true }));
  process.on("SIGBREAK", () => void shutdown(0, { detachCleanup: true }));
  // The shell asks for a clean stop; a shell that vanished (crash, End task) must not leave the database and
  // the workers running, so a lost channel cleans up from a detached helper.
  process.on("message", (message) => { if (message?.type === "quit") void shutdown(0, { unloadWorkers: true }); });
  if (process.send) startWatchdog(dbPort);
  if (process.send) process.on("disconnect", () => void shutdown(0, { detachCleanup: true }));

  function spawnServer() {
    const child = spawn(process.execPath, ["--env-file", envPath, "--import", "tsx", "server/main.ts"], {
      cwd: projectRoot,
      stdio: "inherit",
      windowsHide: true,
      env: {
        ...process.env,
        ...(serverPort === SERVER_PORT ? {} : { PORT: String(serverPort), NODE_EDITOR_PORT: String(serverPort + 1), PUBLIC_ORIGIN: `http://127.0.0.1:${serverPort}` }),
        ...(dbPort === configuredDbPort ? {} : { DATABASE_URL: envValues.DATABASE_URL.replace(/@(127\.0\.0\.1|localhost):\d+\//, `@$1:${dbPort}/`) }),
      },
    });
    child.on("close", (code) => {
      if (stopping) return;
      // Exit 0 is Quit chosen in the app: the desktop shell closes, whatever the clean-up below ends with.
      if (code === 0) tellShell({ type: "closing" });
      if (!shouldAutoRestartServer(code, healthyOnce, stopping)) { void shutdown(code ?? 0); return; }
      const next = nextServerRestarts(serverRestarts, Date.now());
      if (!next) {
        console.error("[start] CreativeField stopped unexpectedly several times in a row. Inspect the lines above, then start again.");
        void shutdown(code ?? 1);
        return;
      }
      serverRestarts = next;
      console.error(`[start] CreativeField stopped unexpectedly (exit ${code}). Restarting automatically (${serverRestarts.length}/${SERVER_RESTART_LIMIT})...`);
      void (async () => {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        if (stopping) return;
        await keepDatabaseRunning();
        if (stopping) return;
        server = spawnServer();
      })();
    });
    return child;
  }
  tellShell({ type: "stage", text: "Opening your studio" });
  server = spawnServer();

  async function waitForHealth() {
    const deadline = Date.now() + 60_000;
    for (let attempt = 0; Date.now() < deadline; attempt++) {
      try {
        const response = await fetch(`http://127.0.0.1:${serverPort}/api/v1/health`);
        if (response.ok) return true;
      } catch { /* server not up yet */ }
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await new Promise((resolve) => setTimeout(resolve, Math.min(healthRetryDelayMs(attempt), remaining)));
    }
    return false;
  }

  if (await waitForHealth()) {
    healthyOnce = true;
    tellShell({ type: "stage", text: "Almost ready" });
    console.log(`[start] CreativeField is ready at ${appUrl()}`);
    openBrowser(appUrl());
  } else {
    tellShell({ type: "failed", reason: "CreativeField did not answer within a minute. Start it again; if it keeps happening, restart the computer." });
    console.error("[start] Server did not become healthy within 60 seconds.");
    await shutdown(1);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { await main(); }
  catch (error) {
    tellShell({ type: "failed", reason: error.message });
    console.error(`
[start] CreativeField could not start: ${error.message}`);
    console.error("[start] Still stuck? Open an issue at https://github.com/rhymeas/Creativefield/issues and paste the lines above.");
    process.exit(1);
  }
}
