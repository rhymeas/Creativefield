/* Views from a clip (user 2026-12-07): "pause at any frame and render that view in high res, as with the 3D preview",
   and New view's four views from a clip. A frame of the clip is redrawn on its own as a sharp, large photograph on the
   image editor that repaints the 3D card's views (model.views), at its largest size. Unlike the 3D card's grey renders,
   a frame already carries the subject's colours: sending the clip's picture beside it made the editor draw the subject
   twice (run 53f1b480, two lamp heads), so the frame goes alone. With no editor ready, Upscale refines the frame. */
import type {CapabilityManifestV2} from "../../capabilities/types";
import {assetUrl,postRun} from "../api";
import {composerReadyWorker} from "../state";
import {blockModel,blockRunBodies,pictureRunBodies,type RunScope} from "./blocks";
import {uploadAsset} from "./boards-api";
import {sendAll} from "./send";
import {frameAt} from "./useCanvasActions";
import type {BlockItem,MediaItem} from "./board";
import type {PipelineContext} from "./PipelineActions";

export const FRAME_NOTE="Redraw this frame of a video as a sharp, detailed, high-resolution photograph of the same moment. Keep everything exactly as it is: the same subject, viewpoint, framing, pose, scale, composition, colours, materials, background and light. Show the subject once, as it is in the frame. Remove motion blur, video noise and compression marks.";

/** Four moments across a clip, never its first frame (that is its picture already). */
export const viewTimes=(duration:number,count=4)=>Array.from({length:count},(_,index)=>Math.max(0,Math.min(duration-0.05,duration*(index+1)/count)));

/** The largest size the editor offers, up to 4 MP (a frame redrawn sharp, not a 1 MP edit). */
const largest=(model:CapabilityManifestV2)=>{
  const size=model.controls.find(control=>control.id==="megapixels"&&control.options?.length);
  const choices=(size?.options??[]).map(Number).filter(value=>value>0&&value<=4);
  return choices.length?{megapixels:Math.max(...choices)}:{};
};

/** Sends one redraw per moment; returns the runs with their labels (results land beside their owner). */
/** `model`: the New view card's picked editor (its picker), else the first ready one. */
export async function clipViews({clip,times,context,model}:{clip:MediaItem;times:number[];context:PipelineContext;model?:string}):Promise<Array<{id:string;label:string}>>{
  const painter=blockModel("model.views",context.ready,[],model),painterWorker=painter?composerReadyWorker(painter,context.workers):"";
  const upscaler=blockModel("image.upscale",context.ready,[]),upscaleWorker=upscaler?composerReadyWorker(upscaler,context.workers):"";
  if(!(painter&&painterWorker)&&!(upscaler&&upscaleWorker))throw new Error("No image editor or upscaler is ready here. Open Models to set one up.");
  const scope=(workerId:string,index:number):RunScope=>({projectId:context.projectId,workerId,idempotencyKey:crypto.randomUUID(),threadId:context.threadId??"",seed:Math.floor(Math.random()*2147483647)+index});
  const src=assetUrl(context.workspaceId,clip.assetId);
  return sendAll(times.map((seconds,index)=>{
    const sendScope=scope(painter&&painterWorker?painterWorker:upscaleWorker,index);
    return async()=>{
      const frame=await uploadAsset(context.call,context.workspaceId,context.projectId,await frameAt(src,seconds,`frame-${seconds.toFixed(2)}.png`));
      const still:MediaItem={id:`frame-${frame.id}`,kind:"image",assetId:frame.id,x:0,y:0,w:1,h:1},label=`View at ${seconds.toFixed(1)} s`;
      const [body]=painter&&painterWorker
        ?blockRunBodies({id:"frame",kind:"block",block:"modify",prompt:FRAME_NOTE,params:largest(painter),runs:[],x:0,y:0,w:1,h:1} as BlockItem,
          [still],painter,context.catalogue,sendScope)
        :pictureRunBodies("upscale",[still],upscaler!,sendScope);
      return {id:(await postRun(context.call,context.workspaceId,body)).id,label};
    };
  }));
}
