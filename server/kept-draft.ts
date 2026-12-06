/** Which kept-draft step a HyperFlow run gets (; the graph step is src/capabilities/kept-draft.ts).
 *
 *  | run                         | condition                                                             | keptDraft      |
 *  |-----------------------------|-----------------------------------------------------------------------|----------------|
 *  | any run of a keepsDraft pack | the worker has H3SaveHold (only a draft graph actually saves)          | {save: new id} |
 *  | 2K asked from a draft        | that draft succeeded on this worker, saved latents, same prompt, seed, | {load: its id} |
 *  |                             | size, length and pictures, and the file is still on the worker          |                |
 *  | anything else               | (no editor pack, other worker, changed setting, file gone)              | sampled again  |
 *
 *  Sampling again keeps the draft's own seed (the caller sends it), so even then the 2K is the same take. */
import type {PoolClient} from "pg";
import type {CapabilityManifestV2,Invocation,WorkerInventory} from "../src/capabilities/types";
import {holdSaveFile,type KeptDraft} from "../src/capabilities/kept-draft";
import {newId} from "./crypto";

/** The settings that shape the sampled latent: a draft's latents fit a 2K only when all of these match. */
const SHAPING = ["prompt", "seed", "width", "height", "length"] as const;

export type KeptDraftRequest = {fromDraftRun?: string; workerId: string};
type Source = {state: string; worker_id: string | null; invocation: Invocation | null};

/** Does the draft's file still exist in the worker's output folder (one byte, through ComfyUI's /view). */
export async function holdOnWorker(base: string, id: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  const file = holdSaveFile(id), slash = file.lastIndexOf("/");
  const query = new URLSearchParams({filename: file.slice(slash + 1), subfolder: file.slice(0, slash), type: "output"});
  try {
    const response = await fetcher(`${base}/view?${query}`, {headers: {range: "bytes=0-0"}, redirect: "error", signal: AbortSignal.timeout(5000)});
    await response.body?.cancel();
    return response.ok;
  } catch { return false; }
}

/** The draft's latents fit this request: same take, same worker, same prompt, seed, size, length and pictures. */
export function sameTake(source: Source, request: KeptDraftRequest, invocation: Pick<Invocation, "controls" | "inputs">): string | undefined {
  const saved = source.invocation?.keptDraft?.save;
  if (source.state !== "succeeded" || !saved || source.worker_id !== request.workerId) return undefined;
  const before = source.invocation!;
  if (SHAPING.some(key => JSON.stringify(before.controls[key]) !== JSON.stringify(invocation.controls[key]))) return undefined;
  const pictures = (inputs: Record<string, string>) => JSON.stringify(Object.entries(inputs).sort(([a], [b]) => a.localeCompare(b)));
  return pictures(before.inputs) === pictures(invocation.inputs) ? saved : undefined;
}

export async function keptDraftFor(args: {
  client: Pick<PoolClient, "query">; workspaceId: string; manifest: CapabilityManifestV2; request: KeptDraftRequest;
  invocation: Pick<Invocation, "controls" | "inputs">; inventory: WorkerInventory; workerBase: string; fetcher?: typeof fetch;
}): Promise<KeptDraft | undefined> {
  const {client, workspaceId, manifest, request, invocation, inventory, workerBase, fetcher} = args;
  if (!manifest.keepsDraft) return undefined;
  const nodes = new Set(inventory.nodes);
  let load: string | undefined;
  if (request.fromDraftRun && nodes.has("H3HoldLatent")) {
    const source = (await client.query("SELECT state,worker_id,invocation FROM runs WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL", [workspaceId, request.fromDraftRun])).rows[0] as Source | undefined;
    const saved = source && sameTake(source, request, invocation);
    if (saved && await holdOnWorker(workerBase, saved, fetcher)) load = saved;
  }
  const save = nodes.has("H3SaveHold") ? newId() : undefined;
  return load || save ? {...(load ? {load} : {}), ...(save ? {save} : {})} : undefined;
}
