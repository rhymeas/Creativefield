/* May a pending run start on this worker as far as memory goes? Today's floor (memory-guard.ts) for every local worker,
   and on this computer also what the workflow needs (commit-need.ts). Here too: the first guess at its RAM need before
   the workflow ever ran, the size on disk of the model files it loads. */
import {stat} from "node:fs/promises";
import path from "node:path";
import type {Pool} from "pg";
import type {CapabilityBundle} from "../src/capabilities/types";
import {keepFreeShare} from "../src/capabilities/hardware";
import {commitBook, commitLow, commitState, commitWaitNote, freeRam, hasRoomToStart, MIN_FREE_RAM_SHARE, type CommitRead} from "./memory-guard";
import {ramSentence, type CommitBook} from "./commit-need";
import {familyOf, isLightPack, onThisComputer, usesGraphicsCard} from "./gpu-lane";
import {comfyFolders, FOLDER_FALLBACK} from "./model-install";

type Call = (path: string, init?: RequestInit) => Promise<Response>;
type Worker = {id: string; kind?: string; origin: string; api_prefix?: string; inventory?: Parameters<typeof usesGraphicsCard>[0]["inventory"]};

/** Bytes on disk of the model files the workflow's local route loads, from the folders its ComfyUI reads. Files that
 *  are not there count nothing; 0 means unknown. Of the effect adapters only one is ever loaded: they are left out. */
export async function modelBytes(bundle: CapabilityBundle, folders: {all: (key: string) => string[]}): Promise<number> {
  const route = bundle.manifest.routes.find(found => found.execution === "local_comfy");
  const files = new Map((route?.requirements ?? [])
    .filter(need => need.kind === "model" && !need.optional && need.location && !need.id.startsWith("model:h3-effect-"))
    .map(need => [`${need.location}/${need.name}`, need]));
  let bytes = 0;
  for (const need of files.values()) {
    for (const folder of [...folders.all(need.location!), ...folders.all(FOLDER_FALLBACK[need.location!] ?? "")]) {
      const size = await stat(path.join(folder, need.name)).then(info => info.size, () => undefined);
      if (size !== undefined) { bytes += size; break; }
    }
  }
  return bytes;
}

/** Sends a run let through to its worker. Its models count as loaded from just before the send, so a second run of the
 *  same set does not wait for the first one to end (and then find them unloaded). A light pack (background removal)
 *  never replaces the big model the worker holds. No job on the worker afterwards: the worker is as it was. */
export async function submitWarm(pool: Pool, catalogue: CapabilityBundle[], run: {id: string; capability_id: string}, workerId: string,
  submit: () => Promise<unknown>, book: CommitBook = commitBook): Promise<void> {
  const bundle = catalogue.find(found => found.manifest.id === run.capability_id);
  const undo = book.starting(run.id, workerId, run.capability_id, !!bundle && isLightPack(bundle.manifest));
  try { await submit(); }
  finally {
    const sent = await pool.query("SELECT 1 FROM runs WHERE id=$1 AND remote_id IS NOT NULL", [run.id]).then(found => found.rows.length > 0, () => true);
    if (!sent) undo();
  }
}

export async function roomToStart(pool: Pool, catalogue: CapabilityBundle[], run: {id: string; workspace_id: string; capability_id: string},
  worker: Worker, call: Call, book: CommitBook = commitBook, commit: CommitRead = commitState): Promise<boolean> {
  if (!usesGraphicsCard(worker)) return true;   // no graphics card: it loads no models
  const kind = worker.kind === "cloud" ? "cloud" as const : "local" as const, here = onThisComputer(worker);
  const floor = await hasRoomToStart(call, undefined, kind, here ? commit : undefined);
  if (!here) return floor;
  const read = () => freeRam(call, kind).catch(() => null);
  let held: string | undefined;
  if (!floor) {
    const state = await commit().catch(() => null), ram = await read();
    held = ram && !commitLow(state) ? ramSentence(ram.total * keepFreeShare(ram.total, MIN_FREE_RAM_SHARE), ram.free)
      : state ? commitWaitNote(state) : "Waiting for free memory";
  }
  const estimate = async () => {
    const bundle = catalogue.find(found => found.manifest.id === run.capability_id);
    return bundle ? modelBytes(bundle, await comfyFolders(`${worker.origin}${worker.api_prefix ?? ""}`)) : 0;
  };
  return book.room(pool, run, worker.id, commit, id => familyOf(catalogue, id), {held, read, estimate});
}
