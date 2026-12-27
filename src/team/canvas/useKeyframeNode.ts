/** The Keyframes node's runs (rule 81): Animate prepares the storyboard exactly as Studio's Keyframes tool does
 *  (keyframe-run.ts) and starts its render; the block keeps its storyboard and render ids (params.storyboard,
 *  params.renders). Each render is read until its film is done, then placed right of the block like any result,
 *  under the run id "storyboard:<render>" (placeResults never places it twice). A failed render is said once. */
import {useEffect,useRef,useState} from "react";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {workspacePath,type Call,type Worker} from "../api";
import {prepareKeyframeRender} from "../keyframe-run";
import {workerReadiness} from "../state";
import {framesParam,nodeFrames,nodeOptions,nodePrompts} from "./keyframes-node";
import {isBlock,placeResults,updateItem,type BlockItem,type Board,type MediaItem} from "./board";

/* Board params are shared data: a storyboard or render id is used only when it is a UUID, so a changed board cannot
   point anyone's browser at another API path (security review 2026-12-02). */
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isId=(value:unknown):value is string=>typeof value==="string"&&UUID.test(value);
const renderIds=(block:BlockItem)=>String(block.params.renders??"").split(",").filter(isId);
export const storyboardRunId=(renderId:string)=>`storyboard:${renderId}`;
/** Takes renders off a keyframes block for good: stopped, or failed and removed by the person. */
export function dropRenders(board:Board,blockId:string,gone:ReadonlySet<string>):Board{
  const block=board.items.find(item=>item.id===blockId);
  if(!isBlock(block)||!renderIds(block).some(id=>gone.has(id)))return board;
  return updateItem<BlockItem>(board,blockId,{params:{...block.params,renders:renderIds(block).filter(id=>!gone.has(id)).join(",")}});
}
type RenderState={state:string;output_asset_id?:string|null;error?:string|null};

export function useKeyframeNode({board,change,place,call,workspaceId,projectId,workers,onError}:{
  board:Board|undefined;change:(update:(b:Board)=>Board)=>void;/** Places results without an undo step. */place:(update:(b:Board)=>Board)=>void;
  call:Call;workspaceId:string;projectId:string;workers:Worker[];/** A failed render is said on its block. */onError:(message:string,blockId:string)=>void;
}){
  const [ended,setEnded]=useState<Set<string>>(new Set());
  const said=useRef(new Set<string>()),failed=useRef(new Map<string,Set<string>>());
  const forget=(blockId:string)=>{const gone=failed.current.get(blockId);if(!gone)return;failed.current.delete(blockId);change(b=>dropRenders(b,blockId,gone));};
  /* Renders still to place: on a keyframes block, not on the board yet, not failed. */
  const waiting=(board?.items??[]).flatMap(item=>isBlock(item)&&item.block==="keyframes"?renderIds(item).filter(id=>!ended.has(id)&&!board!.items.some(other=>"runId" in other&&other.runId===storyboardRunId(id))).map(renderId=>({blockId:item.id,renderId})):[]);
  const key=waiting.map(w=>w.renderId).join(",");
  useEffect(()=>{
    if(!key)return;
    let stopped=false,timer:ReturnType<typeof setTimeout>|undefined;
    const poll=async()=>{
      for(const {blockId,renderId} of waiting){
        const render=await call<RenderState>(workspacePath(workspaceId,`storyboard-renders/${encodeURIComponent(renderId)}`)).catch(()=>null);
        if(stopped||!render)continue;
        if(render.output_asset_id){const assetId=render.output_asset_id;place(b=>placeResults(b,[{runId:storyboardRunId(renderId),blockId,assetId,kind:"video",aspect:16/9,name:"Keyframes"}]));}
        /* Stopped on purpose (Jobs): no problem, and it is not asked about again. */
        else if(render.state==="canceled")place(b=>dropRenders(b,blockId,new Set([renderId])));
        else if(render.state==="failed"){setEnded(old=>new Set(old).add(renderId));failed.current.set(blockId,new Set(failed.current.get(blockId)).add(renderId));
          if(!said.current.has(renderId)){said.current.add(renderId);onError(render.error||"The keyframe animation did not finish.",blockId);}}
      }
      if(!stopped)timer=setTimeout(()=>void poll(),5000);
    };
    void poll();
    return()=>{stopped=true;if(timer)clearTimeout(timer);};
  },[key,call,workspaceId]); // eslint-disable-line react-hooks/exhaustive-deps -- waiting is read fresh through key

  /** Animate: the same storyboard preparation as Studio, then its render; the block keeps both ids. */
  async function send(block:BlockItem,inputs:readonly MediaItem[],model:CapabilityManifestV2){
    forget(block.id);
    const worker=workers.find(w=>workerReadiness(model,w).state==="ready");
    if(!worker)throw new Error(`${model.title} has no ready worker. Start it in Models.`);
    const {frames,problem}=nodeFrames(block,inputs,model);if(problem)throw new Error(problem);
    const existing=isId(block.params.storyboard)&&Number.isSafeInteger(Number(block.params.storyboardRevision))?{id:block.params.storyboard,revision:Number(block.params.storyboardRevision)}:null;
    const made=await prepareKeyframeRender({call,workspaceId,projectId,model,workerId:worker.id,frames,prompts:nodePrompts(block,frames.length),fps:model.timing!.fps,options:nodeOptions(block),board:existing,name:"Canvas keyframes"});
    const render=await call<{id:string}>(workspacePath(workspaceId,`storyboards/${encodeURIComponent(made.board.id)}/renders`),"POST",made.request);
    change(b=>{const current=b.items.find(item=>item.id===block.id);if(!isBlock(current))return b;
      return updateItem<BlockItem>(b,block.id,{params:{...current.params,frames:framesParam(frames),storyboard:made.board.id,storyboardRevision:made.board.revision,renders:[...renderIds(current),render.id].join(",")}});});
  }
  return {send,waiting,/** The block's failed renders, taken off (Remove, or before sending again). */forget};
}
