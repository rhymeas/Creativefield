/* The starter packs still being downloaded, kept in a small file so the whole queue survives closing the app: the one
   tool in flight is kept by server/pending-install.ts, this keeps what was chosen. Written when the downloads start,
   removed when the last one is there or the person presses Stop; after a failure it stays for the next start. */
import {mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import path from "node:path";
import {homePath, localFolder} from "../paths";

/** `engine`: the engine itself is still being set up (no worker yet); `reason`: why it failed last. */
export type SetupQueue = {workerId: string; packs: string[]; drive?: string; starts: number; engine?: {workspaceId: string; reason?: string}};
const file = () => homePath("pending-setup.json");

export function readQueue(): SetupQueue | undefined {
  try {
    const value = JSON.parse(readFileSync(file(), "utf8")) as Partial<SetupQueue>;
    const engine = typeof value.engine?.workspaceId === "string" ? value.engine : undefined;
    if (!Array.isArray(value.packs) || !value.packs.every(id => typeof id === "string") || !engine && (typeof value.workerId !== "string" || !value.packs.length)) return undefined;
    return {...(engine ? {engine} : {}), workerId: value.workerId ?? "", packs: value.packs, ...(localFolder(value.drive) ? {drive: value.drive} : {}), starts: Number.isInteger(value.starts) ? value.starts! : 0};
  } catch { return undefined; }
}
export function writeQueue(value: SetupQueue) {
  try { mkdirSync(path.dirname(file()), {recursive: true}); writeFileSync(file(), JSON.stringify(value)); }
  catch { /* a home folder that cannot be written only loses the resume, never the download */ }
}
export function forgetQueue() {
  try { rmSync(file(), {force: true}); } catch { /* nothing to forget */ }
}
