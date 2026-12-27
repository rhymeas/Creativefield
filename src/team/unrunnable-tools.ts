// Tools that cannot run here and cannot be completed: a node is missing on every ComfyUI and the app has no way to
// install it (`byHand`, set by server/model-install.ts markByHand). navigation.ts leaves them out (rule 26).
import type {CapabilityManifestV2} from "../capabilities/types";
import type {Worker} from "./api";
import {workerReadiness} from "./state";
import {hadIt} from "./tool-gap";

/** Empty while no ComfyUI answers: before setup every tool still leads to setup. */
export function unrunnableTools(catalogue: readonly CapabilityManifestV2[], workers: readonly Worker[]): Set<string> {
  const enabled = workers.filter(worker => worker.enabled);
  if (!enabled.some(worker => worker.inventory?.online && worker.inventory.objectInfoChecked !== false)) return new Set();
  return new Set(catalogue.filter(manifest => enabled.every(worker => {
    const readiness = workerReadiness(manifest, worker);
    /* A ComfyUI that is switched off and had everything when it last answered can still run it. */
    return !(readiness.state === "offline" && hadIt(manifest, worker)) && readiness.missing.some(need => need.kind === "node" && need.byHand);
  })).map(manifest => manifest.id));
}
