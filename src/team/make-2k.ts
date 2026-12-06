import { draft2kTarget, isKeptDraftRun } from "../capabilities/lookup";
import type { Run } from "./api";

/** Whether a finished draft can be redrawn at 2K from its kept latents on the worker. */
export function canMake2k(run: Pick<Run, "state" | "capability_id" | "worker_id" | "quality" | "invocation">): boolean {
  if (run.state !== "succeeded" || !run.worker_id) return false;
  const quality = run.quality ?? run.invocation?.controls?.quality;
  return isKeptDraftRun(run.capability_id, quality) && !!draft2kTarget(run.capability_id);
}

/** A 2K redraw request from an approved kept draft (`fromDraftRun`), preserving inputs, references, seed and size. */
export function make2kRunBody(run: Run, idempotencyKey: string, threadId?: string) {
  const invocation = run.invocation;
  if (!invocation || !run.worker_id || !invocation.routeId || !invocation.audioPolicy) {
    throw new Error("The original run settings are unavailable.");
  }
  const target = draft2kTarget(run.capability_id);
  if (!target) throw new Error("This workflow does not support Make 2K from a draft.");
  const inputs = { ...invocation.inputs };
  const elementInputs: Record<string, { elementId: string; assetId: string }> = {};
  for (const [port, snapshot] of Object.entries(invocation.elementInputSnapshots ?? {})) {
    const assetId = inputs[port];
    if (!snapshot || snapshot.inputPort !== port || !snapshot.elementId || !assetId) {
      throw new Error("The original reference is unavailable.");
    }
    elementInputs[port] = { elementId: snapshot.elementId, assetId };
    delete inputs[port];
  }
  return {
    projectId: run.project_id,
    workerId: run.worker_id,
    idempotencyKey,
    capabilityId: target.id,
    version: target.version,
    routeId: invocation.routeId,
    inputs,
    elementInputs,
    controls: { ...invocation.controls, quality: "hd-upscale" },
    audioPolicy: invocation.audioPolicy,
    fromDraftRun: run.id,
    ...(invocation.presetId ? { presetId: invocation.presetId } : {}),
    ...(invocation.consent ? { consent: invocation.consent } : {}),
    ...(threadId ? { threadId } : {}),
  };
}
