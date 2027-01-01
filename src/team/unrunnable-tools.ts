// Tools that cannot run here and cannot be completed: a node or file is missing on every ComfyUI and the app has no
// way to install it (`byHand`, set by server/by-hand.ts markByHand). navigation.ts leaves them out (rule 26).
// Developer Mode keeps the tools that only lack files: there the person adds them by hand (Models says where).
import type {CapabilityManifestV2} from "../capabilities/types";
import type {Worker} from "./api";
import {workerReadiness} from "./state";
import {hadIt} from "./tool-gap";

/** Empty while no ComfyUI answers: before setup every tool still leads to setup. */
export function unrunnableTools(catalogue: readonly CapabilityManifestV2[], workers: readonly Worker[], developerMode = false): Set<string> {
  const enabled = workers.filter(worker => worker.enabled);
  if (!enabled.some(worker => worker.inventory?.online && worker.inventory.objectInfoChecked !== false)) return new Set();
  return new Set(catalogue.filter(manifest => enabled.every(worker => {
    const readiness = workerReadiness(manifest, worker);
    /* A ComfyUI that is switched off and had everything when it last answered can still run it. */
    const folders = worker.inventory?.checkedModelFolders;
    return !(readiness.state === "offline" && hadIt(manifest, worker)) && readiness.missing.some(need => need.byHand && (need.kind === "node"
      /* A folder ComfyUI did not list may well hold the file. */
      || !developerMode && !(need.location && folders && !folders.includes(need.location))));
  })).map(manifest => manifest.id));
}
