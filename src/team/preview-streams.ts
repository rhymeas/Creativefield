/* A browser keeps at most six connections open to one server (HTTP/1.1), and every live preview stream holds one for as
   long as its run lives. With five or six runs waiting on a page, nothing was left: Generate and every other request hung
   until a run finished (seen with a series of six videos, step 7, 2026-12-06). Live previews share a few
   stream slots; a run without one asks for its progress every 700 ms instead, which opens no lasting connection.
   The job feed (job-queue.ts) keeps its own stream, so requests always have three connections left. */
export const MAX_PREVIEW_STREAMS = 2;
let open = 0;

/** A slot for one live preview stream, or undefined when all are in use. Call the returned function once the stream
 *  closes; calling it again does nothing. */
export function takePreviewStream(): (() => void) | undefined {
  if (open >= MAX_PREVIEW_STREAMS) return undefined;
  open += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    open -= 1;
  };
}

/** Streams open right now (for tests). */
export function openPreviewStreams(): number {
  return open;
}
