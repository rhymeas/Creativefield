/* A large file downloads in several byte ranges at once, all written into the one .part file (, Speed).
   Measured 2026-12-10 on Hugging Face's file servers: one connection got 2.1 MB/s, 16 at once 83 MB/s, so a
   newcomer's 17 GB starter takes minutes instead of hours.

   Progress of every range lives in "<file>.part.json", so closing the app resumes each range where it stopped. A
   range that goes silent for `silentMs` is reconnected at once (the stall rule of server/model-install.ts); a range
   that fails without bringing bytes waits 2 s, 5 s and 15 s between tries, longer when the server asks for it
   (server/download-retry.ts). A server that ignores ranges (answers
   200) makes the caller fall back to one plain stream. Each range never writes outside its own bytes. */
import {open, readFile, rm, writeFile, type FileHandle} from "node:fs/promises";
import {existsSync} from "node:fs";
import {answerError, giveUp, retryDelay, type DownloadError} from "./download-retry";

/** Connections per file and the size below which one stream is enough. */
export const SEGMENTS = 16;
export const SEGMENT_MIN_BYTES = 256 * 2 ** 20;
const MAX_FREE_RESUMES = 50;

type Range = {start: number; end: number; done: number};
type Progress = {url: string; bytes: number; ranges: Range[]};

export class RangesUnsupported extends Error {}

/** Splits [0, bytes) into `count` ranges; bytes already in a plain .part (`have`) count as done. */
export function planRanges(bytes: number, count: number, have = 0): Range[] {
  const size = Math.ceil(bytes / count);
  const ranges: Range[] = [];
  for (let start = 0; start < bytes; start += size) {
    const end = Math.min(bytes, start + size);
    ranges.push({start, end, done: Math.max(0, Math.min(end, have) - start)});
  }
  return ranges;
}

export async function segmentedDownload(input: {
  url: string; bytes: number; part: string; headers: Record<string, string>; signal: AbortSignal; silentMs: number;
  /** Bytes on disk so far, after every chunk. */
  onProgress: (done: number) => void;
  pause?: (ms: number) => Promise<unknown>; count?: number;
}): Promise<void> {
  const {url, bytes, part, headers, signal, silentMs, onProgress} = input;
  const pause = input.pause ?? ((ms: number) => new Promise(resolve => setTimeout(resolve, ms)));
  const sidecar = `${part}.json`;
  let progress: Progress | undefined, foreign = false;
  try {
    const saved = JSON.parse(await readFile(sidecar, "utf8")) as Progress;
    if (saved.url === url && saved.bytes === bytes && Array.isArray(saved.ranges)) progress = saved; else foreign = true;
  } catch { foreign = existsSync(sidecar); }
  const fresh = !progress;
  if (!progress) {
    /* Without a progress file the .part can only come from a single-stream download (the progress file is written
       before the first byte), so its bytes are the head of the file. With a progress file for another file or size,
       the .part has gaps: start over. */
    if (foreign && existsSync(part)) await writeFile(part, "");
    const have = !foreign && existsSync(part) ? (await open(part, "r").then(async handle => { try { return (await handle.stat()).size; } finally { await handle.close(); } })) : 0;
    progress = {url, bytes, ranges: planRanges(bytes, input.count ?? SEGMENTS, Math.min(have, bytes))};
    await writeFile(sidecar, JSON.stringify(progress));
  }
  const ranges = progress.ranges;
  const total = () => ranges.reduce((sum, range) => sum + range.done, 0);
  if (!existsSync(part)) await writeFile(part, "");
  const file: FileHandle = await open(part, "r+");
  let dirty = false;
  const save = async () => { if (dirty) { dirty = false; await writeFile(sidecar, JSON.stringify(progress)); } };
  const saver = setInterval(() => void save().catch(() => undefined), 2000);
  onProgress(total());
  try {
    await Promise.all(ranges.map(range => fetchRange(range)));
    dirty = true; await save();
  } catch (error) {
    /* The single stream takes over from an empty .part: no progress file may claim ranges for it. */
    if (error instanceof RangesUnsupported) { dirty = false; await rm(sidecar, {force: true}); }
    throw error;
  } finally {
    clearInterval(saver);
    await file.close();
  }

  async function fetchRange(range: Range) {
    let attempt = 0, resumes = 0;
    while (range.done < range.end - range.start) {
      if (signal.aborted) throw new Error("stopped");
      const from = range.start + range.done, before = range.done;
      const stall = new AbortController();
      let watchdog: ReturnType<typeof setTimeout> | undefined;
      const quiet = () => { clearTimeout(watchdog); watchdog = setTimeout(() => stall.abort(), silentMs); };
      try {
        quiet();
        const response = await fetch(url, {headers: {...headers, range: `bytes=${from}-${range.end - 1}`}, signal: AbortSignal.any([signal, stall.signal]), redirect: "follow"});
        if (response.status === 200) {
          await response.body?.cancel().catch(() => undefined);
          /* Only safe to switch to one stream before any range wrote bytes. */
          if (fresh && total() === 0) throw new RangesUnsupported("The server does not send parts of a file.");
          throw Object.assign(new Error("The download server stopped sending parts of the file. Try again."), {final: true});
        }
        if (response.status !== 206) { await response.body?.cancel().catch(() => undefined); throw answerError(response); }
        if (!response.body) throw new Error("The download sent no data.");
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          quiet();
          const room = range.end - range.start - range.done;
          const piece = chunk.byteLength > room ? chunk.subarray(0, room) : chunk;
          await file.write(piece, 0, piece.byteLength, range.start + range.done);
          range.done += piece.byteLength; dirty = true;
          onProgress(total());
          if (range.done >= range.end - range.start) break;
        }
        clearTimeout(watchdog);
        /* An answer that ends without bytes counts as a failed try, so it can never loop for free. */
        if (range.done === before) throw new Error("The download sent no data.");
      } catch (error) {
        clearTimeout(watchdog);
        const err = error as DownloadError;
        if (signal.aborted) throw new Error("stopped");
        if (err instanceof RangesUnsupported || err.final || err.code === "ENOSPC") throw err;
        if (range.done > before && ++resumes <= MAX_FREE_RESUMES) { attempt = 0; continue; }
        const wait = retryDelay(attempt++, err);
        if (wait === undefined) throw giveUp(err, stall.signal.aborted);
        await pause(wait);
      }
    }
  }
}

/** The progress file goes once the whole file is checked (or thrown away). */
export const forgetRanges = (part: string) => rm(`${part}.json`, {force: true});
