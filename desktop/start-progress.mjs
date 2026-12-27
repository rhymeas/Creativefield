// The start screen's one number (desktop/splash.html). Each start stage (scripts/start-local.mjs, cf:splash-stage)
// weighs as long as it took on this computer's last start; inside a stage the number moves with the time, never past
// the stage's end, never back, and reaches 100 only when the app is ready. A stage that takes longer than expected
// moves on only while the start script reports that its server still lives (`waiting`, share of the longest wait).

export const FIRST_STAGE = "Setting up your local database (first time only)";
const BOOT = "boot";
/** Seconds, used until this computer has measured its own. */
export const DEFAULT_SECONDS = { [BOOT]: 3, [FIRST_STAGE]: 40, "Starting your local database": 5, "Opening your studio": 12, "Almost ready": 2 };

export function startProgress({ first, times = {}, now = Date.now() }) {
  const expected = Object.keys(DEFAULT_SECONDS).filter((name) => first || name !== FIRST_STAGE);
  const seconds = (name) => (times[name] > 0 ? times[name] : DEFAULT_SECONDS[name]);
  const total = expected.reduce((sum, name) => sum + seconds(name), 0);
  const measured = {};
  let stage = BOOT, since = now, shown = 0, waited = 0;
  const close = (at) => { measured[stage] = (at - since) / 1000; };
  return {
    stage(name, at = Date.now()) {
      if (!expected.includes(name) || expected.indexOf(name) <= expected.indexOf(stage)) return;
      close(at);
      stage = name;
      since = at;
    },
    waiting(share) { waited = share > 0 ? Math.min(share, 1) : 0; },
    percent(at = Date.now()) {
      const before = expected.slice(0, expected.indexOf(stage)).reduce((sum, name) => sum + seconds(name), 0);
      const inside = Math.min((at - since) / 1000, seconds(stage));
      const reached = (100 * (before + inside)) / total;
      const over = inside === seconds(stage) ? (99 - reached) * waited : 0;
      shown = Math.max(shown, Math.min(99, Math.floor(reached + over)));
      return shown;
    },
    /** The app is ready: the times to keep for the next start. */
    done(at = Date.now()) {
      close(at);
      return { ...times, ...measured };
    },
  };
}
