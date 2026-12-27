/* How fast the install job downloads, for "about 2 min left". The job samples its byte total once a second; the rate
   is measured over the last 10 s, so a short stall or a burst does not swing the estimate. Unknown (undefined) until
   two seconds of samples exist or when nothing arrived in the window. */

export type RateSample = {at: number; bytes: number};

export const RATE_WINDOW_MS = 10_000;

/** Adds a sample, drops those older than the window, and returns the window (mutated in place). */
export function addSample(samples: RateSample[], sample: RateSample, windowMs = RATE_WINDOW_MS) {
  samples.push(sample);
  while (samples.length > 1 && samples[0].at < sample.at - windowMs) samples.shift();
  return samples;
}

/** Bytes per second over the samples; undefined while it cannot be told. */
export function bytesPerSecond(samples: RateSample[]): number | undefined {
  if (samples.length < 2) return undefined;
  const first = samples[0], last = samples[samples.length - 1];
  const seconds = (last.at - first.at) / 1000, bytes = last.bytes - first.bytes;
  return seconds >= 2 && bytes > 0 ? bytes / seconds : undefined;
}

/** A time left is only worth saying from a speed that has held this long. */
export const STEADY_MS = 30_000;

/** The measured speed, but only after it has been there without a gap for STEADY_MS. */
export function steadyRate() {
  let since: number | undefined;
  return (samples: RateSample[], at: number): number | undefined => {
    const rate = bytesPerSecond(samples);
    since = rate === undefined ? undefined : since ?? at;
    return since !== undefined && at - since >= STEADY_MS ? rate : undefined;
  };
}
