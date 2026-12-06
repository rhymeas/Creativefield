/** The runs a board's blocks sent, read like the Simple chat reads its chat's runs, and their results
 *  placed on the board beside the block that sent them. Reads every 3 s while a run is still being made. */
import {useCallback,useEffect,useRef,useState} from "react";
import type {Call,Run} from "../api";
import {isBlock,isMedia,placeResults,type Board,type RunOutput} from "./board";
import {boardRuns} from "./boards-api";
import {outputKind} from "./blocks";

const working=new Set(["pending","submitting","submission_unknown","queued","running","cancel_requested"]);
export const runWorking=(run:Pick<Run,"state">|undefined)=>!!run&&working.has(run.state);

/** The outputs of finished runs, each with the block that sent it. */
export function runOutputs(board:Board,runs:readonly Run[],ignoreRuns?:ReadonlySet<string>):RunOutput[]{
  const owner=new Map<string,string>(),sizes=new Map<string,{w:number;h:number}>(),names=new Map<string,string>();
  for(const item of board.items)if(isBlock(item)||isMedia(item))for(const id of item.runs??[]){
    owner.set(id,item.id);
    if(isMedia(item)&&item.drops?.[id])sizes.set(id,{w:item.w,h:item.h});
    if(item.labels?.[id])names.set(id,item.labels[id]);
  }
  return runs.filter(run=>run.state==="succeeded"&&owner.has(run.id)&&!ignoreRuns?.has(run.id)).flatMap(run=>{
    const outputs=run.outputs?.length?run.outputs.map(output=>({id:output.id,type:output.content_type,aspect:output.width&&output.height?output.width/output.height:undefined}))
      :run.output_ids.map(id=>({id,type:run.output_content_type??undefined,aspect:run.output_aspect??undefined}));
    const size=sizes.get(run.id);
    return outputs.map(output=>({runId:run.id,blockId:owner.get(run.id)!,assetId:output.id,kind:outputKind(output.type??undefined),aspect:output.aspect,...(size?{size}:{}),prompt:String(run.invocation?.controls?.prompt??"")||undefined,name:names.get(run.id)}));
  });
}

export function useBoardRuns(call:Call,workspace:string,boardId:string,board:Board|undefined,place:(update:(board:Board)=>Board)=>void,ignoreRunsRef?:{current:ReadonlySet<string>}){
  const [runs,setRuns]=useState<Run[]>([]),[error,setError]=useState("");
  const latest=useRef(board);latest.current=board;
  const refresh=useCallback(async()=>{
    try{
      const list=await boardRuns(call,workspace,boardId);setRuns(list);setError("");
      const current=latest.current;
      if(current&&runOutputs(current,list,ignoreRunsRef?.current).length)place(next=>placeResults(next,runOutputs(next,list,ignoreRunsRef?.current)));
    }catch(e){setError((e as Error).message);}
  },[call,workspace,boardId,place,ignoreRunsRef]);
  const sent=board?.items.reduce((count,item)=>count+(isBlock(item)||isMedia(item)?item.runs?.length??0:0),0)??0;
  const busy=runs.some(runWorking)||(board?.items.some(item=>(isBlock(item)||isMedia(item))&&(item.runs??[]).some(id=>!runs.some(run=>run.id===id)))??false);
  useEffect(()=>{if(board)void refresh();},[!!board,sent]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{if(!busy)return;const timer=setInterval(()=>void refresh(),3000);return()=>clearInterval(timer);},[busy,refresh]);
  return {runs,error,refresh};
}
