/** The runs a board's blocks sent, read like the Simple chat reads its chat's runs, and their results
 *  placed on the board beside the block that sent them. Reads every 3 s while a run is still being made. */
import {useCallback,useEffect,useRef,useState} from "react";
import {ApiError,workspacePath,type Call,type Run} from "../api";
import {isBlock,isMedia,placeResults,type Board,type RunOutput} from "./board";
import {boardRuns} from "./boards-api";
import {outputKind} from "./blocks";
import {followRetries} from "./retry-run";

const working=new Set(["pending","submitting","submission_unknown","queued","running","cancel_requested"]);
export const runWorking=(run:(Pick<Run,"state">&Partial<Pick<Run,"refining"|"output_ids">>)|undefined)=>!!run&&(working.has(run.state)||(run.refining===true&&!run.output_ids?.length));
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
    const replacesByNew=new Map<string,string[]>();
    for(const [oldId,newId] of Object.entries(run.replaced_outputs??{})){
      const list=replacesByNew.get(newId);
      if(list)list.push(oldId);else replacesByNew.set(newId,[oldId]);
    }
    return outputs.map(output=>{
      const replaces=replacesByNew.get(output.id);
      return {runId:run.id,blockId:owner.get(run.id)!,assetId:output.id,kind:outputKind(output.type??undefined),aspect:output.aspect,...(size?{size}:{}),prompt:String(run.invocation?.controls?.prompt??"")||undefined,name:names.get(run.id),...(replaces?.length?{replaces}:{})};
    });
  });
}

/** Every run the board's blocks and pictures point at. */
export const boardRunIds=(board:Board|undefined)=>board?.items.flatMap(item=>isBlock(item)||isMedia(item)?item.runs??[]:[])??[];
/** Ids that were on the board when the list was asked for and are not in it: those runs were removed elsewhere. */
export const goneRuns=(asked:readonly string[],list:readonly Pick<Run,"id">[])=>{const listed=new Set(list.map(run=>run.id));return new Set(asked.filter(id=>!listed.has(id)));};

/** The list leaves runs out (only the newest 200, and none of a board this one was copied from): each missing one is
 *  asked for by id, and only "not found" or "deleted" means it is gone. A finished one is asked once (`known`). */
export async function olderRuns(call:Call,workspace:string,missing:readonly string[],known:Map<string,Run>){
  const found:Run[]=[],gone=new Set<string>();
  await Promise.all(missing.map(async id=>{
    const old=known.get(id);if(old?.state==="succeeded"&&!old.refining){found.push(old);return;}
    try{const run=await call<Run&{deleted_at?:string|null}>(workspacePath(workspace,`runs/${encodeURIComponent(id)}`));if(run.deleted_at)gone.add(id);else{known.set(id,run);found.push(run);}}
    catch(e){if(e instanceof ApiError&&e.status===404)gone.add(id);/* else not known yet: the next read asks again */}
  }));
  return {found,gone};
}

/** One read of the board's runs: retries are followed, older runs fetched, and what is really gone named. */
export async function readRuns(call:Call,workspace:string,boardId:string,board:Board|undefined,known:Map<string,Run>){
  const listed=await boardRuns(call,workspace,boardId);
  const asked=boardRunIds(board&&followRetries(board,listed));
  let list=listed,gone=goneRuns(asked,listed);
  if(gone.size){const older=await olderRuns(call,workspace,[...gone],known);list=[...older.found,...listed];gone=older.gone;}
  return {list,gone};
}

export function useBoardRuns(call:Call,workspace:string,boardId:string,board:Board|undefined,place:(update:(board:Board)=>Board)=>void,ignoreRunsRef?:{current:ReadonlySet<string>}){
  const [runs,setRuns]=useState<Run[]>([]),[error,setError]=useState(""),[gone,setGone]=useState<ReadonlySet<string>>(new Set());
  const latest=useRef(board);latest.current=board;
  const known=useRef(new Map<string,Run>());
  const refresh=useCallback(async()=>{
    try{
      const {list,gone:missing}=await readRuns(call,workspace,boardId,latest.current,known.current);setRuns(list);setError("");
      setGone(old=>old.size===missing.size&&[...missing].every(id=>old.has(id))?old:missing);
      const current=latest.current;
      if(!current)return;
      const followed=followRetries(current,list);
      if(followed!==current||runOutputs(followed,list,ignoreRunsRef?.current).length)place(next=>{const swapped=followRetries(next,list);return placeResults(swapped,runOutputs(swapped,list,ignoreRunsRef?.current));});
    }catch(e){setError((e as Error).message);}
  },[call,workspace,boardId,place,ignoreRunsRef]);
  /* The ids, not their number: a retry, an undo or a swap changes which runs to read without changing the count. */
  const sent=boardRunIds(board).join();
  const busy=runs.some(run=>runWorking(run)||run.refining===true)||boardRunIds(board).some(id=>!gone.has(id)&&!runs.some(run=>run.id===id));
  useEffect(()=>{if(board)void refresh();},[!!board,sent]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{if(!busy)return;const timer=setInterval(()=>void refresh(),3000);return()=>clearInterval(timer);},[busy,refresh]);
  /* A failed run may have been tried again elsewhere: read once more when the person comes back to the board. */
  useEffect(()=>{
    const back=()=>{if(document.visibilityState==="visible"&&boardRunIds(latest.current).length)void refresh();};
    window.addEventListener("hashchange",back);window.addEventListener("focus",back);
    return()=>{window.removeEventListener("hashchange",back);window.removeEventListener("focus",back);};
  },[refresh]);
  return {runs,error,refresh,gone};
}
