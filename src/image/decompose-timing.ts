/** How long each model call of a layer split took, and when it started: where the time goes (user 2026-12-11, "make
 *  it 50x faster"), and the numbers the per-block comparison shows beside each result. */
export type StepTime = { step: string; startMs: number; ms: number; ok: boolean };

/** The same runner, with every call it makes written to `log` (start and length in ms from `t0`). */
export function timedRunner<R extends object>(runner: R, log: StepTime[], t0: number, now: () => number = () => performance.now()): R {
  const out = { ...runner } as Record<string, unknown>;
  for (const [name, value] of Object.entries(runner)) {
    if (typeof value !== "function") continue;
    out[name] = async (...args: unknown[]) => {
      const start = now();
      let ok = false;
      try {
        const result = await (value as (...a: unknown[]) => Promise<unknown>).apply(runner, args);
        ok = result != null;
        return result;
      } finally {
        log.push({ step: name, startMs: Math.round(start - t0), ms: Math.round(now() - start), ok });
      }
    };
  }
  return out as R;
}

/** One line per kind of call: how many, and their summed time. */
export function timingSummary(log: readonly StepTime[]): { step: string; calls: number; ms: number }[] {
  const by = new Map<string, { calls: number; ms: number }>();
  for (const t of log) { const s = by.get(t.step) ?? { calls: 0, ms: 0 }; s.calls++; s.ms += t.ms; by.set(t.step, s); }
  return [...by].map(([step, s]) => ({ step, ...s })).sort((a, b) => b.ms - a.ms);
}
