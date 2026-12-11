/* GPU lane: every ComfyUI on this computer shares one graphics card. Two of them holding models at once
   (an H3 video on :8288 next to a FLUX image on :8188) overflow its memory and freeze the desktop.
   So only one run at a time goes to a ComfyUI on this computer, and before a different one takes the
   card, the others are asked to unload their models through /free. Cloud and remote workers are untouched.
   Only in local single-user mode: on a shared server another workspace's loopback worker must not hold
   or unload anyone else's jobs. */

/** The lane runs only when this server is one person's own computer (LOCAL_SINGLE_USER=1). */
export function gpuLaneEnabled(env: NodeJS.ProcessEnv = process.env): boolean { return env.LOCAL_SINGLE_USER === "1"; }

/** A job untouched this long is treated as stuck and no longer holds the card. */
export const GPU_BUSY_STALE_MINUTES = 60;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** A local worker whose ComfyUI runs on this computer and so shares its graphics card. */
export function onThisComputer(worker: { kind?: string; origin?: string }): boolean {
  if (worker.kind === "cloud" || !worker.origin) return false;
  try { return LOOPBACK.has(new URL(worker.origin).hostname); } catch { return false; }
}

/** Whether a worker uses this computer's graphics card. One whose last check reported hardware without any device
 *  (a stand-in such as the local Seedream web route) holds no models, so the GPU lane and the memory guard leave it out. */
export function usesGraphicsCard(worker: { inventory?: { hardware?: { ramTotal?: number | null; devices?: unknown[] } } | null }): boolean {
  const hardware = worker.inventory?.hardware;
  return !(hardware && hardware.ramTotal !== null && hardware.ramTotal !== undefined && Array.isArray(hardware.devices) && hardware.devices.length === 0);
}

/** Run states that mean a ComfyUI has the job and may be using the card. */
export const GPU_BUSY_STATES = ["submitting", "submission_unknown", "queued", "running", "cancel_requested"] as const;

export type LaneDecision = { go: false } | { go: true; free: string[] };

/** Detect work submitted directly to a local ComfyUI, outside CreativeField. */
export async function localQueueState(call:()=>Promise<Response>):Promise<'busy'|'idle'|'unavailable'> {
  try {
    const response=await call();
    // A reachable worker with an unreadable queue cannot be assumed idle.
    if(!response.ok)return 'busy';
    let queue:{queue_running?:unknown;queue_pending?:unknown};
    try { queue=await response.json() as typeof queue; } catch { return 'busy'; }
    if(!Array.isArray(queue.queue_running)||!Array.isArray(queue.queue_pending))return 'busy';
    return queue.queue_running.length||queue.queue_pending.length?'busy':'idle';
  } catch { return 'unavailable'; }
}

/** Whether a pending run on `workerId` may start now, and which other workers on this computer must unload first.
 *  Ids are ComfyUI addresses; `busyWorkerIds` have a run in a GPU_BUSY_STATES state, `lastOwner` used the card last.
 *  When switching model/engine family (`sameFamily=false`), wait for `workerId` itself to drain so `/free` unloads
 *  the previous engine cleanly instead of keeping both engines resident in RAM across back-to-back runs. */
export function laneDecision(workerId: string, localWorkerIds: string[], busyWorkerIds: string[], lastOwner: string | null, sameFamily = true): LaneDecision {
  if (busyWorkerIds.some((id) => id !== workerId)) return { go: false };
  if (!sameFamily && busyWorkerIds.includes(workerId)) return { go: false };
  const free = lastOwner === workerId ? [] : localWorkerIds.filter((id) => id !== workerId);
  return { go: true, free };
}

/** Model files that stay resident in RAM/VRAM: diffusion checkpoints (safetensors & GGUF), LoRA adapters, text encoders and CLIP projections. */
const RESIDENT_LOCATIONS = new Set(["diffusion_models", "unet_gguf", "loras", "text_encoders", "clip_projections", "foley"]);

/** The engine + loader set a pack needs resident: its diffusion model, adapter, text encoder and projection files, or its id
 *  when it names none. Packs that declare the same engine and load the same set (e.g. pi-h3-t2v and pi-h3-i2v) share weights,
 *  so switching between them needs no unload. Switching engine (hyperflow-h3 <-> pi-h3) or changing encoders unloads first. */
export function modelFamily(manifest: { id: string; engine?: string; routes: Array<{ requirements: Array<{ kind: string; name: string; location?: string }> }> }): string {
  const files = new Set(manifest.routes.flatMap((r) => r.requirements).filter((r) => r.kind === "model" && r.location && RESIDENT_LOCATIONS.has(r.location)).map((r) => r.name));
  const weights = files.size ? [...files].sort().join("+") : manifest.id;
  return manifest.engine ? `${manifest.engine}:${weights}` : weights;
}

/** Small helper models ComfyUI loads next to a resident big model: background removal (BiRefNet, about 0.4 GB) and
 *  inpaint (LaMa, about 0.2 GB). Switching to them used to unload the big model and reload it right after, several
 *  seconds per switch in a Decompose (user 2026-12-11 "faster"). */
const LIGHT_LOCATIONS = new Set(["background_removal", "inpaint"]);

/** A pack whose model files are all small helpers (LIGHT_LOCATIONS): it neither unloads the resident family nor
 *  replaces it, so the big model stays warm for the next job. */
export function isLightPack(manifest: Parameters<typeof modelFamily>[0]): boolean {
  const models = manifest.routes.flatMap((r) => r.requirements).filter((r) => r.kind === "model");
  return models.length > 0 && models.every((r) => !!r.location && LIGHT_LOCATIONS.has(r.location));
}

/** Whether a ComfyUI should unload before this job. It does when it last ran a different loader set, and also when
 *  nothing is known about what it holds (the app restarted, or someone used the worker directly): a resident model of
 *  another family fills the card and turns 8 s/it into 60-590 s/it. ComfyUI applies /free between prompts, so a job
 *  still running there finishes first. A repeat of the same set keeps its warm models. */
export function familyChanged(last: string | undefined, next: string): boolean {
  return last !== next;
}

/** The model set of a workflow by id (modelFamily), or the id itself when the catalogue does not know it. */
export function familyOf(catalogue: ReadonlyArray<{ manifest: Parameters<typeof modelFamily>[0] }>, capabilityId: string): string {
  const bundle = catalogue.find((b) => b.manifest.id === capabilityId);
  return bundle ? modelFamily(bundle.manifest) : capabilityId;
}
