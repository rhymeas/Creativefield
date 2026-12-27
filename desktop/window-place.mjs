// Where the window stands, free of Electron so it can be tested (test/window-place.test.ts): always inside the work
// area of its screen, whatever the scale, and back inside when that screen is gone. The pages are built for 1280x720
// (design rule 27); in a smaller window they are zoomed out as a whole instead of scrolling sideways.
const WANTED = { width: 1440, height: 900 };
const SMALLEST = { width: 960, height: 600 };
const PAGE = { width: 1280, height: 720 };

const shared = (from, length, start, room) => Math.max(0, Math.min(from + length, start + room) - Math.max(from, start));
const overlap = (a, b) => shared(a.x, a.width, b.x, b.width) * shared(a.y, a.height, b.y, b.height);

/** `workAreas`: every screen without its task bar, in the system's scaled units. `bounds`: where the window stands or
 *  stood; it stays on the screen that shows most of it, else it goes to the middle of the primary one. */
export function placeWindow({ workAreas, primary = workAreas[0], bounds }) {
  const best = bounds && workAreas.map((area) => ({ area, shown: overlap(bounds, area) })).sort((a, b) => b.shown - a.shown)[0];
  const area = best?.shown ? best.area : primary;
  const width = Math.min(bounds?.width ?? WANTED.width, area.width), height = Math.min(bounds?.height ?? WANTED.height, area.height);
  const inside = (at, size, start, room) => (best?.shown ? Math.min(Math.max(at, start), start + room - size) : start + Math.floor((room - size) / 2));
  return {
    bounds: { x: inside(bounds?.x, width, area.x, area.width), y: inside(bounds?.y, height, area.y, area.height), width, height },
    minimum: { width: Math.min(SMALLEST.width, area.width), height: Math.min(SMALLEST.height, area.height) },
  };
}

export const pageZoom = (width, height) => Math.floor(Math.min(1, width / PAGE.width, height / PAGE.height) * 1000) / 1000;

const screenPlace = (screen, bounds) => placeWindow({ workAreas: screen.getAllDisplays().map((display) => display.workArea), primary: screen.getPrimaryDisplay().workArea, bounds });

/** Keeps the window on a screen and its page zoomed to it, for as long as it lives. */
export function keepOnScreen(window, screen) {
  const zoom = () => { if (window.isDestroyed()) return; const { width, height } = window.getContentBounds(); if (width && height) window.webContents.setZoomFactor(pageZoom(width, height)); };
  /* `moved` by the person: only a window too big for its new screen is touched, it may hang over an edge. */
  const fit = (moved) => {
    if (window.isDestroyed()) return;
    const now = window.getNormalBounds(), place = screenPlace(screen, now);
    window.setMinimumSize(place.minimum.width, place.minimum.height);
    const free = !window.isMaximized() && !window.isFullScreen() && !window.isMinimized();
    if (free && (moved !== true || place.bounds.width < now.width || place.bounds.height < now.height)) window.setBounds(place.bounds);
    zoom();
  };
  const screensChanged = () => fit();
  for (const event of ["display-added", "display-removed", "display-metrics-changed"]) screen.on(event, screensChanged);
  window.on("closed", () => { for (const event of ["display-added", "display-removed", "display-metrics-changed"]) screen.removeListener(event, screensChanged); });
  window.on("moved", () => fit(true));
  for (const event of ["restore", "unmaximize"]) window.on(event, screensChanged);
  window.on("resize", zoom);
  window.webContents.on("did-finish-load", zoom);
  fit();
}
