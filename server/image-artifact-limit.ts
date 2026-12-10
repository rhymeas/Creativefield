/** How many pictures one run may hand back (moved out of execution.ts). One per required image output, or the asked
 *  batch size; a segment model asked for one mask per object returns as many as it found objects. */
import type {CapabilityBundle} from "../src/capabilities/types";

export const MAX_IMAGE_ARTIFACTS=4;
/** Separate object masks of one picture (FotoField's one layer per object, Quick Select's concept scan). */
export const MAX_OBJECT_MASKS=12;

export function imageArtifactLimit(run:any,manifest:CapabilityBundle["manifest"]):number{
  if(manifest.controls.some(control=>control.id==="individual_masks")&&run.invocation?.controls?.individual_masks===true)return MAX_OBJECT_MASKS;
  const hasBatchControl=manifest.controls.some(control=>control.id==="batch_size");
  const declared=manifest.outputs.filter(port=>port.required&&port.type==="image").length;
  const requested=hasBatchControl?run.invocation?.controls?.batch_size:Math.max(1,declared);
  return typeof requested==="number"&&Number.isInteger(requested)&&requested>0?Math.min(requested,MAX_IMAGE_ARTIFACTS):1;
}
