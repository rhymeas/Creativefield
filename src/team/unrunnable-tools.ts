// Tools that cannot run here and cannot be completed: a node or file is missing on every ComfyUI and the app has no
// way to install it (`byHand`, set by server/by-hand.ts markByHand). navigation.ts leaves them out (rule 26).
// Developer Mode keeps the tools that only lack files: there the person adds them by hand (Models says where).
import type {CapabilityManifestV2} from "../capabilities/types";
import {readerContracts} from "../capabilities/model-resources";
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
    if (readiness.state === "offline" && hadIt(manifest, worker)) return false;
    return readiness.missing.some(need => {
      if (!need.byHand) return false;
      if (need.kind === "node") return true;
      if (developerMode) return false;
      if (!need.location || !folders || folders.includes(need.location)) return true;
      // A folder that failed to answer may contain the file. But on a clean
      // ComfyUI the reader itself is absent. Adding its node registers the
      // folder without supplying its private weights. Offer the standard tool.
      return worker.inventory?.objectInfoChecked === true && readerContracts.some(reader =>
        reader.weights.some(file => file.location === need.location && file.name === need.name)
        && readiness.missing.some(item => item.kind === "node" && item.name === reader.node));
    });
  })).map(manifest => manifest.id));
}
