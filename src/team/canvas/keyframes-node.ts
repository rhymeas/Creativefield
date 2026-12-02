/** The Keyframes node (rule 81): Studio's Keyframes panel as a canvas block. The wired pictures are the keyframes in
 *  wire order; the block keeps where each sits on the timeline (params.frames, "0,48,96" in model frames), one
 *  transition per pair (segment_1…3) and the options (orientation, steps, sound). Positions are always fitted to the
 *  model's real segment lengths (keyframe-plan.ts), as in Studio. Pure: no React, storage or network. */
import type {CapabilityManifestV2} from "../../capabilities/types";
import {fitKeyframesToModel,type Keyframe} from "../keyframe-plan";
import type {KeyframeOptions} from "../keyframe-run";
import type {BlockItem,MediaItem} from "./board";

/** A new keyframe lands this many seconds after the one before (then snapped to what the model can end on). */
export const KEYFRAME_STEP_SECONDS=5;

/** One keyframe per wired picture, at the block's saved positions or KEYFRAME_STEP_SECONDS apart, fitted to the model. */
export function nodeFrames(block:Pick<BlockItem,"params">,inputs:readonly MediaItem[],model:CapabilityManifestV2|undefined):{frames:Keyframe[];problem?:string}{
  const pictures=inputs.filter(item=>item.kind==="image"),fps=model?.timing?.fps??16;
  const saved=String(block.params.frames??"").split(",").filter(Boolean).map(Number);
  let at=0;
  const frames=pictures.map((item,index)=>{const wanted=saved[index];at=index===0?0:Number.isFinite(wanted)&&wanted>at?wanted:at+KEYFRAME_STEP_SECONDS*fps;return {assetId:item.assetId,frame:at};});
  if(!model||frames.length<2)return {frames};
  try{return {frames:fitKeyframesToModel(frames,fps,model)};}catch(e){return {frames,problem:(e as Error).message};}
}
export const framesParam=(frames:readonly Keyframe[])=>frames.map(frame=>frame.frame).join(",");
/** One transition per pair of neighbours; an empty one is written by the local prompt model when it runs. */
export const nodePrompts=(block:Pick<BlockItem,"params">,count:number)=>Array.from({length:Math.max(0,count-1)},(_,index)=>String(block.params[`segment_${index+1}`]??""));
export function nodeOptions(block:Pick<BlockItem,"params">):KeyframeOptions{
  const steps=Number(block.params.steps);
  return {orientation:block.params.orientation==="portrait"?"portrait":"landscape",turbo:true,...(Number.isFinite(steps)&&steps>0?{steps}:{}),sound:block.params.sound!==false};
}
