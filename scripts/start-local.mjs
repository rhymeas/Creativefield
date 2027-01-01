// One-command start for the downloadable package.
//
//   npm start        (runs node scripts/start-local.mjs)
//
// Runs setup first if needed, starts the embedded PostgreSQL, starts the
// app server against .comfyfield/app.env, waits for /api/v1/health and
// opens the browser. Ctrl+C stops server and database cleanly.

import {createPersistentPostgres} from "./postgres-lifecycle.mjs";
import {runShutdownCleanup} from "./shutdown-cleanup.mjs";
import { claimHome, publishAddress } from "./start-owner.mjs";
import { databaseFolder } from "./database-folder.mjs";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, rename } from "node:fs/promises";
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ensureUsable, forgetPrograms, pagesBuilt, rememberPrograms, startRepairing, takeProgramsStamp } from "./install-health.mjs";
import { requireSupportedNode, UNFINISHED_DATABASE, PG_DATABASE, SERVER_BUNDLE, SERVER_PORT, parseEnvContent, pgPort, resolveHomeDir } from "./local-setup-lib.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const homeDir = resolveHomeDir(projectRoot);
const pgDataDir = path.join(homeDir, "postgres");
const envPath = path.join(homeDir, "app.env");
let serverPort = SERVER_PORT;
/** This start, as its clean-up helpers know it (scripts/start-owner.mjs). */
const startToken = randomUUID();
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
const tellShell = (message) => { if (process.connected) process.send(message); };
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

/** Setup as its own process. When it stops, the sentence it ends with is the one the person reads. */
export function runSetup(script, env = process.env) {
  return new Promise((resolve, reject) => {
    let reason;
    const child = spawn(process.execPath, [script], { cwd: projectRoot, stdio: ["inherit", "inherit", "inherit", "ipc"], windowsHide: true, env });
    child.on("message", (message) => { if (typeof message?.failed === "string") reason = message.failed; });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(reason ?? `Setting up did not finish (${code}). Restart the computer and start again.`))));
  });
}

/** ShowWindow 0: a process WMI creates otherwise opens its own visible command window for as long as it lives. */
export const WATCHDOG_LAUNCH_SCRIPT = "$s=New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ShowWindow=[uint16]0};"
  + "Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=$env:CF_WATCHDOG; CurrentDirectory=$env:CF_WATCHDOG_CWD; ProcessStartupInformation=$s} | Out-Null";
/* Force-closing the desktop app (End task) makes Windows end every process the app started, this script and
   its clean-up helper included; only the database survives, because it is started outside that group. The
   watchdog is started outside the group the same way, waits for this script to disappear and then stops the
   database and unloads the workers, unless a newer start owns the folder by then (scripts/start-owner.mjs).
   Other systems have no such group: a detached helper is enough there. */
function startWatchdog(dbPort) {
  const script = path.join(projectRoot, "scripts", "shutdown-cleanup.mjs");
  const args = [script, "--home", homeDir, "--pg-dir", pgDataDir, "--pg-port", String(dbPort), "--token", startToken];
  try {
    if (process.platform !== "win32") { spawn(process.execPath, args, { cwd: projectRoot, detached: true, stdio: "ignore" }).unref(); return; }
    const quoted = [process.execPath, ...args].map((part) => `"${part}"`).join(" ");
    const commandLine = `cmd.exe /d /c "set ELECTRON_RUN_AS_NODE=1&& ${quoted}"`;
    spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WATCHDOG_LAUNCH_SCRIPT],
      { stdio: "ignore", windowsHide: true, env: { ...process.env, CF_WATCHDOG: commandLine, CF_WATCHDOG_CWD: projectRoot } }).unref();
  } catch { /* without a watchdog a force-close leaves the database running; the next start takes it over */ }
}

export function healthRetryDelayMs(attempt) {
  const n = Number.isFinite(attempt) ? Math.max(0, Math.floor(attempt)) : 0;
  return Math.min(400, 50 * 2 ** Math.min(n, 3));
}

export const HEALTH_LIMIT_MS = 5 * 60_000;
/** Waits for the starting server as long as its process lives (a slow drive needs more than a minute): "answers",
 *  "gone" (the process ended) or "silent" (no answer within HEALTH_LIMIT_MS). `onWait` gets the share of it used. */
export async function untilHealthy({ answers, alive, onWait = () => {}, now = Date.now, pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const since = now();
  for (let attempt = 0; alive(); attempt++) {
    if (await answers()) return "answers";
    const waited = now() - since;
    if (waited >= HEALTH_LIMIT_MS) return "silent";
    onWait(waited / HEALTH_LIMIT_MS);
    await pause(Math.min(healthRetryDelayMs(attempt), HEALTH_LIMIT_MS - waited));
  }
  return "gone";
}

/** The first free port from `wanted` for the database. The app's two ports are taken too, although nothing listens on
 *  them yet: the server starts beside the database, and both on one port ended the start. */
export async function chooseDatabasePort(wanted, serverPort, free) {
  for (let port = wanted; port < wanted + 40; port++) if (port !== serverPort && port !== serverPort + 1 && await free(port)) return port;
  throw new Error(`The database ports ${wanted} to ${wanted + 39} are all in use. Close other programs or restart the computer, then start again.`);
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

  // Close and a vanished shell are heard from the first moment (a quit sent during setup used to be lost, and the app
  // stayed for 43 s). Nothing is started yet, so ending is enough; later steps replace what happens.
  let quit = () => process.exit(0), lost = quit;
  process.on("message", (message) => { if (message?.type === "quit") quit(); });
  if (process.send) process.on("disconnect", () => lost());
  if (process.send && !process.connected) process.exit(0); // the shell was gone before anyone listened

  // Already running from here or another folder: open it. Never repair files a running copy is using.
  if (!process.send && await creativeFieldAt(serverPort)) {
    console.log(`[start] CreativeField is already running. Opening it: ${appUrl()}`);
    openBrowser(appUrl());
    return;
  }

  // One start per folder. An earlier one that is closing is waited for; one that runs beside this one (a terminal
  // and the desktop app) has written down its address and is opened. The desktop app's own earlier start is closing.
  let running, told = false;
  const claimed = await claimHome(homeDir, startToken, { onWait: async (share, owner) => {
    tellShell({ type: "waiting", share });
    if (owner?.url && !(process.send && owner.shell) && await creativeFieldAt(new URL(owner.url).port)) { running = owner.url; return true; }
    if (!told) console.log("[start] CreativeField is still starting or closing on this folder. Waiting for it...");
    told = true;
    return false;
  } });
  if (!claimed) {
    console.log(`[start] CreativeField is already running. Opening it: ${running}`);
    openBrowser(running);
    return;
  }

  // A source download (GitHub ZIP or clone) has no built app yet: install and build once, so nobody
  // has to run npm install / npm run build by hand (GitHub issue #1: ENOENT on dist/index.html). After an update
  // and after a failed start, the database and esbuild are also asked whether they really run (GitHub issue #2:
  // npm skipped their install scripts).
  const programsChecked = takeProgramsStamp(homeDir, projectRoot);
  await ensureUsable(projectRoot, { install: installOnce, checked: programsChecked });
  if (!pagesBuilt(projectRoot)) {
    console.log("[start] First start: building the app. This takes a minute or two...");
    try { await run("npm", ["run", "build"]); }
    catch { throw new Error("Building the app failed. Delete the node_modules folder and start again; if it still fails, open an issue with the lines above."); }
  }

  // Throws its own plain sentence for a database folder that may not be touched (scripts/database-folder.mjs).
  if (databaseFolder(homeDir) !== "use" || !existsSync(envPath) || existsSync(path.join(homeDir, UNFINISHED_DATABASE))) {
    // A first setup beside another CreativeField (or any program on the database port) takes the next free port.
    if (!await portFree(pgPort())) {
      let free = pgPort() + 1;
      while (free < pgPort() + 40 && !await portFree(free)) free++;
      console.log(`[start] Database port ${pgPort()} is in use, so this copy uses ${free}.`);
      process.env.COMFYFIELD_PG_PORT = String(free);
    }
    console.log("[start] First run: running automated setup...");
    tellShell({ type: "stage", text: "Setting up your local database (first time only)" });
    // A close now waits for the setup to finish: cut off, it left a database half made.
    let left = false;
    const heard = quit;
    quit = lost = () => { left = true; };
    await runSetup(path.join(projectRoot, "scripts", "setup-local.mjs"));
    if (left) process.exit(0);
    quit = lost = heard;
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
  if (!ownDatabaseRunning) {
    const wanted = dbPort;
    dbPort = await chooseDatabasePort(wanted, serverPort, portFree);
    if (dbPort !== wanted) console.log(`[start] Database port ${wanted} is used by another program, so CreativeField uses ${dbPort} this time.`);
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
  // Its launcher needs about a second; a start killed sooner leaves the database to the next start, which takes it over.
  if (process.send) startWatchdog(dbPort);
  // The server starts beside the database and waits for it (server/db.ts databaseReady): loading it takes as long
  // as the database needs, or longer. The desktop build ships it as one file; without that file, or when it does
  // not load, tsx runs the sources.
  let bundled = existsSync(path.join(projectRoot, SERVER_BUNDLE));
  // Variables set here win over app.env, so a moved port needs no file change.
  /* The server says in a sentence why it could not start (server/start-failure.ts). A message channel, not a pipe:
     programs the server starts would hold a pipe open. */
  let startFailure;
  /* Only the first start waits for the database beside it. A restart after a crash gives up when it is gone, or the
     limit of restarts is never reached. */
  let healthyOnce = false;
  const launchServer = () => spawn(process.execPath, ["--env-file", envPath, ...(bundled ? [SERVER_BUNDLE] : ["--import", "tsx", "server/main.ts"])], {
    cwd: projectRoot,
    stdio: ["inherit", "inherit", "inherit", "ipc"],
    windowsHide: true,
    env: {
      ...process.env,
      CREATIVEFIELD_WAIT_FOR_DATABASE: healthyOnce ? "" : "1",
      // This computer only: a HOST left over from another project would open the studio, signed in, to the network.
      HOST: process.env.CREATIVEFIELD_LISTEN_HOST?.trim() || envValues.CREATIVEFIELD_LISTEN_HOST?.trim() || "127.0.0.1",
      ...(serverPort === SERVER_PORT ? {} : { PORT: String(serverPort), NODE_EDITOR_PORT: String(serverPort + 1), PUBLIC_ORIGIN: `http://127.0.0.1:${serverPort}` }),
      ...(dbPort === configuredDbPort ? {} : { DATABASE_URL: envValues.DATABASE_URL.replace(/@(127\.0\.0\.1|localhost):\d+\//, `@$1:${dbPort}/`) }),
    },
  });
  let server = launchServer();
  // A quit while the database starts waits for it, then stops it: ending now would leave it running.
  let quitAsked = false;
  quit = lost = () => { quitAsked = true; server.kill(); };
  try {
    await startRepairing(() => pg.start(), {
      checked: programsChecked,
      // The check was skipped to save seconds: run it now, so the person reads what is really wrong.
      repair: async () => { server.kill(); await ensureUsable(projectRoot, { install: installOnce }); server = launchServer(); },
      failed: (error) => new Error(`The local database did not start (${error.message}). Restart the computer and start again; your projects are safe in the .comfyfield folder.`),
    });
    console.log("[start] Local PostgreSQL running.");
    // A setup cut off after initdb left the cluster without its database: make it now. Existing data is never touched.
    await pg.createDatabase(PG_DATABASE).catch((error) => { if (!/already exists/i.test(error.message)) throw error; });
  } catch (error) { server.kill(); throw error; }
  if (quitAsked) {
    await runShutdownCleanup({ homeDir, pgDir: pgDataDir, pgPort: dbPort, env: { ...process.env, ...envValues } });
    process.exit(0);
  }

  let stopping = false;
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
    publishAddress(homeDir, startToken); // closing: nothing to open here any more
    if (detachCleanup) {
      const cleanupArgs = [
        path.join(projectRoot, "scripts", "shutdown-cleanup.mjs"),
        "--home", homeDir,
        "--pg-dir", pgDataDir,
        "--pg-port", String(dbPort),
        "--token", startToken,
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
      // The database too: one found running at the start is this folder's, and pg.stop() alone leaves it.
      await runShutdownCleanup({ homeDir, pgDir: pgDataDir, pgPort: dbPort, env: { ...process.env, ...envValues }, log: console.log }).catch(() => undefined);
    }
    try { await pg.stop(); } catch (error) { console.error("[start] Database shutdown needs attention:",error.message); code=1; }
    if (code !== 0) forgetPrograms(homeDir);
    process.exit(code);
  }
  process.on("SIGINT", () => void shutdown(0, { unloadWorkers: true }));
  process.on("SIGTERM", () => void shutdown(0, { unloadWorkers: true }));
  process.on("SIGHUP", () => void shutdown(0, { detachCleanup: true }));
  process.on("SIGBREAK", () => void shutdown(0, { detachCleanup: true }));
  // The shell asks for a clean stop; a shell that vanished (crash, End task) must not leave the database and
  // the workers running, so a lost channel cleans up from a detached helper.
  quit = () => void shutdown(0, { unloadWorkers: true });
  lost = () => void shutdown(0, { detachCleanup: true });

  /** Follows a running server: what its end means. */
  function watch(child) {
    startFailure = undefined;
    child.on("message", (message) => { if (typeof message?.failed === "string") startFailure = message.failed; });
    const ended = (code) => {
      if (stopping) return;
      // Exit 0 is Quit chosen in the app: the desktop shell closes, whatever the clean-up below ends with.
      if (code === 0) tellShell({ type: "closing" });
      if (bundled && !healthyOnce && code !== 0) {
        bundled = false;
        console.error(`[start] The bundled server did not load (exit ${code}). Starting it from its source files instead.`);
        server = watch(launchServer());
        return;
      }
      if (!shouldAutoRestartServer(code, healthyOnce, stopping)) {
        if (!healthyOnce && startFailure) tellShell({ type: "failed", reason: startFailure });
        void shutdown(code ?? 0); return;
      }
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
        server = watch(launchServer());
      })();
    };
    // It may have ended while the database was still starting.
    if (child.exitCode !== null || child.signalCode !== null) queueMicrotask(() => ended(child.exitCode));
    else child.on("close", ended);
    return child;
  }
  tellShell({ type: "stage", text: "Opening your studio" });
  watch(server);

  const health = await untilHealthy({
    answers: async () => {
      try { return (await fetch(`http://127.0.0.1:${serverPort}/api/v1/health`, { signal: AbortSignal.timeout(10_000) })).ok; }
      catch { return false; }
    },
    // A bundle that just ended is replaced by the source files above.
    alive: () => !stopping && (bundled || (server.exitCode === null && server.signalCode === null)),
    onWait: (share) => tellShell({ type: "waiting", share }),
  });
  if (health === "answers") {
    healthyOnce = true;
    rememberPrograms(homeDir, projectRoot);
    if (!stopping) publishAddress(homeDir, startToken, { url: appUrl(), shell: !!process.send });
    tellShell({ type: "stage", text: "Almost ready" });
    console.log(`[start] CreativeField is ready at ${appUrl()}`);
    openBrowser(appUrl());
  } else if (health === "silent") {
    // A server that ended is handled by its "close" event above.
    tellShell({ type: "failed", reason: "CreativeField did not answer within 5 minutes. Start it again; if it keeps happening, restart the computer." });
    console.error("[start] Server did not become healthy within 5 minutes.");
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
