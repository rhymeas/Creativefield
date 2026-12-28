// The update state as a pure reducer, plus the two small decisions around it (test: test/desktop-update.test.ts).
// Approach adapted from T3 Code's updateMachine.ts (https://github.com/pingdotgg/t3code, MIT): a downloaded update
// stays ready whatever a later check says, a failed download with a known version can be retried, and an install
// that did not happen is said at the next start.
//
// kind          event                          next
// idle          checking                       checking
// checking      none | error                   idle (offline is never said)
// idle|checking|failed|ready  found(v)         available(v); ready(v) stays ready
// available     progress                       downloading
// available|downloading  error                 failed(v), offering retry
// any           downloaded(v)                  ready(v)
// ready         install                        installing
//               lost (installer file deleted)  available, downloaded anew
// installing    install-failed                 ready, with the reason
//               install-expired                idle, notApplied (every other event is ignored here)
// A start that finds an install under way less than INSTALL_GRACE_MS old begins at installing.
// `notApplied` (the version an earlier restart should have brought) rides along until a check finds nothing.

export const STARTUP_CHECK_MS = 15_000;
export const CHECK_EVERY_MS = 60 * 60 * 1000;
/** Stall rules (AGENTS.md): a download with no new piece for this long is given up; */
export const DOWNLOAD_STALL_MS = 5 * 60 * 1000;
/** an app still here this long after the installer was started was not replaced. */
export const INSTALL_LIMIT_MS = 60_000;
/** The silent installer shows no window and can take minutes (virus scan): an old version opened meanwhile has not failed. */
export const INSTALL_GRACE_MS = 5 * 60 * 1000;

export function updateReducer(state, event) {
  const keep = state.notApplied ? { notApplied: state.notApplied } : {};
  if (state.kind === "installing") {
    if (event.type === "install-expired") return { kind: "idle", notApplied: state.version };
    return event.type === "install-failed" ? { kind: "ready", version: state.version, error: event.reason, ...keep } : state;
  }
  switch (event.type) {
    case "checking": return state.kind === "idle" ? { kind: "checking", ...keep } : state;
    case "none": return state.kind === "ready" || state.kind === "downloading" ? state : { kind: "idle" };
    case "found": return state.kind === "ready" && state.version === event.version ? state : { kind: "available", version: event.version, ...keep };
    case "progress": return { kind: "downloading", version: state.version ?? "", percent: event.percent, ...keep };
    case "downloaded": return { kind: "ready", version: event.version, ...keep };
    case "error":
      if (state.kind === "available" || state.kind === "downloading") return { kind: "failed", version: state.version, reason: event.reason, ...keep };
      return state.kind === "checking" ? { kind: "idle", ...keep } : state;
    case "lost": return state.kind === "ready" ? { kind: "available", version: state.version, ...keep } : state;
    case "install": return state.kind === "ready" ? { kind: "installing", version: state.version, ...keep } : state;
    default: return state;
  }
}

/** The version a restart should have brought, when this start still runs the version it left from. */
export function notAppliedTarget(record, version) {
  return record && record.from === version && typeof record.target === "string" && record.target !== version ? record.target : undefined;
}

/** How much longer the installer of a recorded install may still be at work. */
export function graceLeft(record, now) {
  return Number.isFinite(record?.startedAt) ? Math.min(INSTALL_GRACE_MS, Math.max(0, record.startedAt + INSTALL_GRACE_MS - now)) : 0;
}

/** A local test feed (CREATIVEFIELD_UPDATE_FEED): plain http on this computer only; anything else is ignored. */
export function testFeed(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost") && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}
