/* CreativeField desktop shell (, phase 1). One window, nothing else to start.

   It decides where this installation keeps its files (scripts/app-paths.mjs), runs the existing start
   script hidden in the background with the app's own Node (database, server, self-healing: see
   scripts/start-local.mjs), shows the app when it answers, and stops everything when the window closes.

   States            event                     next
   starting          child says ready          ready      (the window loads the app)
   starting          child says failed/exits   failed     (plain sentence, Try again, Open log folder)
   failed            Try again                 starting
   ready             child exits with 0        (app quits: the user chose Quit inside the app)
   ready             child dies                stopped    ("CreativeField stopped", Start again, Open log folder)
   stopped           Start again               starting   (then back to the page the person was on)
   starting|ready    window closed / Quit      quitting   (child gets {type:"quit"}; 40 s limit, then force;
                                                         a new start of the app may begin and waits for this one)
   quitting          child exited              (app exits)
   starting|ready|
   failed|stopped    restart to update         updating   (child gets {type:"quit"}; same limit; the installer
                                                           runs only once the child is gone, desktop/updates.mjs)
   updating          installer started         (app exits, the installer opens it again)
   updating          installer did not start   starting
   updating, no child  Quit                    quitting
   quitting          over the limit, or the child ends non-zero: the app exits 1, so no downloaded update installs
   No restart of its own here: scripts/start-local.mjs already restarts a crashed server quietly (3 times in 10
   minutes) and only then exits, so a dead child means that gave up, or the child itself died, and its detached
   clean-up may still be stopping the database.
   Forbidden: two children at once; quitting without telling the child; installing while a child runs. */
import { app, BrowserWindow, dialog, ipcMain, Menu, powerMonitor, screen, shell, Tray, nativeImage, session } from "electron";
import { fork } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveAppPaths, previousVersion, settingsBase } from "../scripts/app-paths.mjs";
import { carryOver, finishCarryOver, carryFailure, openLog, noteVersion, lastOtherVersion, readShellSettings, writeShellSettings, afterServerExit, returnAddress, closeQuestion, unsavedQuestion, QUIT_LIMIT_MS } from "./shell-lib.mjs";
import { createUpdates } from "./updates.mjs";
import { startProgress } from "./start-progress.mjs";
import { compileCacheRoot } from "../scripts/compile-cache.mjs";
import { guardWindow } from "./page-guard.mjs";
import { guardPermissions } from "./permissions.mjs";
import { keepOnScreen, placeWindow } from "./window-place.mjs";
import { untilFree } from "../scripts/start-owner.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, "..");
app.setName("CreativeField");

/** The folder that holds the app: beside the .exe, beside the .app bundle, or the project in a checkout. */
function appFolder() {
  if (!app.isPackaged) return projectRoot;
  const exeDir = path.dirname(process.execPath);
  return process.platform === "darwin" ? path.resolve(exeDir, "..", "..", "..") : exeDir;
}
const system = { platform: process.platform, env: process.env, homedir: os.homedir() };
const paths = resolveAppPaths({ ...system, appDir: appFolder(), version: app.getVersion(), packaged: app.isPackaged, exists: existsSync });
const base = paths.mode === "installed" ? settingsBase(system) : undefined;
// Electron's own data (window state, cache) stays out of the roaming profile in portable mode too.
app.setPath("userData", path.join(paths.home, "shell"));

const customFrame = process.platform !== "darwin";
let state = "starting";
let child;
/** The quit ran over its limit: the background program may still be stopping. */
let quitLate = false;
let window;
let tray;
let log;
let updates;
/** The app's own address once it answered, e.g. http://127.0.0.1:8787. Only pages from here may use the shell. */
let appOrigin;
/** The page the person was on when the app stopped under them; the next start returns to it. */
let lastUrl;
/** What the page says is still running (setup, downloads): closing then asks first. */
const running = new Set();
let guard;
/** The app page that kept dying, shown as the failure page until Try again. */
let deadPage;
/** Both questions have the safe answer first; true means the person chose to close. */
const goesOn = (question) => guard.ask(() => dialog.showMessageBoxSync(window, { type: "question", title: "CreativeField", ...question, defaultId: 0, cancelId: 0, noLink: true }) === 1);
const splashUrl = pathToFileURL(path.join(here, "splash.html")).href;
/** The app (and its node editor one port up) on this computer; nothing else opens inside the shell. */
function ownAddress(url) {
  try {
    const target = new URL(url), own = appOrigin && new URL(appOrigin);
    return !!own && target.protocol === "http:" && target.hostname === own.hostname && (target.port === own.port || target.port === String(Number(own.port) + 1));
  } catch { return false; }
}
/** Whose page asks for a permission (permissions.mjs): the app's, the node editor's (the next port) or neither. */
function asker(url) {
  if (!ownAddress(url)) return "other";
  return new URL(url).origin === appOrigin ? "app" : "editor";
}
/** The node editor's address: the app's, one port higher (ownAddress). */
function editorOrigin() {
  const own = new URL(appOrigin);
  own.port = String(Number(own.port) + 1);
  return own.origin;
}
/** Shell functions answer only the app's own main page or the start screen, never a page that got loaded some other way. */
function trusted(event) {
  const url = event.senderFrame?.url ?? "";
  if (url.split("?")[0] === splashUrl) return true;
  try { return !!appOrigin && new URL(url).origin === appOrigin; } catch { return false; }
}
const handle = (channel, listener) => ipcMain.handle(channel, (event, ...args) => (trusted(event) ? listener(event, ...args) : undefined));
/** The models folder picked at the first setup (server/paths.ts storageFile), when there is one. */
function engineFolder() {
  try { const moved = JSON.parse(readFileSync(path.join(paths.engineRoot, "place.json"), "utf8")).engineRoot; if (typeof moved === "string" && path.isAbsolute(moved)) return moved; } catch { /* the usual place */ }
  return paths.engineRoot;
}
function chosenModelRoot() {
  try { const chosen = JSON.parse(readFileSync(path.join(engineFolder(), "storage.json"), "utf8")).modelRoot; return typeof chosen === "string" && path.isAbsolute(chosen) ? chosen : undefined; } catch { return undefined; }
}
/** Only folders the app itself owns can be shown; network and device paths are refused. */
function insideOwnFolders(target) {
  const network = (value) => /^[\\/]{2}/.test(value);
  if (typeof target !== "string" || network(target) || !path.isAbsolute(target)) return undefined;
  let real;
  try { real = realpathSync(target); } catch { return undefined; }
  if (network(real)) return undefined;
  const within = (root) => { try { const base = realpathSync(root); const rel = path.relative(base, real); return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel)); } catch { return false; } };
  return [paths.home, paths.storageRoot, paths.modelRoot, paths.engineRoot, engineFolder(), chosenModelRoot()].filter(Boolean).some(within) ? real : undefined;
}

function send(channel, payload) { if (window && !window.isDestroyed()) window.webContents.send(channel, payload); }
function showSplash(view) {
  if (!window || window.isDestroyed()) return;
  const query = new URLSearchParams(view).toString();
  void window.loadFile(path.join(here, "splash.html"), { search: query });
}

const isWebAddress = (url) => url.startsWith("https://") || url.startsWith("http://");

function createWindow() {
  const place = placeWindow({ workAreas: screen.getAllDisplays().map((display) => display.workArea), primary: screen.getPrimaryDisplay().workArea });
  window = new BrowserWindow({
    ...place.bounds, minWidth: place.minimum.width, minHeight: place.minimum.height, show: false,
    title: "CreativeField", autoHideMenuBar: true,
    // No system frame (design system rule 92). Windows and Linux: a transparent, frameless window; the page
    // rounds its own corners and draws its own buttons (src/ds/desktop.css, WindowControls). macOS windows are
    // round already and keep their own buttons, inset into the top bar.
    ...(customFrame ? { frame: false, transparent: true, backgroundColor: "#00000000" } : { titleBarStyle: "hidden", trafficLightPosition: { x: 16, y: 18 }, backgroundColor: "#0f1113" }),
    icon: path.join(here, "tray.png"),
    webPreferences: { preload: path.join(here, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, additionalArguments: customFrame ? ["--cf-frame=custom"] : [] },
  });
  keepOnScreen(window, screen);
  window.once("ready-to-show", () => window.show());
  for (const event of ["maximize", "unmaximize", "enter-full-screen", "leave-full-screen"]) window.on(event, () => send("cf:window-state", window.isMaximized() || window.isFullScreen()));
  // Links to other sites open in the person's browser. Only the app's own pages (the node editor) open as app
  // windows, and those get no shell functions at all (no preload).
  const openOwnOnly = ({ url }) => {
    if (ownAddress(url)) return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: "#0f1113", webPreferences: { preload: undefined, contextIsolation: true, sandbox: true, nodeIntegration: false } } };
    if (isWebAddress(url)) void shell.openExternal(url);
    return { action: "deny" };
  };
  window.webContents.setWindowOpenHandler(openOwnOnly);
  // The main window never leaves the app: any other address goes to the person's browser instead.
  const stay = (event, url) => {
    // A redirect inside an embedded frame (will-redirect reports those too) is not the window leaving.
    if (event.isMainFrame === false) return;
    if (ownAddress(url) || url.split("?")[0] === splashUrl) return;
    event.preventDefault();
    if (isWebAddress(url)) void shell.openExternal(url);
  };
  // Electron shows no right-click menu by itself, so text fields had no Paste (user 2026-12-13). Fields and selected
  // text get the standard edit menu; a page that draws its own menu (the prompt field, the canvas) prevents this one.
  window.webContents.on("context-menu", (_event, params) => {
    const edit = params.isEditable ? [{ role: "cut", enabled: params.editFlags.canCut }, { role: "copy", enabled: params.editFlags.canCopy }, { role: "paste", enabled: params.editFlags.canPaste }, { type: "separator" }, { role: "selectAll" }]
      : params.selectionText.trim() ? [{ role: "copy" }] : [];
    if (edit.length) Menu.buildFromTemplate(edit).popup({ window });
  });
  // X, Alt+F4 and the taskbar come through here; tray Quit and a system shutdown use quit() and are never asked.
  guard = guardWindow(window, app, {
    log: (line) => log?.write(`${line}\n`),
    giveUp: (address) => {
      deadPage = address;
      showSplash({ view: "failed", reason: "The window stopped working several times in a row. Try again; if it keeps happening, restart the computer." });
    },
  });
  window.on("close", (event) => { const question = closeQuestion({ state, busy: running.size > 0 }); if (question && !goesOn(question)) event.preventDefault(); else guard.closing(); });
  // A page asks to be kept open (unsaved work). Electron would block without a word: the person is asked instead.
  // With the server gone there is nowhere to save to. Preventing this event is what lets the page go.
  window.webContents.on("will-prevent-unload", (event) => { const question = unsavedQuestion({ state }); if (!question || goesOn(question)) event.preventDefault(); else guard.keep(); });
  // Windows shutting down or signing out ends the background program first: that is not a crash.
  window.on("session-end", () => quit());
  window.webContents.on("will-navigate", stay);
  window.webContents.on("will-redirect", stay);
  // The same limits for every window the app's pages open (the node editor), and for the windows those open.
  const guardChild = (child) => {
    // A page may also open an empty window or a file it made itself (blob:); neither leaves the app.
    child.webContents.setWindowOpenHandler((details) => (details.url === "about:blank" || details.url.startsWith(`blob:${appOrigin}`) || details.url.startsWith(`blob:${editorOrigin()}`) ? openOwnOnly({ url: appOrigin }) : openOwnOnly(details)));
    child.webContents.on("will-navigate", stay);
    child.webContents.on("will-redirect", stay);
    child.webContents.on("did-create-window", guardChild);
  };
  window.webContents.on("did-create-window", guardChild);
  window.on("closed", () => { window = undefined; quit(); });
  // The first start sets up the database and takes about a minute; later starts take seconds.
  showSplash({ view: "starting", ...(existsSync(path.join(paths.home, "postgres")) ? {} : { first: "1" }) });
}

const startTimes = () => path.join(paths.home, "start-times.json");
/** The start screen's percentage, told four times a second while the background program starts. */
function followStart() {
  let times = {};
  try { times = JSON.parse(readFileSync(startTimes(), "utf8")); } catch { /* the first start, or an unreadable file */ }
  const progress = startProgress({ first: !existsSync(path.join(paths.home, "postgres")), times });
  const beat = setInterval(() => send("cf:splash-percent", progress.percent()), 250);
  return {
    stage: (name) => progress.stage(name),
    waiting: (share) => progress.waiting(share),
    stop: () => clearInterval(beat),
    /** The app answers: the number shows 100 and `open` loads the app at once. */
    ready(open) {
      clearInterval(beat);
      try { writeFileSync(startTimes(), JSON.stringify(progress.done())); } catch { /* measured again next time */ }
      send("cf:splash-percent", 100);
      open();
    },
  };
}

function startChild() {
  if (child) return;
  const start = followStart();
  state = "starting";
  mkdirSync(paths.home, { recursive: true });
  mkdirSync(paths.storageRoot, { recursive: true });
  log = openLog(path.join(paths.home, "logs"), "app.log");
  child = fork(path.join(projectRoot, "scripts", "start-local.mjs"), [], {
    cwd: projectRoot,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    windowsHide: true,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      // The start script and the server it starts keep their compiled code (scripts/compile-cache.mjs).
      NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE ?? compileCacheRoot,
      COMFYFIELD_NO_BROWSER: "1",
      COMFYFIELD_HOME: paths.home,
      STORAGE_ROOT: paths.storageRoot,
      COMFYFIELD_INSTALL_MODE: paths.mode,
      // A checkout keeps deciding the models folder as before; an installation shares one across versions. It is
      // passed as the default only, so the drive picked at the first setup (server/paths.ts modelRoot) can win;
      // a COMFYFIELD_MODEL_ROOT of the person's own still comes through ...process.env and wins over both.
      ...(paths.mode === "dev" || paths.mode === "custom" ? {} : { COMFYFIELD_DEFAULT_MODEL_ROOT: paths.modelRoot, COMFYFIELD_ENGINE_ROOT: paths.engineRoot }),
    },
  });
  child.stdout.on("data", (chunk) => log.write(chunk));
  child.stderr.on("data", (chunk) => log.write(chunk));
  let reason, closing = false;
  child.on("message", (message) => {
    if (message?.type === "ready" && state === "starting") {
      state = "ready";
      appOrigin = new URL(message.url).origin;
      const address = returnAddress(message.url, lastUrl), started = child;
      lastUrl = undefined;
      // Not when it stopped or a quit began in the meantime: that screen stays.
      start.ready(() => { if (state === "ready" && child === started) void window?.loadURL(address); });
      // Checks only: saves a picture of the window's content a few seconds after the app loaded.
      if (process.env.COMFYFIELD_SHELL_SHOT) setTimeout(() => void window?.webContents.capturePage().then((image) => writeFileSync(process.env.COMFYFIELD_SHELL_SHOT, image.toPNG())), 9000);
    } else if (message?.type === "waiting" && state === "starting") {
      start.waiting(Number(message.share));
    } else if (message?.type === "stage" && state === "starting") {
      start.stage(String(message.text ?? ""));
      send("cf:splash-stage", String(message.text ?? "").slice(0, 120));
    } else if (message?.type === "failed") reason = message.reason;
    else if (message?.type === "closing") closing = true;
  });
  child.on("exit", (code) => {
    start.stop();
    child = undefined;
    log?.end();
    if (state === "updating") return; // stopServer() waits for exactly this
    const next = afterServerExit({ state, code, closing });
    // electron-updater installs a downloaded update on exit 0 only: never beside a program that did not stop cleanly.
    if (next === "exit") return app.exit(state === "quitting" ? Number(quitLate || code !== 0) : code ?? 1);
    state = next;
    if (!window) return app.exit(1);
    if (next === "stopped") {
      const url = window.webContents.getURL();
      if (ownAddress(url)) lastUrl = url;
      return showSplash({ view: "stopped" });
    }
    showSplash({ view: "failed", reason: reason ?? "CreativeField could not start. Try again; if it keeps happening, restart the computer." });
  });
}

/** Stops the background program before an installer may touch the app, on the same limit as quit(). */
function stopServer() {
  const running = child, url = window?.webContents.getURL();
  if (url && ownAddress(url)) lastUrl = url;
  state = "updating";
  showSplash({ view: "updating" });
  if (!running) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let last, late = false;
    const limit = setTimeout(() => {
      late = true;
      try { running.disconnect(); } catch { /* already gone */ }
      last = setTimeout(() => running.kill(), 3000);
    }, QUIT_LIMIT_MS);
    running.once("exit", (code) => {
      clearTimeout(limit);
      clearTimeout(last);
      // start-local exits 1 when the database did not stop.
      if (late) reject(new Error("CreativeField did not stop in time."));
      else if (code !== 0) reject(new Error("CreativeField did not stop cleanly."));
      else resolve();
    });
    try { running.send({ type: "quit" }, (error) => { if (error) running.kill(); }); } catch { running.kill(); }
  });
}
/** After an install that did not happen: the app comes back where it was. */
function startServer() {
  state = "starting";
  if (!window || window.isDestroyed()) createWindow(); else showSplash({ view: "starting" });
  startChild();
}

function quit() {
  // While the background program stops for an update, the update ends the app itself.
  if (state === "quitting" || (state === "updating" && child)) return;
  const running = child;
  state = "quitting";
  if (!running) return app.exit(0);
  // Opening the app again while this one still closes starts a new one; its start waits for this one to finish
  // (scripts/start-owner.mjs), also the start right after an update.
  app.releaseSingleInstanceLock();
  tray?.destroy();
  try { running.send({ type: "quit" }); } catch { running.kill(); }
  // Stall rule: a stop that takes longer than the limit is ended; the child's own detached clean-up
  // (lost channel) still stops the database and unloads the workers.
  setTimeout(() => { quitLate = true; try { running.disconnect(); } catch { /* already gone */ } setTimeout(() => app.exit(1), 3000); }, QUIT_LIMIT_MS).unref();
}

async function offerCarryOver() {
  if (!base) return;
  // A copy cut off at its last step is finished before anything is asked (shell-lib.mjs).
  try { await finishCarryOver(paths.home); }
  catch (error) {
    await dialog.showMessageBox(carryFailure(undefined, error, paths.home));
    return false;
  }
  if (existsSync(path.join(paths.home, "app.env")) || !existsSync(base)) return;
  const earlier = previousVersion(readdirSync(base), app.getVersion());
  if (!earlier) return;
  const { response } = await dialog.showMessageBox({
    type: "question", buttons: [`Use my ${earlier} settings`, "Start fresh"], defaultId: 0, cancelId: 1,
    title: "CreativeField", message: `Use your settings from version ${earlier}?`,
    detail: `They are copied. Version ${earlier} keeps its own, so you can go back to it at any time. Your projects and models are shared and stay where they are.`,
  });
  if (response !== 0) return;
  // The earlier version may still be closing (restart after an update): a database must not be copied while it runs.
  // The wait can take 40 s with no window yet: after a second the start screen says what it is for.
  const notice = setTimeout(() => { createWindow(); showSplash({ view: "waiting", version: earlier }); }, 1000);
  const free = await untilFree(path.join(base, earlier), QUIT_LIMIT_MS);
  clearTimeout(notice);
  if (state === "quitting") return false; // the waiting screen was closed
  if (!free) {
    await dialog.showMessageBox({ type: "info", title: "CreativeField", message: `CreativeField ${earlier} is still running in the background`, detail: "It may have no window open. Quit it from its icon near the clock, or restart the computer, then open CreativeField again. Nothing was copied." });
    return false;
  }
  try { await carryOver(path.join(base, earlier), paths.home); }
  catch (error) {
    const failure = carryFailure(earlier, error, paths.home);
    const answer = await dialog.showMessageBox(failure);
    if (failure.buttons[answer.response] !== "Start fresh") return false;
  }
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } });
  app.on("window-all-closed", () => quit());
  app.on("before-quit", (event) => {
    if (updates?.takeRefusedQuit()) return event.preventDefault();
    if (state !== "quitting" && !(state === "updating" && !child)) { event.preventDefault(); quit(); }
  });
  void app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    guardPermissions(session.defaultSession, asker);
    if (await offerCarryOver() === false) return app.exit(0);
    if (base) noteVersion(base, app.getVersion());
    updates = createUpdates({
      app, mode: paths.mode, send, lastOtherVersion: () => (base ? lastOtherVersion(base, app.getVersion()) : undefined),
      readChannel: () => (base ? readShellSettings(base).updateChannel : undefined),
      saveChannel: (channel) => { if (base) writeShellSettings(base, { updateChannel: channel }); },
      readInstall: () => (base ? readShellSettings(base).updateInstall : undefined),
      saveInstall: (record) => { if (base) writeShellSettings(base, { updateInstall: record }); },
      stopServer, startServer, platform: process.platform,
    });
    // The waiting screen above may be open already; it goes back to the usual start screen.
    if (window) showSplash({ view: "starting" }); else createWindow();
    powerMonitor.on("shutdown", () => quit()); // macOS and Linux shutting down
    tray = new Tray(nativeImage.createFromPath(path.join(here, "tray.png")));
    tray.setToolTip("CreativeField");
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "Open CreativeField", click: () => { window?.show(); window?.focus(); } },
      { type: "separator" },
      { label: "Quit CreativeField", click: () => quit() },
    ]));
    tray.on("click", () => { window?.show(); window?.focus(); });
    startChild();
    updates.start(powerMonitor);
  });
}

handle("cf:app-info", () => ({ version: app.getVersion(), mode: paths.mode, previousVersion: base ? lastOtherVersion(base, app.getVersion()) : undefined }));
handle("cf:pick-folder", async (_event, options) => {
  const result = await dialog.showOpenDialog(window, {
    title: typeof options?.title === "string" ? options.title : "Choose a folder",
    defaultPath: typeof options?.startAt === "string" ? options.startAt : undefined,
    properties: ["openDirectory", "createDirectory"],
  });
  return result.canceled ? null : result.filePaths[0] ?? null;
});
handle("cf:show-in-folder", (_event, target) => { const real = insideOwnFolders(target); if (real) shell.showItemInFolder(real); });
const UPDATE_ACTIONS = new Set(["state", "check", "install", "goBack", "channel", "setChannel"]);
handle("cf:update", (_event, action, value) => (UPDATE_ACTIONS.has(action) ? updates?.[action]?.(value) : undefined));
handle("cf:window", (_event, action) => {
  if (!window || window.isDestroyed()) return false;
  if (action === "minimize") window.minimize();
  else if (action === "toggleMaximize") { if (window.isMaximized()) window.unmaximize(); else window.maximize(); }
  else if (action === "close") window.close();
  return window.isMaximized() || window.isFullScreen();
});
handle("cf:busy", (_event, what, on) => { if (typeof what !== "string") return; if (on) running.add(what.slice(0, 40)); else running.delete(what.slice(0, 40)); });
handle("cf:splash", (_event, action) => {
  if (action === "retry" && (state === "failed" || state === "stopped")) { showSplash({ view: "starting" }); startChild(); }
  else if (action === "retry" && deadPage) { guard.reset(); void window.loadURL(deadPage); deadPage = undefined; }
  if (action === "logs") void shell.openPath(path.join(paths.home, "logs"));
});
