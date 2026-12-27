// The window never stays stuck (acceptance run 2026-12-27: the page hung, the graphics process vanished, the window
// was invisible, still caught clicks, and its X is drawn by the page). A dead or hung page is loaded again, and a
// close request ends within CLOSE_MS whatever the page does. The server's own clean stop follows the window closing.
// While the person is being asked something the page waits for the answer: that is no hang, and no timer runs.

export const CLOSE_MS = 4000;
export const HANG_MS = 10_000;
/** Electron reports "does not answer" for the time a question was open only after the answer. */
export const ANSWER_GRACE_MS = 1000;
/** More loads than this within CRASH_WINDOW_MS end in `giveUp`: a page that always dies is not loaded for ever. */
export const CRASH_LIMIT = 3;
export const CRASH_WINDOW_MS = 5 * 60_000;

export function guardWindow(window, app, { closeMs = CLOSE_MS, hangMs = HANG_MS, log = () => {}, giveUp = () => {} } = {}) {
  let closing, hung, address, asking = false, answeredAt = -Infinity, gaveUp = false, loads = [];
  const contents = window.webContents;
  const clear = () => { clearTimeout(closing); clearTimeout(hung); closing = hung = undefined; };
  const reload = (why) => {
    if (window.isDestroyed() || gaveUp) return;
    loads = loads.filter((at) => Date.now() - at < CRASH_WINDOW_MS);
    if (loads.length >= CRASH_LIMIT) {
      gaveUp = true;
      log(`== page not loaded again: ${why}`);
      giveUp(address);
    } else {
      loads.push(Date.now());
      log(`== page loaded again: ${why}`);
      void contents.loadURL(address ?? contents.getURL()).catch(() => {});
    }
    if (!window.isVisible()) window.show();
    contents.invalidate();
  };
  contents.on("did-finish-load", () => { address = contents.getURL(); });
  contents.on("render-process-gone", (_event, details) => {
    if (details?.reason === "clean-exit") return;
    /* A close that waits for this page ends now. */
    if (closing) return window.destroy();
    setImmediate(() => reload(`its process ended (${details?.reason})`));
  });
  const gpuGone = (_event, details) => { if (details?.type === "GPU" && details.reason !== "clean-exit") setTimeout(() => reload("the graphics process ended"), 500); };
  app.on("child-process-gone", gpuGone);
  window.on("unresponsive", () => {
    if (asking || Date.now() - answeredAt < ANSWER_GRACE_MS) return;
    log("== the page does not answer");
    hung ??= setTimeout(() => contents.forcefullyCrashRenderer(), hangMs);
    /* Electron also says this about 5 s after an X the person answered quickly: a page that still answers is fine. */
    void contents.executeJavaScript("1").then(answered, () => {});
  });
  const answered = () => { clearTimeout(hung); hung = undefined; };
  window.on("responsive", answered);
  window.on("closed", () => { clear(); app.removeListener("child-process-gone", gpuGone); });
  const api = {
    /** Puts a question to the person. The page is held meanwhile, so neither the hang nor the close timer runs. */
    ask(question) {
      const waiting = closing !== undefined;
      clear();
      asking = true;
      let goesOn = false;
      try { return (goesOn = question()); }
      finally {
        asking = false;
        answeredAt = Date.now();
        if (waiting && goesOn) api.closing();
      }
    },
    /** A close was asked for and nothing holds it: it happens, answered by the page or not. */
    closing() { closing ??= setTimeout(() => { if (!window.isDestroyed()) window.destroy(); }, closeMs); },
    /** The person chose to stay. */
    keep() { clear(); },
    /** Try again after giving up. */
    reset() { loads = []; gaveUp = false; },
  };
  return api;
}
