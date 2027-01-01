/* How the app talks to the Film Studio editor about one example film (server/film-demos.ts). The editor goes on
   unpacking after its sender is gone, and only says so through CreativeField's own GET projects/open
   (scripts/h3-editor-cf/hooks_archive.py):
     opening | ready | partial (never finished) | absent      and, from here: old (no such hook) | silent */
import {createReadStream} from "node:fs";
import {stat} from "node:fs/promises";
import {request as httpRequest, type IncomingMessage} from "node:http";
import {request as httpsRequest} from "node:https";
import {pipeline} from "node:stream/promises";

export const EDITOR_OLD = "This Film Studio cannot open example projects yet. Update Film Studio, then try again.";
export const SILENT = "The Film Studio did not answer. Start ComfyUI, then press Try again.";
export const TOO_SLOW = "Opening the example project took too long, so it was stopped. Press Try again.";
export const NOT_REMOVED = "What was half opened could not be removed yet. It is removed at the next try or app start.";

/** importMs: the longest one import may take (a large zip on a slow disk), and the longest wait to take one back. */
export type Timing = {importMs: number; pollMs: number};
export const TIMING: Timing = {importMs: 30 * 60_000, pollMs: 2000};

/** A failure that another start of the app cannot fix, so the download does not continue by itself. */
export const deadEnd = (message: string) => Object.assign(new Error(message), {noResume: true});

export type OpenState = "opening" | "ready" | "partial" | "absent" | "old" | "silent";
export type Reply = {folder?: unknown; projects?: unknown; error?: unknown; open_by_name?: unknown; state?: unknown};

const refused = (body: Reply) => new Error(`The Film Studio could not open the example project${typeof body.error === "string" ? `: ${body.error.slice(0, 300)}` : ""}. Press Try again.`);

export async function editor(origin: string, address: string, init: RequestInit = {}, signal?: AbortSignal): Promise<Reply> {
  const limit = AbortSignal.timeout(30_000);
  const response = await fetch(`${origin}${address}`, {...init, redirect: "error", signal: signal ? AbortSignal.any([signal, limit]) : limit})
    .catch(() => { throw new Error(SILENT); });
  const body = await response.json().catch(() => ({})) as Reply;
  if (!response.ok) throw refused(body);
  return body;
}

/** Whether the editor can open under a given name ("old" when not), and where the open of `folder` stands. */
export async function openState(origin: string, folder?: string): Promise<OpenState> {
  const response = await fetch(`${origin}/h3take/api/projects/open${folder ? `?name=${folder}` : ""}`, {redirect: "error", signal: AbortSignal.timeout(10_000)}).catch(() => undefined);
  if (!response || response.status >= 500) return "silent";
  const body = await response.json().catch(() => ({})) as Reply;
  return body.open_by_name !== 1 ? "old" : (body.state as OpenState | undefined) ?? "absent";
}

/** Sends the zip from disk and waits for the unpacked project. Not fetch: its own limit of 5 minutes for the first
    byte of the answer ends a large import that is doing well; here only `signal` ends it. */
export async function sendZip(origin: string, folder: string, zip: string, signal: AbortSignal): Promise<Reply> {
  const url = new URL(`${origin}/h3take/api/projects/open?name=${folder}`), {size} = await stat(zip);
  const answer = await new Promise<IncomingMessage>((resolve, reject) => {
    const sending = (url.protocol === "https:" ? httpsRequest : httpRequest)(url,
      {method: "POST", agent: false, signal, headers: {"content-type": "application/zip", "content-length": size}}, resolve);
    sending.on("error", reject);
    pipeline(createReadStream(zip), sending).catch(reject);
  }).catch(() => { throw new Error(SILENT); });
  const chunks: Buffer[] = [];
  try { for await (const chunk of answer) chunks.push(chunk as Buffer); } catch { throw new Error(SILENT); }
  let body: Reply = {};
  try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Reply; } catch { /* no reason given */ }
  if (answer.statusCode !== 200) throw refused(body);
  return body;
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Where an open stands once it has ended. */
export async function whenEnded(origin: string, folder: string, signal: AbortSignal, {pollMs}: Timing) {
  for (;;) {
    const state = await openState(origin, folder);
    signal.throwIfAborted();
    if (state === "old") throw deadEnd(EDITOR_OLD);
    if (state === "silent") throw new Error(SILENT);
    if (state !== "opening") return state;
    await pause(pollMs);
  }
}

/** Takes back what an open made, trying until the open has really ended. Throws NOT_REMOVED when it cannot.
    `wanted`: asked before each step, so a folder that a new install now opens is left alone. */
export async function removeFolder(origin: string, folder: string, {importMs, pollMs}: Timing, wanted = () => true) {
  const remove = () => editor(origin, `/h3take/api/project/${encodeURIComponent(folder)}`, {method: "DELETE"})
    .then(() => console.log(`== example project: removed the unfinished folder ${folder} from the Film Studio`), () => undefined);
  const until = Date.now() + importMs;
  for (let silent = 0; wanted();) {
    const state = await openState(origin, folder);
    if (state === "absent") return;
    /* An editor without the hook cannot be asked; it has at most what it answered with. */
    if (state === "old") return remove();
    if (state === "silent") { if (++silent >= 3) break; }
    else { silent = 0; if (state !== "opening") await remove(); }
    if (Date.now() > until) break;
    await pause(pollMs);
  }
  if (wanted()) throw new Error(NOT_REMOVED);
}
