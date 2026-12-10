/* The download that is still to finish, kept in a small file so it survives closing the app.
   Written when an install starts, removed when it finishes or the person presses Stop; a failed one stays and is
   tried again at the next start (server/install-resume.ts). Only the tool and the ComfyUI are kept: the files and
   their addresses are worked out again from the tool list, never read back from this file. */
import {mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import path from "node:path";
import {homePath} from "./paths";

export type PendingInstall = {capabilityId: string; workerId: string; starts: number};

const file = () => homePath("pending-install.json");

export function readPending(): PendingInstall | undefined {
  try {
    const value = JSON.parse(readFileSync(file(), "utf8")) as Partial<PendingInstall>;
    if (typeof value.capabilityId !== "string" || typeof value.workerId !== "string") return undefined;
    return {capabilityId: value.capabilityId, workerId: value.workerId, starts: Number.isInteger(value.starts) ? value.starts! : 0};
  } catch { return undefined; }
}

export function writePending(value: PendingInstall) {
  try { mkdirSync(path.dirname(file()), {recursive: true}); writeFileSync(file(), JSON.stringify(value)); }
  catch { /* a home folder that cannot be written only loses the resume, never the download */ }
}

export function forgetPending() {
  try { rmSync(file(), {force: true}); } catch { /* nothing to forget */ }
}
