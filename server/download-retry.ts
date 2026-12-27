/* When a model download tries again, how long it waits, and what a person reads when it gives up (masterplan
   "Seamless install", Layer 4). A busy or briefly broken download server (429, 5xx) or a dropped connection gets
   three waits, 2 s, 5 s and 15 s, or longer when the server asks for it (Retry-After, at most 60 s); the bytes on
   disk stay and the next try continues after them. A sign-in wall (401, 403) or a missing file (404, 410) never
   tries again. Used by server/model-install.ts (one stream) and server/segmented-download.ts (each range). */

/** The waits between tries; tests make them short. */
export const downloadRetry = {waits: [2000, 5000, 15000], retryAfterMaxMs: 60_000};

export type DownloadError = Error & {final?: boolean; status?: number; retryAfterMs?: number; code?: string};

/** Retry-After in seconds or as an HTTP date; undefined when absent or unreadable. */
export function retryAfterMs(value: string | null | undefined, now = Date.now()) {
  if (!value?.trim()) return undefined;
  if (/^\d+$/.test(value.trim())) return Number(value.trim()) * 1000;
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

const final = (message: string, status: number): DownloadError => Object.assign(new Error(message), {final: true, status});

/** The error for an answer that brought no file. 408, 429 and 5xx may try again; every other answer is final. */
export function answerError(response: Response): DownloadError {
  const {status} = response;
  if (status === 401 || status === 403) return final("This model needs your free Hugging Face permission.", status);
  if (status === 404 || status === 410) return final("This file is no longer at its download address. Update CreativeField, then try again.", status);
  if (status === 408 || status === 429 || status >= 500) return Object.assign(new Error(`The download answered ${status}.`), {status, retryAfterMs: retryAfterMs(response.headers.get("retry-after"))});
  return final(`The download answered ${status}.`, status);
}

/** The wait after failed try number `attempt` (0-based), or undefined once the three waits are used. */
export function retryDelay(attempt: number, error?: DownloadError) {
  const wait = downloadRetry.waits[attempt];
  if (wait === undefined) return undefined;
  const asked = error?.retryAfterMs;
  return asked === undefined ? wait : Math.max(wait, Math.min(asked, downloadRetry.retryAfterMaxMs));
}

const NETWORK = /fetch failed|socket hang up|terminated|other side closed|ECONNRESET|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EPIPE|UND_ERR/i;
const networkError = (error: DownloadError) => {
  const cause = (error as {cause?: {code?: string; message?: string}}).cause;
  return NETWORK.test(`${error.code ?? ""} ${error.message} ${cause?.code ?? ""} ${cause?.message ?? ""}`);
};

/** The sentence a person reads once the waits are used up. Our own sentences pass through unchanged. */
export function giveUp(error: DownloadError, stalled: boolean): Error {
  const keeps = "Try again in a few minutes; the download continues where it stopped.";
  if (stalled) return new Error("The download stopped sending data. Try again; it continues where it stopped.");
  if (error.status === 429) return new Error(`The download server is busy right now. ${keeps}`);
  if (error.status === 408 || (error.status ?? 0) >= 500) return new Error(`The download server is having trouble right now. ${keeps}`);
  if (networkError(error)) return new Error("The connection to the download server keeps dropping. Check the internet connection, then try again; the download continues where it stopped.");
  return error;
}

/** The wait between tries. Stop ends it at once: the server can ask for up to a minute. */
export async function pauseUnlessStopped(pause: (ms: number) => Promise<unknown>, ms: number, signal: AbortSignal) {
  let stop = () => {};
  const stopped = new Promise<void>(resolve => { if (signal.aborted) resolve(); else signal.addEventListener("abort", stop = () => resolve(), {once: true}); });
  try { await Promise.race([pause(ms), stopped]); }
  finally { signal.removeEventListener("abort", stop); }
}
