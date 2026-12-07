/* A placeholder the moment a run is asked for (user 2026-12-07): "show immediately a placeholder loading even if it hasn't
   started yet next to the element we are editing … otherwise user clicks and nothing is happening".
   Until now a card's placeholder came from its saved run ids, so it appeared only after every step of the request had
   finished (preparing pictures, a cut-out, the server accepting the run): seconds of nothing after a press. Now the press
   adds "starting" placeholders at once; they go through the same placement as real ones (placeResults), so they sit
   exactly where the results will land. When the run ids are saved, the starting entry is removed in the same update and
   the real placeholder takes its place without a jump. A request that fails removes it and the card shows the problem. */
import {useCallback,useState} from "react";
import type {CapabilityManifestV2 as Manifest} from "../../capabilities/types";
import {blockRunBodies} from "./blocks";
import type {BlockItem,MediaItem,MediaKind,RunOutput} from "./board";

export type Starting={key:string;ownerId:string;count:number;kind:MediaKind;aspect:number};
/** Shows `count` placeholders beside the owner now; returns the call that removes them (runs saved, or the send failed). */
export type BeginStarting=(ownerId:string,count:number,kind:MediaKind,aspect:number)=>()=>void;

export function useStarting(){
  const [starting,setStarting]=useState<Starting[]>([]);
  const begin=useCallback<BeginStarting>((ownerId,count,kind,aspect)=>{
    const key=crypto.randomUUID();
    setStarting(list=>[...list,{key,ownerId,count:Math.max(1,Math.min(12,Math.round(count)||1)),kind,aspect:aspect>0&&Number.isFinite(aspect)?aspect:1}]);
    return ()=>setStarting(list=>list.filter(entry=>entry.key!==key));
  },[]);
  return {starting,begin};
}

/** The starting placeholders as run outputs, for the board's placement next to their owner. */
export const startingOutputs=(starting:readonly Starting[]):RunOutput[]=>starting.flatMap(entry=>Array.from({length:entry.count},(_,index)=>({
  runId:`starting:${entry.key}:${index}`,blockId:entry.ownerId,assetId:`pending-starting-${entry.key}-${index}`,kind:entry.kind,aspect:entry.aspect})));
export const isStarting=(runId:string|undefined)=>!!runId?.startsWith("starting:");

/** What a block's result is: a clip, a 3D model or a picture. */
export const resultKind=(block:Pick<BlockItem,"block">):MediaKind=>block.block==="make3d"?"model":block.block==="animate"||block.block==="extend"||block.block==="iterate"?"video":"image";

/** How many results a press will make (four views, a variation per take, a swatch per material); one when unsure. */
export function expectedRuns(block:BlockItem,inputs:readonly MediaItem[],model:Manifest|undefined,catalogue:Manifest[]):number{
  if(!model)return 1;
  try{return blockRunBodies(block,inputs,model,catalogue,{projectId:"",workerId:"",idempotencyKey:"",threadId:"",seed:0}).length||1;}
  catch{return 1;}
}
