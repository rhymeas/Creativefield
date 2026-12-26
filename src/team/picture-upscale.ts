/** Upscale a picture: one model choice and one run for every place that offers it (user 2026-12-14: one feature, one
 *  module). The canvas's picture toolbar and the full picture view both take the `image.upscale` list's first ready
 *  model (MiniMax H3 Refine, then Z-Image 2K, then Real-ESRGAN: src/capabilities/tasks.ts) and build the run with the
 *  canvas's picture-run builder (canvas/blocks.ts pictureRunBodies). The full view hard-coded Real-ESRGAN before. */
import type {CapabilityManifestV2 as Manifest} from "../capabilities/types";
import type {Worker} from "./api";
import {qualifiesFor} from "../capabilities/tasks";
import type {MediaItem} from "./canvas/board";
import {blockModel,pictureRunBodies,pictureTask,upscaleSizes} from "./canvas/blocks";
import {composerReadyWorker} from "./state";

export const ALREADY_LARGEST="This picture is already at the largest size Upscale makes.";

type Pixels={width:number;height:number};
export type UpscaleOption={id:string;label:string;model:Manifest;megapixels?:number};

/** An explicit choice does not participate in automatic draft finishes. */
export function manualUpscalers(ready:readonly Manifest[],workers:Worker[]){
  return ready.filter(m=>m.manualUpscale&&qualifiesFor(m,"image.upscale")&&composerReadyWorker(m,workers));
}

/** One menu for the board, downloads, viewer and chat. Leave the familiar sizes first. */
export function upscaleOptions(primary:Manifest|undefined,manual:readonly Manifest[],picture?:Pixels):UpscaleOption[]{
  const options:UpscaleOption[]=[];
  if(primary&&!primary.manualUpscale){
    if(!upscaleSizes(primary).length)options.push({id:"default",label:primary.title,model:primary});
    else for(const size of upscaleSizes(primary,picture))options.push({...size,model:primary});
  }
  for(const model of manual){
    const restore=model.manualUpscale?.restoration;
    const title=restore?`${model.title} (non-commercial)`:model.title;
    if(restore&&picture&&Math.min(picture.width,picture.height)>=model.manualUpscale!.minSide&&picture.width*picture.height<=16.1*2**20)
      options.push({model,id:model.id+"-original",label:title+" · Same size"});
    for(const size of upscaleSizes(model,picture))options.push({...size,id:model.id+"-"+size.id,label:title+" · "+size.label,model});
  }
  return options;
}

export function imageUpscaleActions(ready:readonly Manifest[],workers:Worker[],size:()=>Promise<Pixels|undefined>,
  run:(model:Manifest,megapixels?:number)=>Promise<void>){
  const primary=upscaleModel(ready,workers),manual=manualUpscalers(ready,workers);
  if(!manual.length)return primary?{upscale:()=>run(primary)}:{};
  return {upscaleChoices:async()=>{
    const pixels=await size();
    if(!pixels)throw new Error("The original picture could not be read.");
    const options=upscaleOptions(primary,manual,pixels);
    if(!options.length)throw new Error(ALREADY_LARGEST);
    return options.map(({id,label,model,megapixels})=>({
      id,label,note:model.manualUpscale?.restoration?model.credit?.usage:model.manualUpscale?"Preserve the draft and refine fine texture":model.title,
      run:()=>run(model,megapixels),
    }));
  }};
}

/** The model Upscale runs on here, or undefined when none is ready (then Upscale is not offered: rule 26). */
export function upscaleModel(ready:readonly Manifest[],workers:Worker[]):Manifest|undefined{
  const model=blockModel(pictureTask("upscale"),ready,[]);
  return model&&composerReadyWorker(model,workers)?model:undefined;
}

/** The size a one-click Upscale makes: the smallest that really enlarges the picture (canvas/blocks.ts upscaleSizes).
 *  Undefined for a model with no size choice; throws when the picture is already at the largest size. */
export function upscaleChoice(model:Manifest,picture?:{width:number;height:number}):Record<string,number|boolean>{
  if(model.manualUpscale?.restoration)return {keep_size:true};
  if(!upscaleSizes(model).length)return {};
  const first=upscaleSizes(model,picture)[0];
  if(!first)throw new Error(ALREADY_LARGEST);
  return {megapixels:first.megapixels};
}

/** The run bodies an Upscale of `assetId` sends; `threadId` is the board or chat it belongs to, when there is one. */
export function upscaleRunBodies(model:Manifest,workers:Worker[],o:{assetId:string;projectId:string;threadId?:string;picture?:Pixels;idempotencyKey?:string;megapixels?:number}){
  const picture={id:o.assetId,kind:"image",assetId:o.assetId} as MediaItem;
  const scope={projectId:o.projectId,workerId:composerReadyWorker(model,workers),idempotencyKey:o.idempotencyKey??crypto.randomUUID(),threadId:o.threadId??"",seed:Math.floor(Math.random()*2147483647)};
  if(!scope.workerId)throw new Error("The selected upscaler is no longer ready.");
  if(o.megapixels!==undefined&&!upscaleSizes(model,o.picture).some(size=>size.megapixels===o.megapixels))throw new Error(ALREADY_LARGEST);
  return pictureRunBodies("upscale",[picture],model,scope,o.megapixels===undefined?upscaleChoice(model,o.picture):{megapixels:o.megapixels})
    .map(({threadId,...body})=>threadId?{...body,threadId}:body);
}

/** A picture's pixel size, read from its address: give the original's (assetUrl), never a display copy (`?w=640`
 *  would read as 640 px and offer a size that does not enlarge it). Undefined when it cannot load. */
export function pictureSize(src:string):Promise<{width:number;height:number}|undefined>{
  return new Promise(resolve=>{const picture=new Image();picture.onload=()=>resolve(picture.naturalWidth?{width:picture.naturalWidth,height:picture.naturalHeight}:undefined);picture.onerror=()=>resolve(undefined);picture.src=src;});
}
