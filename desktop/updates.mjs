// App updates and going back a version. Only an installed app updates itself: a portable folder
// is replaced by unpacking a newer one beside it, and a checkout updates through git.
//
// States: idle -> checking -> idle | available -> downloading -> ready | failed. `ready` installs on restart.
// Going back downloads the installer of the last version used here and installs it over this one; that
// version's settings folder was never touched, so it starts exactly as it was left.
//
// Channel (Developer Mode): "stable" takes only full releases; "beta" also takes GitHub prereleases
// (tags such as v0.5.1-beta.1, marked prerelease by .github/workflows/release.yml). The choice is kept per
// installation in the shell's settings (desktop/shell-lib.mjs, shell.json); main.mjs passes read and save.
const REPO = "rhymeas/Creativefield";

export const UPDATE_CHANNELS = ["stable", "beta"];
/** Pure: anything that is not "beta" is the stable channel. */
export const normalizeChannel = (value) => (value === "beta" ? "beta" : "stable");
/** Pure: the electron-updater settings for a channel. Stable says no to prereleases explicitly: electron-updater
 *  would otherwise offer them to a version that is itself a prerelease. Never sets `channel`, which would also
 *  allow downgrades. */
export const channelSettings = (channel) => ({ allowPrerelease: normalizeChannel(channel) === "beta" });

async function electronUpdater() {
  const { default: pkg } = await import("electron-updater");
  return pkg.autoUpdater;
}

export function createUpdates({ app, mode, send, lastOtherVersion, readChannel = () => undefined, saveChannel = () => {}, loadUpdater = electronUpdater }) {
  let state = { kind: "idle" };
  let updater;
  let channel = normalizeChannel(readChannel());
  const set = (next) => { state = next; send("cf:update-state", state); return state; };
  const enabled = app.isPackaged && mode === "installed";
  const channelState = () => (enabled ? { available: true, channel } : { available: false });

  async function load() {
    if (updater || !enabled) return updater;
    updater = await loadUpdater();
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;
    Object.assign(updater, channelSettings(channel));
    updater.on("checking-for-update", () => set({ kind: "checking" }));
    updater.on("update-not-available", () => set({ kind: "idle" }));
    updater.on("update-available", (info) => set({ kind: "available", version: info.version }));
    updater.on("download-progress", (progress) => set({ kind: "downloading", version: state.version ?? "", percent: Math.round(progress.percent) }));
    updater.on("update-downloaded", (info) => set({ kind: "ready", version: info.version }));
    updater.on("error", () => set({ kind: "failed", reason: "The update could not be downloaded. CreativeField keeps working and tries again at the next start." }));
    return updater;
  }

  return {
    state: () => state,
    async check() { const u = await load(); if (u) await u.checkForUpdates().catch(() => undefined); return state; },
    /** At start: never interrupts, never shows an error for being offline. */
    checkQuietly() { void this.check(); },
    async install() { const u = await load(); if (u && state.kind === "ready") u.quitAndInstall(false, true); },
    async goBack() {
      const u = await load(); const version = lastOtherVersion();
      if (!u || !version) return;
      u.allowDowngrade = true;
      u.setFeedURL({ provider: "generic", url: `https://github.com/${REPO}/releases/download/v${version}` });
      await u.checkForUpdates().catch(() => undefined);
    },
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
}
