/* Which start owns a settings folder. Defect 2026-12-27: the clean-up helper of a closed app stopped the database of
   the app opened again a few seconds later.

   Every start holds the folder's local pipe for its whole life; the system frees it when the process ends, also after a
   crash, so no pid is ever guessed. After taking it the start writes its token to <home>/start-owner.json, and its
   address once it answers (removed again as soon as it closes).

   State       holds the pipe   event                                next
   waiting     -                pipe free                            owner (claim, write token)
   waiting     -                earlier start or helper has it       waiting (told to the shell, up to CLAIM_LIMIT_MS)
   waiting     -                the holder has an address            opens it and ends (terminal beside app, or back)
   owner       start            quit (window, tray, update)          closing
   owner       start            quit while still starting            closing (as soon as nothing is half started)
   owner       start            process ends or crashes              left over
   closing     start            workers and database stopped, exit   left over
   left over   -                helper takes the pipe, token is its  cleaning
   left over   -                a newer start wrote its token        helper ends and touches nothing
   cleaning    helper           done                                 free

   So only one of them ever stops or starts anything, and a helper only stops what its own start left behind. */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { processAlive, takeLock } from "./supervisor-lock.mjs";

/** How long a new start waits for the earlier one; setup or a database recovery can take minutes. */
export const CLAIM_LIMIT_MS = 5 * 60_000;
const POLL_MS = 250;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tokenFile = (home) => path.join(home, "start-owner.json");

function pipeOf(home) {
  const resolved = path.resolve(home);
  const id = createHash("sha256").update(process.platform === "win32" ? resolved.toLowerCase() : resolved).digest("hex").slice(0, 24);
  return process.platform === "win32" ? `\\\\.\\pipe\\creativefield-${id}` : path.join(os.tmpdir(), `cf-${id}.sock`);
}

const listen = (pipe) => new Promise((resolve, reject) => {
  const server = net.createServer((socket) => socket.destroy());
  server.once("error", (error) => (error.code === "EADDRINUSE" ? resolve(null) : reject(error)));
  server.listen(pipe, () => { server.unref(); resolve(server); });
});

const answers = (target) => new Promise((resolve) => {
  const socket = net.connect(target);
  socket.once("connect", () => { socket.destroy(); resolve(true); });
  socket.once("error", () => resolve(false));
});

/** The folder's pipe for this process, or null while another process has it. Outside Windows a socket file stays
 *  behind after a crash: nobody answering on it means it is free, and one process at a time may remove it. */
async function hold(home) {
  const pipe = pipeOf(home);
  const held = await listen(pipe);
  if (held || process.platform === "win32") return held;
  const lock = takeLock(`${pipe}.lock`);
  if (!lock.held) return null;
  try {
    if (await answers(pipe)) return null;
    rmSync(pipe, { force: true });
    return await listen(pipe);
  } finally { lock.release(); }
}

/** The owner's record, or null while it cannot be read (being written, held by a scanner, gone). */
function readOwner(home) {
  try { const owner = JSON.parse(readFileSync(tokenFile(home), "utf8")); return owner?.token ? owner : null; } catch { return null; }
}

/** The owner's address, for a start beside it; without one the address is withdrawn. */
export function publishAddress(home, token, address = {}) {
  try { writeFileSync(tokenFile(home), JSON.stringify({ token, ...address })); } catch { /* a start beside this one then waits */ }
}

/** Makes this process the owner until it ends. `onWait` gets the share of the limit used and the holder's record;
 *  answering true gives up (returns false). */
export async function claimHome(home, token, { onWait = () => {}, limitMs = CLAIM_LIMIT_MS } = {}) {
  const since = Date.now();
  while (!await hold(home)) {
    const waited = Date.now() - since;
    if (waited >= limitMs) throw new Error("CreativeField is still closing. Wait a moment, then start it again.");
    if (await onWait(waited / limitMs, readOwner(home))) return false;
    await pause(POLL_MS);
  }
  mkdirSync(home, { recursive: true });
  try { writeFileSync(tokenFile(home), JSON.stringify({ token })); }
  catch (error) { throw new Error(`CreativeField cannot write ${tokenFile(home)} (${error.code}). Remove the write protection from that file, then start again.`); }
  return true;
}

/** How long a clean-up helper waits for a record it cannot read before it leaves everything alone. */
const UNREADABLE_LIMIT_MS = 30_000;

/** For a clean-up helper: waits for its own start to end, then runs `work` while holding the folder. Ends without
 *  running it as soon as a newer start owns the folder. */
export async function afterOwnStart(home, token, work, { unreadableLimitMs = UNREADABLE_LIMIT_MS } = {}) {
  let unreadable = 0;
  while (token) {
    const owner = readOwner(home);
    if (owner && owner.token !== token) return;
    const held = owner && await hold(home);
    if (held) {
      try {
        // Read again while holding: a newer start may have come and gone in between.
        const now = readOwner(home);
        if (now) { if (now.token === token) await work(); return; }
      } finally { held.close(); }
    }
    unreadable = owner ? 0 : unreadable || Date.now();
    if (unreadable && Date.now() - unreadable >= unreadableLimitMs) return;
    await pause(POLL_MS);
  }
}

/** A database of that folder that still answers, also one of a version that does not hold the pipe. */
async function databaseRuns(home) {
  let lines;
  try { lines = readFileSync(path.join(home, "postgres", "postmaster.pid"), "utf8").split(/\r?\n/); } catch { return false; }
  return processAlive(Number(lines[0])) && Number(lines[3]) > 0 && answers({ host: "127.0.0.1", port: Number(lines[3]) });
}

/** Waits until nothing runs or closes on this folder; false when it still does after `limitMs`. */
export async function untilFree(home, limitMs) {
  for (const since = Date.now(); ; await pause(POLL_MS)) {
    const held = await hold(home);
    const free = !!held && !await databaseRuns(home);
    held?.close();
    if (free) return true;
    if (Date.now() - since >= limitMs) return false;
  }
}
