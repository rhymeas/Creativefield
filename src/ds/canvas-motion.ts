/** Coordinates active pan/zoom gestures with background reload work (hydration, image upgrades, 3D snapshots).
 *  Zero React state: moving the canvas pauses heavy main-thread and decode bursts immediately, and resumes them
 *  as soon as the gesture settles, so pan/scroll/zoom stay smooth even right after a reload. */

const idleListeners = new Set<() => void>();
let activeGestures = 0;
let wheelTimer: ReturnType<typeof setTimeout> | undefined;
let moving = false;

function notifyIdle() {
  if (moving || idleListeners.size === 0) return;
  const pending = [...idleListeners];
  idleListeners.clear();
  for (const fn of pending) fn();
}

function updateMoving() {
  const next = activeGestures > 0 || wheelTimer !== undefined;
  if (moving === next) return;
  moving = next;
  if (!moving) notifyIdle();
}

/** True while any WorkbenchStage is actively panning or wheel-zooming. */
export function isCanvasMoving(): boolean {
  return moving;
}

/** Marks the start of a continuous pointer gesture (pan drag); pair with `endCanvasMotion`. */
export function beginCanvasMotion(): void {
  activeGestures += 1;
  updateMoving();
}

/** Marks the end of a continuous pointer gesture. */
export function endCanvasMotion(): void {
  activeGestures = Math.max(0, activeGestures - 1);
  updateMoving();
}

/** Marks a discrete motion tick (wheel zoom/pan) active for `holdMs` before settling. */
export function touchCanvasMotion(holdMs = 160): void {
  if (wheelTimer !== undefined) clearTimeout(wheelTimer);
  wheelTimer = setTimeout(() => {
    wheelTimer = undefined;
    updateMoving();
  }, holdMs);
  updateMoving();
}

/** Resets motion state immediately (for tests and unmount cleanup). */
export function resetCanvasMotion(): void {
  activeGestures = 0;
  if (wheelTimer !== undefined) {
    clearTimeout(wheelTimer);
    wheelTimer = undefined;
  }
  moving = false;
  notifyIdle();
}

/** Runs `fn` immediately if the canvas is idle, or once the active gesture settles. Returns a cancel handle. */
export function whenCanvasIdle(fn: () => void): () => void {
  if (!moving) {
    fn();
    return () => undefined;
  }
  idleListeners.add(fn);
  return () => {
    idleListeners.delete(fn);
  };
}

/** Resolves once the canvas is not actively panning/zooming. */
export function waitForCanvasIdle(): Promise<void> {
  if (!moving) return Promise.resolve();
  return new Promise(resolve => {
    whenCanvasIdle(resolve);
  });
}

/* ── Bounded, motion-aware image decode queue ──
 * Prevents dozens of simultaneous full-res/larger-copy image fetches and decodes from saturating the browser's
 * 6-connection host pool and main-thread paint queue while the user is panning or zooming right after reload. */

type DecodeTask = { run: () => Promise<void>; cancelled: boolean };
const MAX_CONCURRENT_DECODES = 4;
const decodeQueue: DecodeTask[] = [];
let activeDecodes = 0;
let decodeScheduled = false;

function pumpDecodes(): void {
  decodeScheduled = false;
  if (moving) {
    if (decodeQueue.length > 0) whenCanvasIdle(schedulePump);
    return;
  }
  while (activeDecodes < MAX_CONCURRENT_DECODES && decodeQueue.length > 0) {
    const task = decodeQueue.shift()!;
    if (task.cancelled) continue;
    activeDecodes += 1;
    void task.run().finally(() => {
      activeDecodes -= 1;
      if (moving) {
        if (decodeQueue.length > 0) whenCanvasIdle(schedulePump);
      } else {
        schedulePump();
      }
    });
  }
}

function schedulePump(): void {
  if (decodeScheduled || decodeQueue.length === 0) return;
  if (moving) {
    whenCanvasIdle(schedulePump);
    return;
  }
  decodeScheduled = true;
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => pumpDecodes());
  } else {
    setTimeout(pumpDecodes, 0);
  }
}

/** Schedules an off-main-thread image decode, paused during active pan/zoom and capped to a small concurrency window. */
export function enqueueImageDecode(run: () => Promise<void>): () => void {
  const task: DecodeTask = { run, cancelled: false };
  decodeQueue.push(task);
  schedulePump();
  return () => {
    task.cancelled = true;
  };
}
