// The start screen's one number (desktop/splash.html). Each start stage (scripts/start-local.mjs, cf:splash-stage)
// weighs as long as it took on this computer's last start; inside a stage the number moves with the time, never past
// the stage's end, never back, and reaches 100 only when the app is ready. A stage that ends early makes no jump: the
// rest of the way is shared out among the stages still to come. A stage that takes longer than expected moves on only
// while the start script reports that its server still lives (`waiting`, share of the longest wait).

export const FIRST_STAGE = "Setting up your local database (first time only)";
const BOOT = "boot";
/** Seconds, used until this computer has measured its own. */
export const DEFAULT_SECONDS = { [BOOT]: 3, [FIRST_STAGE]: 8, "Starting your local database": 5, "Opening your studio": 12, "Almost ready": 2 };

/** The last stretch, once the app answers: the numbers still to show up to 100, so it never opens from a low one. */
export const closingSteps = (from, count = 8) => Array.from({ length: count }, (_, i) => Math.round(from + ((100 - from) * (i + 1)) / count));

export function startProgress({ first, times = {}, now = Date.now() }) {
  const expected = Object.keys(DEFAULT_SECONDS).filter((name) => first || name !== FIRST_STAGE);
  /* A stage measured as instant was still measured: it weighs next to nothing, not its guess. */
  const seconds = (name) => (times[name] >= 0 ? Math.max(times[name], 0.1) : DEFAULT_SECONDS[name]);
  const measured = {};
  let stage = BOOT, since = now, base = 0, shown = 0, waited = 0;
  const close = (at) => { measured[stage] = (at - since) / 1000; };
  /** The part of what is left, from `from`, that the stage `name` takes of it and the stages after it. */
  const share = (name, from) => ((100 - from) * seconds(name)) / expected.slice(expected.indexOf(name)).reduce((sum, next) => sum + seconds(next), 0);
  const reached = (at) => {
    const inside = Math.min((at - since) / 1000, seconds(stage));
    const value = base + (share(stage, base) * inside) / seconds(stage);
    return inside === seconds(stage) ? value + Math.max(0, 99 - value) * waited : value;
  };
  return {
    stage(name, at = Date.now()) {
      if (!expected.includes(name) || expected.indexOf(name) <= expected.indexOf(stage)) return;
      close(at);
      base = Math.max(shown, reached(at));
      for (const skipped of expected.slice(expected.indexOf(stage) + 1, expected.indexOf(name))) base += share(skipped, base);
      stage = name;
      since = at;
      waited = 0;
    },
    waiting(part) { waited = part > 0 ? Math.min(part, 1) : 0; },
    percent(at = Date.now()) {
      shown = Math.max(shown, Math.min(99, Math.floor(reached(at))));
      return shown;
    },
    /** The app is ready: the times to keep for the next start. */
    done(at = Date.now()) {
      close(at);
      return { ...times, ...measured };
    },
  };
}
