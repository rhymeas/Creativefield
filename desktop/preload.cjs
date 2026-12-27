// The only functions a screen can reach in the desktop shell (src/platform/bridge.ts, DesktopApi).
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("creativefield", {
  appInfo: () => ipcRenderer.invoke("cf:app-info"),
  pickFolder: (options) => ipcRenderer.invoke("cf:pick-folder", options),
  showInFolder: (target) => ipcRenderer.invoke("cf:show-in-folder", target),
  busy: (what, on) => ipcRenderer.invoke("cf:busy", what, on),
  ...(process.argv.includes("--cf-frame=custom") ? { window: {
    minimize: () => ipcRenderer.invoke("cf:window", "minimize"),
    toggleMaximize: () => ipcRenderer.invoke("cf:window", "toggleMaximize"),
    close: () => ipcRenderer.invoke("cf:window", "close"),
    isMaximized: () => ipcRenderer.invoke("cf:window", "isMaximized"),
    subscribe: (listener) => {
      const handler = (_event, maximized) => listener(maximized);
      ipcRenderer.on("cf:window-state", handler);
      return () => ipcRenderer.removeListener("cf:window-state", handler);
    },
  } } : {}),
  update: {
    state: () => ipcRenderer.invoke("cf:update", "state"),
    check: () => ipcRenderer.invoke("cf:update", "check"),
    install: () => ipcRenderer.invoke("cf:update", "install"),
    goBack: () => ipcRenderer.invoke("cf:update", "goBack"),
    channel: () => ipcRenderer.invoke("cf:update", "channel"),
    setChannel: (channel) => ipcRenderer.invoke("cf:update", "setChannel", channel),
    subscribe: (listener) => {
      const handler = (_event, state) => listener(state);
      ipcRenderer.on("cf:update-state", handler);
      return () => ipcRenderer.removeListener("cf:update-state", handler);
    },
  },
});
// The start screen's two buttons; the app itself never uses these.
contextBridge.exposeInMainWorld("creativefieldShell", {
  retry: () => ipcRenderer.invoke("cf:splash", "retry"),
  logs: () => ipcRenderer.invoke("cf:splash", "logs"),
  close: () => ipcRenderer.invoke("cf:window", "close"),
  onSplashPercent: (listener) => {
    const handler = (_event, percent) => listener(percent);
    ipcRenderer.on("cf:splash-percent", handler);
    return () => ipcRenderer.removeListener("cf:splash-percent", handler);
  },
  onSplashStage: (listener) => {
    const handler = (_event, text) => listener(text);
    ipcRenderer.on("cf:splash-stage", handler);
    return () => ipcRenderer.removeListener("cf:splash-stage", handler);
  },
});
// The design system styles the frameless window through this mark (src/ds/desktop.css, rule 92).
const customFrame = process.argv.includes("--cf-frame=custom");
const mark = (maximized) => { if (maximized) document.documentElement.dataset.window = "maximized"; else delete document.documentElement.dataset.window; };
window.addEventListener("DOMContentLoaded", () => {
  document.documentElement.dataset.shell = "desktop";
  if (!customFrame) return;
  document.documentElement.dataset.frame = "custom";
  void ipcRenderer.invoke("cf:window", "isMaximized").then(mark);
});
ipcRenderer.on("cf:window-state", (_event, maximized) => mark(maximized));
