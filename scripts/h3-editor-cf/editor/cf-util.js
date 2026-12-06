// Shared tiny helpers for CreativeField's H3 Editor modules (drag lifecycle, safe storage, microtask DOM observer).

/** Run a window-level pointer drag until pointerup or pointercancel, removing both listeners cleanly. */
export function startDrag(event, onMove, onUp) {
  if (event?.preventDefault) event.preventDefault();
  const move = (ev) => onMove(ev);
  const up = (ev) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    onUp?.(ev);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

/** Read JSON from localStorage safely, returning `fallback` on missing or invalid values. */
export function readStore(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
}

/** Write JSON to localStorage safely. */
export function writeStore(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* storage unavailable */ }
}

/** Microtask-debounced MutationObserver (works in background tabs where rAF pauses). Returns a trigger `soon()`. */
export function observeDom(flag, fn, root = typeof document !== "undefined" ? document.documentElement : null, opts = { childList: true, subtree: true }) {
  if (typeof document === "undefined" || !root || globalThis[flag]) return () => {};
  globalThis[flag] = true;
  let scheduled = false;
  let pending = [];
  const run = () => {
    scheduled = false;
    const records = pending;
    pending = [];
    fn(records);
  };
  const soon = (records) => {
    if (Array.isArray(records) && records.length) pending.push(...records);
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(run);
  };
  new MutationObserver((records) => soon(records)).observe(root, opts);
  soon([]);
  return () => soon([]);
}

/** Non-negative timeline frame under `clientX` inside `lane` at `zoom`. */
export function frameAt(lane, clientX, zoom) {
  const box = lane.getBoundingClientRect();
  return Math.max(0, (clientX - box.left) / zoom);
}
