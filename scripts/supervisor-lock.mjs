/* One supervisor per worker on a computer.
   Seen 2026-12-06: a second supervisor for the same worker could not start ComfyUI (its port was taken), gave up after
   three restarts and kept sending "given_up" heartbeats, so the app flipped between running and "restart the computer"
   every 30 s. A supervisor now takes <home>/supervisors/<worker id>.lock (its pid) before it starts anything; when a
   living supervisor already holds it, the new one says so and exits without starting ComfyUI or sending heartbeats.
   A lock whose pid is gone (a crash, a restart of the computer) is taken over. */
import {mkdirSync, openSync, writeSync, closeSync, readFileSync, unlinkSync} from "node:fs";
import path from "node:path";

/** Is that process still running (signal 0 only asks). EPERM means it runs under another user: still alive. */
export function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === "EPERM"; }
}

export function lockFile(home, worker) { return path.join(home, "supervisors", `${worker}.lock`); }

/** Takes the worker's lock for this process. Returns {held: true, release} or {held: false, pid} of the living holder. */
export function takeLock(file, pid = process.pid, alive = processAlive) {
  mkdirSync(path.dirname(file), {recursive: true});
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(file, "wx");
      try { writeSync(fd, String(pid)); } finally { closeSync(fd); }
      return {held: true, release: () => { try { if (Number(readFileSync(file, "utf8").trim()) === pid) unlinkSync(file); } catch { /* gone */ } }};
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      let holder = NaN;
      try { holder = Number(readFileSync(file, "utf8").trim()); } catch { /* removed meanwhile: try again */ }
      if (holder !== pid && alive(holder)) return {held: false, pid: holder};
      try { unlinkSync(file); } catch { /* another starter removed it first */ }
    }
  }
  return {held: false, pid: NaN};
}
