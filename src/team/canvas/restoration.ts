import type {CapabilityManifestV2 as Model} from "../../capabilities/types";
import type {BlockItem,Board,MediaItem} from "./board";
import {isBlock,isMedia} from "./board";
import {blockControls} from "./blocks";
import {fourKMegapixels} from "./four-k";

export function canRestore(model:Model|undefined){
  return !!model&&model.outputs.some(o=>o.type==="image")&&!model.outputs.some(o=>o.type==="video")&&
    blockControls(model).some(c=>c.id==="megapixels");
}

export function selectedRestorer(block:BlockItem,model:Model|undefined,options:readonly Model[]){
  if(!block.params.restoreWith||!canRestore(model))return;
  const provider=options.find(m=>m.manualUpscale?.restoration&&m.id===block.params.restoreWith);
  if(!provider)throw Error("Restore is unavailable. Choose Off or reconnect the worker and try again.");
  return provider;
}

/** Record the requested finish on the producer, so subsequent settings changes can't retarget a queued draft. */
export function pendingFinish(card:BlockItem,runs:string[],enlarge:boolean,provider?:Model):Partial<BlockItem>{
  if(!provider)return enlarge?{fourK:[...card.fourK??[],...runs]}:{};
  const restores={...card.restores};
  for(const id of runs)restores[id]={id:provider.id,version:provider.version,enlarge};
  return {restores};
}

export function dueRestorations(board:Board,options:readonly Model[]){
  const due=[];
  for(const block of board.items){
    if(!isBlock(block)||!block.restores)continue;
    for(const [runId,request] of Object.entries(block.restores)){
      const provider=options.find(m=>m.manualUpscale?.restoration&&m.id===request.id&&m.version===request.version);
      if(!provider)continue;
      const pictures=board.items.filter((p):p is MediaItem=>isMedia(p)&&p.kind==="image"&&p.runId===runId&&!p.assetId.startsWith("pending-")&&!p.finish);
      if(pictures.length)due.push({blockId:block.id,runId,pictures,provider,enlarge:request.enlarge});
    }
  }
  return due;
}

export function restoreControls(provider:Model,picture:MediaItem,enlarge:boolean):Record<string,number|boolean>{
  if(!enlarge)return {keep_size:true};
  const megapixels=fourKMegapixels(provider,picture.w,picture.h);
  if(!megapixels)throw Error("Choose a restoration model that supports 4K.");
  return {megapixels,keep_size:false};
}
