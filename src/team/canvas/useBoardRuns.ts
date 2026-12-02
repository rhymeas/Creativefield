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
export function runOutputs(board:Board,runs:readonly Run[]):RunOutput[]{
  const owner=new Map<string,string>(),names=new Map<string,string>();
  for(const item of board.items)if(isBlock(item)||isMedia(item))for(const id of item.runs??[]){owner.set(id,item.id);if(item.labels?.[id])names.set(id,item.labels[id]);}
  return runs.filter(run=>run.state==="succeeded"&&owner.has(run.id)).flatMap(run=>{
    const outputs=run.outputs?.length?run.outputs.map(output=>({id:output.id,type:output.content_type,aspect:output.width&&output.height?output.width/output.height:undefined}))
      :run.output_ids.map(id=>({id,type:run.output_content_type??undefined,aspect:run.output_aspect??undefined}));
    return outputs.map(output=>({runId:run.id,blockId:owner.get(run.id)!,assetId:output.id,kind:outputKind(output.type??undefined),aspect:output.aspect,prompt:String(run.invocation?.controls?.prompt??"")||undefined,name:names.get(run.id)}));
  });
}

export function useBoardRuns(call:Call,workspace:string,boardId:string,board:Board|undefined,place:(update:(board:Board)=>Board)=>void){
  const [runs,setRuns]=useState<Run[]>([]),[error,setError]=useState("");
  const latest=useRef(board);latest.current=board;
  const refresh=useCallback(async()=>{
    try{
      const list=await boardRuns(call,workspace,boardId);setRuns(list);setError("");
      const current=latest.current;
      if(current&&runOutputs(current,list).length)place(next=>placeResults(next,runOutputs(next,list)));
    }catch(e){setError((e as Error).message);}
  },[call,workspace,boardId,place]);
  const sent=board?.items.reduce((count,item)=>count+(isBlock(item)||isMedia(item)?item.runs?.length??0:0),0)??0;
  const busy=runs.some(runWorking)||(board?.items.some(item=>(isBlock(item)||isMedia(item))&&(item.runs??[]).some(id=>!runs.some(run=>run.id===id)))??false);
  useEffect(()=>{if(board)void refresh();},[!!board,sent]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{if(!busy)return;const timer=setInterval(()=>void refresh(),3000);return()=>clearInterval(timer);},[busy,refresh]);
  return {runs,error,refresh};
}
