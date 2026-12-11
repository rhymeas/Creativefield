/* FotoField's masked Remove as one call: the precision-edit route fills the white part of a mask with background
   and returns a candidate that is aligned to the input. Used by Remove on a selection (ImageEditor.tsx) and by
   Decompose into layers for its clean plate (layer-split.ts), so both remove in the same way. */
import {workspacePath,type Asset,type Call,type Run} from "../../team/api";
import type {PreservationRecord} from "../../capabilities/edit-preservation";
import type {InpaintRoute} from "./ImageEditor";
import {drawCall,type BlockRoute} from "../layer-blocks";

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

/** What can remove inside a mask on this computer: the precision edit, or Decompose's fill (LaMa) and redraw blocks. */
export type RemoveRoutes<R>={precision?:R;fill?:R;draw?:R};
export const canRemove=(routes:RemoveRoutes<unknown>):boolean=>!!(routes.precision||routes.fill||routes.draw);

/** The crop sent for a remove: the original pixels, the mask, and (only the precision edit wants it) the crop with
 *  the hole prefilled, made on demand. */
export type RemoveCrop={original:string;mask:string;prefilled:()=>Promise<string>};

/** Removes inside a mask with whatever is ready, and returns the result picture (same framing as the crop, any size;
 *  the caller keeps only the selection). Without the precision edit the redraw block gets the original picture and

 *  and kept the rest sharp, while the fast remover's fill, redrawn with the plate prompt, stayed a blurred patch (with
 *  or without keep-unchanged) and a painted hole came back unfilled. Send the whole picture, not a crop: on a crop a
 *  woman filled, the model took off only her head and left the jacket standing; on the whole picture it removed her.
 *  The fast remover alone (LaMa) is the way out when no redraw model is ready or the redraw fails. */
export async function removeInMask<R extends BlockRoute>(o:Omit<RemoveRunDeps<R>,"precision">&{routes:RemoveRoutes<R>},crop:RemoveCrop,prompt:string):Promise<string|null>{
  const {precision,fill,draw}=o.routes;
  if(precision)return runMaskedRemove({...o,precision},await crop.prefilled(),crop.mask,prompt);
  let reason="";
  if(draw){
    const call=drawCall(draw,crop.original,prompt);
    const done=await o.runAndWait(draw,call.inputs,call.controls);
    if(!done)return null;
    if(done.state==="succeeded"&&done.output_ids[0])return done.output_ids[0];
    reason=done.error||"";
  }
  if(fill){
    const done=await o.runAndWait(fill,{source_image:crop.original,edit_mask:crop.mask},{});
    if(!done)return null;
    if(done.state==="succeeded"&&done.output_ids[0])return done.output_ids[0];
    reason=done.error||reason;
  }
  throw new Error(reason||"Removing the selection did not finish.");
}
