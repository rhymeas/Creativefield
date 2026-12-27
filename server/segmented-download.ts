/* A large file downloads over several connections at once into the one .part file (, Speed).
   Measured 2026-12-10 on Hugging Face's file servers: one connection got 2.1 MB/s, 16 at once 83 MB/s, so a
   newcomer's 17 GB starter takes minutes instead of hours.

   The connections fetch neighbouring blocks of a small moving window, held in memory; the file is only written in
   order, so it never grows past the bytes really loaded. exFAT has no sparse files: writing 16 ranges at far-apart
   places made Windows fill the gaps with zeros and froze a USB hard disk. A slow disk holds the window still, which
   slows the download; the file is flushed every 64 MB or 2 s, so unwritten data never piles up.

   Progress lives in "<file>.part.json" (saved after each flush), so closing the app resumes where it stopped. A .part
   left by the earlier far-apart writer keeps its format: only its missing bytes are fetched, again in order. A
   connection that goes silent for `silentMs` is reconnected at once (the stall rule of server/model-install.ts); one
   that fails without bringing bytes waits 2 s, 5 s and 15 s between tries, longer when the server asks for it
   (server/download-retry.ts). A server that ignores ranges (answers 200) makes the caller fall back to one plain
   stream. */
import {open, readFile, rename, rm, stat, writeFile, type FileHandle} from "node:fs/promises";
import {existsSync} from "node:fs";
import path from "node:path";
import {answerError, giveUp, pauseUnlessStopped, retryDelay, type DownloadError} from "./download-retry";
import {folderGone, folderGoneSentence} from "./install-place";

/** Connections per file and the size below which one stream is enough. */
export const SEGMENTS = 16;
export const SEGMENT_MIN_BYTES = 256 * 2 ** 20;
/** One request's size, and how many blocks may be under way: at most this much sits in memory. */
export const BLOCK_BYTES = 16 * 2 ** 20;
export const WINDOW_BLOCKS = 24;
const FLUSH_BYTES = 64 * 2 ** 20, FLUSH_MS = 2000;
const MAX_FREE_RESUMES = 50;

type Range = {start: number; end: number; done: number};
type Progress = {url: string; bytes: number; ranges: Range[]};
/** Bytes [from, to) of `range`; `got` have arrived, `chunks` are those not written yet. */
type Block = {range: Range; from: number; to: number; got: number; chunks: Uint8Array[]};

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
  /** Bytes loaded so far, after every chunk. */
  onProgress: (done: number) => void;
  pause?: (ms: number) => Promise<unknown>; count?: number; block?: number; window?: number;
}): Promise<void> {
  const {url, bytes, part, headers, signal, silentMs, onProgress} = input;
  const pause = input.pause ?? ((ms: number) => new Promise(resolve => setTimeout(resolve, ms)));
  const count = input.count ?? SEGMENTS, blockBytes = input.block ?? BLOCK_BYTES, window = input.window ?? WINDOW_BLOCKS;
  const sidecar = `${part}.json`;
  /* A drive that was unplugged answers with a code; the person reads the usual sentence. */
  const plain = (error: unknown) => folderGone(error) ? new Error(folderGoneSentence(path.dirname(part))) : error as Error;
  const onDisk = () => stat(part).then(info => info.size, () => 0);
  /* Written beside and renamed, so closing the app mid-save never leaves half a progress file. */
  const save = async () => {
    const text = JSON.stringify(progress);
    await writeFile(`${sidecar}.new`, text);
    await rename(`${sidecar}.new`, sidecar).catch(() => writeFile(sidecar, text));
  };

  let progress: Progress | undefined, foreign = false;
  try {
    const saved = JSON.parse(await readFile(sidecar, "utf8")) as Progress;
    if (saved.url === url && saved.bytes === bytes && Array.isArray(saved.ranges)) progress = saved; else foreign = true;
  } catch { foreign = existsSync(sidecar); }
  const fresh = !progress;
  let file: FileHandle;
  try {
    if (!progress) {
      /* Without a progress file the .part can only come from a single-stream download (the progress file is written
         before the first byte), so its bytes are the head of the file. With a progress file for another file or size,
         the .part may have gaps: start over. */
      if (foreign && existsSync(part)) await writeFile(part, "");
      progress = {url, bytes, ranges: planRanges(bytes, count, Math.min(await onDisk(), bytes))};
      await save();
    }
    if (!existsSync(part)) await writeFile(part, "");
    /* Never trust progress for bytes the file does not have (removed or cut off). */
    const size = await onDisk();
    for (const range of progress.ranges) range.done = Math.max(0, Math.min(range.done, size - range.start));
    file = await open(part, "r+");
  } catch (error) { throw plain(error); }

  const blocks: Block[] = [];
  for (const range of progress.ranges)
    for (let from = range.start + range.done; from < range.end; from += blockBytes)
      blocks.push({range, from, to: Math.min(range.end, from + blockBytes), got: 0, chunks: []});
  let done = progress.ranges.reduce((sum, range) => sum + range.done, 0);
  let head = 0, next = 0, direct: string | undefined;
  let failure: unknown, diskError: unknown;
  const stop = new AbortController(), ending = AbortSignal.any([signal, stop.signal]);
  const waiting: (() => void)[] = [];
  const changed = () => { for (const wake of waiting.splice(0)) wake(); };
  const change = () => new Promise<void>(resolve => waiting.push(resolve));
  ending.addEventListener("abort", changed);
  onProgress(done);
  try {
    const writing = write().catch(error => { diskError = error; stop.abort(); });
    await Promise.all(Array.from({length: count}, () => connection().catch(error => { failure ??= error; stop.abort(); })));
    changed();
    await writing;
    if (diskError) throw plain(diskError);
    if (signal.aborted) throw new Error("stopped");
    /* The single stream takes over from an empty .part: no progress file may claim ranges for it. */
    if (failure instanceof RangesUnsupported) await rm(sidecar, {force: true});
    if (failure) throw failure;
  } finally {
    ending.removeEventListener("abort", changed);
    await file.close().catch(() => undefined);
  }

  /* The only writer: the lowest unfinished block, in order. What arrived in order is kept when the download stops. */
  async function write() {
    let unflushed = 0, flushed = Date.now();
    const flush = async () => { await file.datasync(); await save(); unflushed = 0; flushed = Date.now(); };
    while (head < blocks.length) {
      const block = blocks[head], {range} = block;
      if (block.chunks.length) {
        const data = Buffer.concat(block.chunks.splice(0));
        for (let at = 0; at < data.length;) {
          const {bytesWritten} = await file.write(data, at, data.length - at, range.start + range.done);
          at += bytesWritten; range.done += bytesWritten;
        }
        unflushed += data.length;
        if (unflushed >= FLUSH_BYTES || Date.now() - flushed >= FLUSH_MS) await flush();
      } else if (range.start + range.done >= block.to) { head++; changed(); }
      else if (ending.aborted) break;
      else await change();
    }
    if (!(failure instanceof RangesUnsupported)) await flush();
  }

  async function connection() {
    while (!ending.aborted && next < blocks.length) {
      if (next >= head + window) await change();
      else await fetchBlock(blocks[next++]);
    }
  }

  async function fetchBlock(block: Block) {
    let attempt = 0, resumes = 0;
    while (block.got < block.to - block.from) {
      if (ending.aborted) return;
      const from = block.from + block.got, before = block.got;
      /* The address the server redirected to serves the next blocks too; asking the first one for every block would
         run into its request limit. The sign-in never goes to another host. */
      const target = direct ?? url;
      const sent = new URL(target).origin === new URL(url).origin ? headers : Object.fromEntries(Object.entries(headers).filter(([key]) => key.toLowerCase() !== "authorization"));
      const stall = new AbortController();
      let watchdog: ReturnType<typeof setTimeout> | undefined;
      const quiet = () => { clearTimeout(watchdog); watchdog = setTimeout(() => stall.abort(), silentMs); };
      try {
        quiet();
        const response = await fetch(target, {headers: {...sent, range: `bytes=${from}-${block.to - 1}`}, signal: AbortSignal.any([ending, stall.signal]), redirect: "follow"});
        if (response.status === 200) {
          await response.body?.cancel().catch(() => undefined);
          /* Only safe to switch to one stream before any bytes arrived. */
          if (fresh && done === 0) throw new RangesUnsupported("The server does not send parts of a file.");
          throw Object.assign(new Error("The download server stopped sending parts of the file. Try again."), {final: true});
        }
        if (response.status !== 206) { await response.body?.cancel().catch(() => undefined); throw answerError(response); }
        if (!response.body) throw new Error("The download sent no data.");
        if (response.redirected) direct = response.url;
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          quiet();
          const room = block.to - block.from - block.got;
          const piece = chunk.byteLength > room ? chunk.subarray(0, room) : chunk;
          block.chunks.push(piece);
          block.got += piece.byteLength; done += piece.byteLength;
          onProgress(done);
          changed();
          if (block.got >= block.to - block.from) break;
        }
        clearTimeout(watchdog);
        /* An answer that ends without bytes counts as a failed try, so it can never loop for free. */
        if (block.got === before) throw new Error("The download sent no data.");
      } catch (error) {
        clearTimeout(watchdog);
        const err = error as DownloadError;
        if (ending.aborted) return;
        /* A redirected address can expire: ask the first one again. */
        if (target !== url) { direct = undefined; if (block.got > before || err.status) continue; }
        if (err instanceof RangesUnsupported || err.final) throw err;
        if (block.got > before && ++resumes <= MAX_FREE_RESUMES) { attempt = 0; continue; }
        const wait = retryDelay(attempt++, err);
        if (wait === undefined) throw giveUp(err, stall.signal.aborted);
        await pauseUnlessStopped(pause, wait, ending);
      }
    }
  }
}

/** The progress file goes once the whole file is checked (or thrown away). */
export const forgetRanges = (part: string) => Promise.all([rm(`${part}.json`, {force: true}), rm(`${part}.json.new`, {force: true})]).then(() => undefined);
