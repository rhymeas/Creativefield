/// <reference path="../workflow-index.d.ts" />
/* One source for a workflow's id and version: the manifest the server loads into the catalogue.
   A version bump in native-workflows/<pack>/manifest.json reaches every screen that queues that
   workflow, instead of leaving a typed-in version behind to fail as "Capability revision unavailable".
   Legacy pipelines keep their version in src/capabilities/legacy.ts, so only native packs are read here. */
import workflowIndex from "virtual:workflow-index";

/** A workflow as a run asks for it: the id its manifest declares, and that manifest's version. */
export type CapabilityRef = { id: string; version: string };

// Only the facts read here, not whole manifests: those are ~900 KB of JSON (scripts/workflow-index-plugin.ts).
// Keyed by manifest id, not by folder: camera, lip-sync, video-edit and elements sit in folders of other names.
const versions = new Map<string, string>();
for (const manifest of workflowIndex) versions.set(manifest.id, manifest.version);
const trackedMasks = new Set(workflowIndex.filter(manifest=>manifest.contract==="source_linked_mask_v1").map(manifest=>manifest.id));

export const isTrackedMaskWorkflow=(id:string):boolean=>trackedMasks.has(id);

/** The id and version to send for a workflow. An id no manifest has throws here, at the screen, rather than
 *  as a rejected run. The id stays as written, so a caller keeps the narrow type of the name it passed. */
export function capability<Id extends string>(id: Id): { id: Id; version: string } {
  const version = versions.get(id);
  if (version === undefined) throw new Error(`No workflow manifest has the id ${id}.`);
  return { id, version };
}

/** Only offer a control when the current pack can admit it. */
export function capabilityHasControl(id:string,control:string):boolean {
  return workflowIndex.some(manifest=>manifest.id===id&&manifest.controls.includes(control));
}

/** Whether a run is a HyperFlow draft whose latents can be redrawn into a 2K take. */
export function isKeptDraftRun(id:string,quality:unknown):boolean {
  const row=workflowIndex.find(manifest=>manifest.id===id);
  if(!row?.keepsDraft)return false;
  return row.quality?quality==="normal":true;
}

/** The local workflow id and version that redraws a kept draft into 2K (`hd-upscale`): the pack itself, or the
 *  pack its manifest names in `draftTwoK`. */
export function draft2kTarget(id:string):CapabilityRef|undefined {
  const row=workflowIndex.find(manifest=>manifest.id===id);
  if(!row?.keepsDraft)return undefined;
  if(row.quality?.includes("hd-upscale"))return {id:row.id,version:row.version};
  const named=row.draftTwoK&&workflowIndex.find(manifest=>manifest.id===row.draftTwoK&&manifest.keepsDraft&&manifest.quality?.includes("hd-upscale"));
  return named?{id:named.id,version:named.version}:undefined;
}
