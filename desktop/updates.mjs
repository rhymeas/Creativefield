// App updates and going back a version. Only an installed app updates itself: a portable folder
// is replaced by unpacking a newer one beside it, and a checkout updates through git.
//
// The states are in update-machine.mjs; `ready` installs on restart, or when the app is quit. Checks run 15 s
// after start, hourly and on wake, one at a time (approach: T3 Code's DesktopUpdates.ts, MIT). An install first
// stops the background program completely (database and workers), then runs the installer silently.
// Where the installer cannot be trusted to take over, the app stays open: a refused start swallows the quit that
// electron-updater still asks for, and an app not replaced within a minute says so. macOS does not update itself
// while its builds are unsigned (Squirrel.Mac refuses them); the release pill with the download link shows there.
// Going back downloads the installer of the last version used here and installs it over this one; that
// version's settings folder was never touched, so it starts exactly as it was left.
//
// Channel (Developer Mode): "stable" takes only full releases; "beta" also takes GitHub prereleases
// (tags such as v0.5.1-beta.1, marked prerelease by .github/workflows/release.yml). The choice is kept per
// installation in the shell's settings (desktop/shell-lib.mjs, shell.json); main.mjs passes read and save.
import { existsSync } from "node:fs";
import { CHECK_EVERY_MS, DOWNLOAD_STALL_MS, INSTALL_LIMIT_MS, STARTUP_CHECK_MS, graceLeft, notAppliedTarget, testFeed, updateReducer } from "./update-machine.mjs";

const REPO = "rhymeas/Creativefield";
const GITHUB_FEED = { provider: "github", owner: "rhymeas", repo: "Creativefield" };

export const UPDATE_CHANNELS = ["stable", "beta"];
/** Pure: anything that is not "beta" is the stable channel. */
export const normalizeChannel = (value) => (value === "beta" ? "beta" : "stable");
/** Pure: the electron-updater settings for a channel. Stable says no to prereleases explicitly: electron-updater
 *  would otherwise offer them to a version that is itself a prerelease. Never sets `channel`, which would also
 *  allow downgrades. */
export const channelSettings = (channel) => ({ allowPrerelease: normalizeChannel(channel) === "beta" });

/** The downloaded installer is no longer on disk (deleted by a cleaner or antivirus). NsisUpdater would still try
 *  it, fall back to opening the file and quit the app without a word. */
const installerGone = ({ installerPath }) => installerPath !== undefined && !(installerPath && existsSync(installerPath));

async function electronUpdater() {
  const { default: pkg } = await import("electron-updater");
  return pkg.autoUpdater;
}

export function createUpdates({ app, mode, send, lastOtherVersion, readChannel = () => undefined, saveChannel = () => {}, readInstall = () => undefined, saveInstall = () => {}, stopServer = async () => {}, startServer = () => {}, platform, env = process.env, loadUpdater = electronUpdater }) {
  const enabled = app.isPackaged && mode === "installed" && platform !== "darwin";
  /** The record only serves the next start's message: a failed write never stops an update or the start. */
  const remember = (record) => { try { saveInstall(record); } catch { /* a hint only */ } };
  let state = { kind: "idle" };
  /** How long an install begun before this start may still be at work. */
  let pending = 0;
  if (enabled) {
    const record = readInstall();
    if (record) {
      const target = notAppliedTarget(record, app.getVersion());
      pending = target ? graceLeft(record, Date.now()) : 0;
      if (pending) state = { kind: "installing", version: target };
      else {
        if (target) state = { kind: "idle", notApplied: target };
        remember(undefined);
      }
    }
  }
  let updater, loading;
  let channel = normalizeChannel(readChannel());
  /** The check and the download under way; a second one never starts beside them. */
  let checking, download;
  /** Marks the download under way as alive. */
  let alive;
  /** True once the background program is stopped and the installer is being started. */
  let launching = false;
  /** electron-updater asks the app to quit right after starting the installer; refusedQuit: that start failed. */
  let quitPending = false, refusedQuit = false, installLimit;
  const feed = testFeed(env.CREATIVEFIELD_UPDATE_FEED);
  const set = (event) => {
    const next = updateReducer(state, event);
    if (next !== state) { state = next; send("cf:update-state", state); }
    return state;
  };
  const channelState = () => (enabled ? { available: true, channel } : { available: false });
  const couldNotInstall = (error) => {
    launching = false;
    clearTimeout(installLimit);
    refusedQuit = quitPending;
    // Left set, electron-updater ignores the next try without a word.
    updater.quitAndInstallCalled = false;
    remember(undefined);
    set({ type: "install-failed", reason: error?.message || String(error) });
    startServer();
  };

  async function setUp() {
    const loaded = await loadUpdater();
    loaded.autoDownload = true;
    loaded.autoInstallOnAppQuit = true;
    Object.assign(loaded, channelSettings(channel));
    if (feed) loaded.setFeedURL({ provider: "generic", url: feed });
    loaded.on("checking-for-update", () => set({ type: "checking" }));
    loaded.on("update-not-available", () => set({ type: "none" }));
    loaded.on("update-available", (info) => set({ type: "found", version: info.version }));
    loaded.on("download-progress", (progress) => { alive?.(); set({ type: "progress", percent: Math.round(progress.percent) }); });
    loaded.on("update-downloaded", (info) => set({ type: "downloaded", version: info.version }));
    loaded.on("error", (error) => {
      // While installing, only an installer that would not start counts; electron-updater reports it here.
      if (state.kind !== "installing") set({ type: "error", reason: "The update could not be downloaded." });
      else if (launching) couldNotInstall(error);
    });
    updater = loaded;
    return updater;
  }
  const load = async () => (enabled ? updater ?? (loading ??= setUp().finally(() => { loading = undefined; })) : undefined);

  /** Holds `download` until it ends, and gives it up when nothing arrives any more. */
  function follow({ downloadPromise, cancellationToken }) {
    download = new Promise((done) => {
      let timer, ended = false;
      const end = () => {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        alive = download = undefined;
        done();
      };
      alive = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          cancellationToken?.cancel();
          set({ type: "error", reason: "The update download stopped arriving." });
          end();
        }, DOWNLOAD_STALL_MS);
        timer.unref?.();
      };
      alive();
      downloadPromise.then(end, end);
    });
  }

  const updates = {
    state: () => state,
    /** `checkFailed` marks an answer that could not be had (offline); only a person who asked is told. */
    async check() {
      const u = await load();
      if (!u || download || state.kind === "installing") return state;
      checking ??= (async () => {
        try {
          const result = await u.checkForUpdates();
          if (result?.downloadPromise) follow(result);
          return false;
        } catch { return true; }
      })().finally(() => { checking = undefined; });
      return (await checking) ? { ...state, checkFailed: true } : state;
    },
    /** Never interrupts, never shows an error for being offline. */
    checkQuietly() { void this.check().catch(() => undefined); },
    /** 15 s after start, every hour after that, and when the computer wakes. */
    start(powerMonitor) {
      if (!enabled) return;
      const run = () => this.checkQuietly();
      setTimeout(run, STARTUP_CHECK_MS).unref?.();
      setInterval(run, CHECK_EVERY_MS).unref?.();
      powerMonitor?.on("resume", run);
    },
    /** Restart into the downloaded version: everything stops first, then the installer runs unseen. */
    async install() {
      const u = await load();
      if (!u || state.kind !== "ready") return state;
      const version = state.version;
      const downloadAgain = async () => { set({ type: "lost" }); await download; await this.check(); return state; };
      if (installerGone(u)) return downloadAgain();
      set({ type: "install" });
      try {
        remember({ from: app.getVersion(), target: version, startedAt: Date.now() });
        await stopServer();
        // The stop can take a while: look once more.
        if (installerGone(u)) { couldNotInstall(new Error("The downloaded installer is gone.")); return downloadAgain(); }
        launching = true;
        u.quitAndInstall(false, true);
        if (launching) {
          quitPending = true;
          setImmediate(() => { quitPending = false; });
          installLimit = setTimeout(() => couldNotInstall(new Error("The installer did not take over.")), INSTALL_LIMIT_MS);
          installLimit.unref?.();
        }
      } catch (error) { couldNotInstall(error); }
      return state;
    },
    async goBack() {
      const u = await load(); const version = lastOtherVersion();
      if (!u || !version || state.kind === "installing") return;
      await checking; await download;
      try {
        u.allowDowngrade = true;
        u.setFeedURL({ provider: "generic", url: `https://github.com/${REPO}/releases/download/v${version}` });
        await this.check();
        await download;
        if (state.kind === "ready" && state.version === version) await this.install();
      } finally {
        // Whatever became of it, later checks look for new versions again.
        u.allowDowngrade = false;
        u.setFeedURL(feed ? { provider: "generic", url: feed } : GITHUB_FEED);
      }
    },
    /** True once, for the quit that follows an installer that would not start: the app must stay open. */
    takeRefusedQuit() { const refused = refusedQuit; refusedQuit = false; return refused; },
    /** `{available: false}` where this app does not update itself (portable folder, checkout). */
    channel: async () => channelState(),
    /** Saves the choice and looks for an update on the new channel right away (quietly, like at start). */
    async setChannel(value) {
      if (!enabled || !UPDATE_CHANNELS.includes(value)) return channelState();
      if (value !== channel) {
        channel = value;
        saveChannel(value);
        if (updater) Object.assign(updater, channelSettings(channel));
        if (state.kind === "idle" || state.kind === "failed") this.checkQuietly();
      }
      return channelState();
    },
  };
  if (pending) setTimeout(() => {
    remember(undefined);
    set({ type: "install-expired" });
    updates.checkQuietly();
  }, pending).unref?.();
  return updates;
}
