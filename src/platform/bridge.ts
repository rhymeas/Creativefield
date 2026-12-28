/* The one door between the screen and the shell it runs in (, rule 5 of the
   creativefield-architecture skill). The same screens run in the desktop app and in a browser tab
   (hosted site, a phone on the home network). Screens never touch Electron: they call `platform`,
   and in a browser every call has a quiet answer.

   Only things a browser cannot do belong here: native folder dialogs, showing a file in the file
   manager, app updates and going back a version. Hardware facts, the engine and downloads are the
   server's job (plain HTTP), so they also work from a phone that is connected to the desktop app. */

export type InstallMode = "dev" | "portable" | "installed" | "custom";
export type UpdateState = (
  | {kind: "idle"}
  | {kind: "checking"}
  | {kind: "available"; version: string}
  | {kind: "downloading"; version: string; percent: number}
  | {kind: "ready"; version: string; /** Why the last restart to update did not happen. */ error?: string}
  | {kind: "installing"; version: string}
  | {kind: "failed"; version: string; reason: string}
) & {/** The version an earlier restart should have brought, but did not. */ notApplied?: string};

/** Stable takes only full releases; Beta also takes test versions (GitHub prereleases). */
export type UpdateChannel = "stable" | "beta";
/** `available: false` where the app does not update itself: a browser, a portable folder, a checkout. */
export type UpdateChannelState = {available: false} | {available: true; channel: UpdateChannel};

export type AppInfo = {version: string; mode: InstallMode; /** An earlier version whose settings are still on this computer. */ previousVersion?: string};

/** Present only where the shell draws no system frame (Windows, Linux): the app draws the buttons itself. */
export type WindowApi = {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
  subscribe(listener: (maximized: boolean) => void): () => void;
};

/** What the desktop shell puts on `window.creativefield` (desktop/preload.cjs). */
export type DesktopApi = {
  appInfo(): Promise<AppInfo>;
  pickFolder(options?: {title?: string; startAt?: string}): Promise<string | null>;
  showInFolder(path: string): Promise<void>;
  /** Something that goes on while the app is open (setup, downloads): closing the window then asks first. */
  busy?(what: "setup" | "download", on: boolean): Promise<void>;
  window?: WindowApi;
  update: {
    state(): Promise<UpdateState>;
    /** `checkFailed`: no answer could be had (offline). */
    check(): Promise<UpdateState & {checkFailed?: boolean}>;
    /** Restarts into the downloaded version. */
    install(): Promise<void>;
    /** Restarts into the previous version; its settings were never touched. */
    goBack(): Promise<void>;
    subscribe(listener: (state: UpdateState) => void): () => void;
    /** Absent in a shell older than the choice. */
    channel?(): Promise<UpdateChannelState>;
    setChannel?(channel: UpdateChannel): Promise<UpdateChannelState>;
  };
};

declare global { interface Window { creativefield?: DesktopApi } }

export type Platform = Omit<DesktopApi, "update"> & {kind: "desktop" | "browser"; update: Required<DesktopApi["update"]>};

const noChannel = {
  channel: async (): Promise<UpdateChannelState> => ({available: false}),
  setChannel: async (): Promise<UpdateChannelState> => ({available: false}),
};

const browser: Platform = {
  kind: "browser",
  appInfo: async () => ({version: "", mode: "custom"}),
  pickFolder: async () => null,
  showInFolder: async () => {},
  update: {
    state: async () => ({kind: "idle"}),
    check: async () => ({kind: "idle"}),
    install: async () => {},
    goBack: async () => {},
    subscribe: () => () => {},
    ...noChannel,
  },
};

/** Pure, so tests can pass a stand-in. */
export function resolvePlatform(desktop: DesktopApi | undefined): Platform {
  return desktop ? {...desktop, kind: "desktop", update: {...noChannel, ...desktop.update}} : browser;
}

export const platform: Platform = resolvePlatform(typeof window === "undefined" ? undefined : window.creativefield);
