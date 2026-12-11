/* FotoField's masked Remove as one call: the precision-edit route fills the white part of a mask with background
   and returns a candidate that is aligned to the input. Used by Remove on a selection (ImageEditor.tsx) and by
   Decompose into layers for its clean plate (layer-split.ts), so both remove in the same way. */
import {workspacePath,type Asset,type Call,type Run} from "../../team/api";
import type {PreservationRecord} from "../../capabilities/edit-preservation";
import type {InpaintRoute} from "./ImageEditor";

export const REMOVE_FILL=" Fill the blank masked region with the surrounding background. Do not add any object there; match the nearby textures, lighting and perspective.";

export type RemoveRunDeps<R=InpaintRoute>={
  precision:R;workspaceId:string;call:Call;
  runAndWait:(route:R,inputs:Record<string,string>,extra:Record<string,unknown>)=>Promise<Run|null>;
};

/** Runs the removal and returns the asset id of the aligned candidate picture; null when the wait was abandoned
 *  (the screen closed). Throws with a plain reason when the run fails or returns no aligned candidate. */
export async function runMaskedRemove<R=InpaintRoute>(o:RemoveRunDeps<R>,sourceId:string,maskId:string,prompt:string):Promise<string|null>{
  const done=await o.runAndWait(o.precision,{source_image:sourceId,edit_mask:maskId},{prompt:prompt+REMOVE_FILL,mask_mode:"replace",context_pixels:32,feather_pct:.5});
  if(!done)return null;
  if(done.state!=="succeeded"||!done.output_ids[0])throw new Error(done.error||"Removing the selection did not finish.");
  const final=await o.call<Asset>(workspacePath(o.workspaceId,`assets/${done.output_ids[0]}`));
  const receipt=final.metadata?.preservation as PreservationRecord|undefined;
  if(!receipt||receipt.kind!=="klein_still_v1"||receipt.sourceAssetId!==sourceId||!done.output_ids.includes(receipt.candidateAssetId))throw new Error("The masked workflow did not return its aligned candidate image.");
  return receipt.candidateAssetId;
}
