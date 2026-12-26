// Recording and drawing both need the whole computer. Whoever holds the lock works, the others wait their turn.
import {mkdirSync, readFileSync, rmSync, statSync, writeFileSync} from "node:fs";
import path from "node:path";

const folder = () => path.join(process.env.JOURNAL_MEDIA_DIR, "work"), dir = () => path.join(folder(), "busy.lock"), owner = () => path.join(dir(), "pid");
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
let held = false;

/** Gone with its process: a crashed film never blocks the next one. */
function stale() {
  try { return !alive(Number(readFileSync(owner(), "utf8"))); }
  catch { try { return Date.now() - statSync(dir()).mtimeMs > 5000; } catch { return false; } }
}
export async function hold() {
  if (held) return;
  mkdirSync(folder(), {recursive: true});
  for (let said = false; ;) {
    try { mkdirSync(dir()); writeFileSync(owner(), String(process.pid)); held = true; return; }
    catch (error) { if (error.code !== "EEXIST" && error.code !== "EPERM") throw error; }
    if (stale()) { rmSync(dir(), {recursive: true, force: true}); continue; }
    if (!said) { said = true; console.log("Waiting for another recording or film to finish"); }
    await new Promise(r => setTimeout(r, 1000));
  }
}
export function letGo() { if (held) { held = false; rmSync(dir(), {recursive: true, force: true}); } }
process.on("exit", letGo);
