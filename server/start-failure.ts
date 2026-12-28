/* Why the server could not start, as a sentence for the person. It goes to the start script (scripts/start-local.mjs),
   which hands it to the desktop app's start screen; the full error stays in the log. Typed start failures are the
   idea of T3 Code's backend exit reasons (MIT, github.com/pingdotgg/t3code, packages/contracts/src/desktopBootstrap.ts). */
export function plainStartReason(error: unknown): string | undefined {
  const { code } = (error ?? {}) as { code?: unknown };
  if (code === "EADDRINUSE") return "Another program is using CreativeField's port. Close it or restart the computer, then try again.";
  /* 53100: Postgres says its disk is full. */
  if (code === "ENOSPC" || code === "53100") return "The drive with your CreativeField data is full. Free some space, then try again.";
  if (code === "EACCES" || code === "EPERM") return "CreativeField was not allowed to use one of its folders. A virus scanner or backup program may be holding it. Try again in a minute.";
  /* Any other answer of the database while it is prepared (five characters with a digit: a Postgres error code; EBUSY and EPIPE are Node's). */
  if (typeof code === "string" && /^(?=.*\d)[0-9A-Z]{5}$/.test(code)) return "CreativeField could not prepare its database. Restart the computer and try again; your files are kept.";
  return undefined;
}

/** Tells the start script about an error that ends the start. Changes nothing else: the process still ends as before.
 *  Returns the function to call once the server listens. */
export function reportStartFailure(send = process.send?.bind(process)): () => void {
  const report = (error: unknown) => {
    const failed = plainStartReason(error);
    if (failed) send?.({ failed });
  };
  process.on("uncaughtExceptionMonitor", report);
  return () => { process.off("uncaughtExceptionMonitor", report); };
}
