/** "Try again" on a board: the server repeats the stored job (retryRun) and the new run takes the failed one's place.
 *  A repeat made elsewhere (the Library, another tab, before the board closed) is followed from the run list. */
import type {Call,Run} from "../api";
import {ApiError} from "../api";
import {retryRun,type RetryConsent} from "../run-failures";
import {isBlock,isMedia,type Board} from "./board";

export async function retryOnBoard(call:Call,workspaceId:string,runId:string,apply:(update:(board:Board)=>Board)=>void,consent?:RetryConsent){
  const made=await retryRun(call,workspaceId,runId,consent);
  apply(board=>replaceRun(board,runId,made.id));
}
/** One after another, each taking its own failed run's place. A refused one does not hold up the rest: all are tried,
 *  then the refusals are thrown together, with the first one's status (a paid run's 428 still asks for the yes). */
export async function retryAll(runIds:readonly string[],retry:(runId:string,consent?:RetryConsent)=>Promise<unknown>,consent?:RetryConsent){
  const refused:Error[]=[];
  for(const runId of runIds)await retry(runId,consent).catch(error=>{refused.push(error as Error);});
  if(!refused.length)return;
  /* One yes renders all of them, so the question says how many. */
  const asks=refused.filter(error=>error instanceof ApiError&&error.status===428);
  if(asks.length)throw asks.length>1?new ApiError(428,`This starts ${asks.length} paid renders. ${asks[0].message}`):asks[0];
  const [first]=refused,said=`${refused.length} of ${runIds.length} did not start. ${[...new Set(refused.map(error=>error.message))].join(" ")}`;
  throw first instanceof ApiError?new ApiError(first.status,said):new Error(said);
}

/** Everything a board keeps under the run's id moves to the new one: blocks and pictures, the clips still to be joined,
 *  the place a tile was moved to, and a finish still due. */
export function replaceRun(board:Board,oldId:string,newId:string):Board{
  const swap=(ids:readonly string[])=>[...new Set(ids.map(id=>id===oldId?newId:id))];
  const rekey=<T,>(record:Record<string,T>)=>Object.fromEntries(Object.entries(record).map(([id,value])=>[id===oldId?newId:id,value]));
  const items=board.items.map(item=>{
    if(!(isBlock(item)||isMedia(item)))return item;
    const finish=isMedia(item)&&item.finish?.runId===oldId?{finish:{...item.finish,runId:newId}}:{};
    const part=isBlock(item)&&item.chain?.parts.includes(oldId);
    if(!item.runs?.includes(oldId)&&!part&&!("finish" in finish))return item;
    const next={...item,...finish,...(item.runs?{runs:swap(item.runs)}:{}),...(item.labels?{labels:rekey(item.labels)}:{})};
    if(isMedia(next))return next.drops?{...next,drops:rekey(next.drops)}:next;
    if(!isBlock(next))return next;
    return {...next,...(next.press?{press:swap(next.press)}:{}),...(next.chain?{chain:{parts:next.chain.parts.map(id=>id===oldId?newId:id),steps:swap(next.chain.steps)}}:{}),
      ...(next.restores?{restores:rekey(next.restores)}:{}),...(next.fourK?{fourK:swap(next.fourK)}:{})};
  });
  return {...board,items,...(board.spots?.[oldId]?{spots:rekey(board.spots)}:{})};
}

/** The board with every run the list says was repeated swapped for its newest repeat; the same board when none was. */
export function followRetries(board:Board,runs:readonly Pick<Run,"id"|"retryOf"|"retryOfAll">[]):Board{
  const held=new Set(board.items.flatMap(item=>isBlock(item)||isMedia(item)?item.runs??[]:[]));
  const newer=new Map<string,string>();
  /* The list reads oldest first, so the newest repeat of a run wins. */
  for(const run of runs)for(const old of run.retryOfAll??(run.retryOf?[run.retryOf]:[]))if(held.has(old))newer.set(old,run.id);
  let next=board;
  for(const [old,id] of newer)next=replaceRun(next,old,id);
  return next;
}
