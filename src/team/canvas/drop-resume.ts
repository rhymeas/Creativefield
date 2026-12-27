/** A material drop's stitch survives leaving the screen. The browser stitches the model's frame back into the
 *  picture (material-drop.ts stitchDrop); until now that happened only in the tab that sent the drop, so a board or a
 *  Simple chat left before the run finished never got its result (the canvas) or showed the raw frame (the chat).
 *
 *  A sent drop's stitch now has a recipe that outlives the screen:
 *  - the canvas: the board's DropRecord, marked `stitching` from the run's sending until its result lands, fails or is
 *    cancelled; a board opened while a mark is set finishes that drop (useMaterialDrop);
 *  - the Simple chat: kept in this browser (only the person who dropped may stitch, server/drop-stitch.ts) until the
 *    stitched picture is the run's result; the chat finishes kept drops when it opens (SimpleWorkspace).
 *  One stitch per run: a screen that comes back while its drop is still on its way waits on the same stitch.
 *
 *  States of a sent drop: running → stitching → landed | failed | cancelled. Only running and stitching hold a recipe,
 *  and a chat drop whose run failed: Try again moves its recipe to the new run (moveDrop). */
import {ApiError,workspacePath,type Run} from "../api";
import {isMedia,itemById,updateItem,type Board,type DropRecord} from "./board";
import {stitchDrop,UNCHANGED_DROP,type DropContext,type PreparedDrop} from "./material-drop";
import {awaitRun} from "../run-poll";

export type DropOutcome={state:"succeeded";made:string;stitched:string}|{state:"failed";error:string}|{state:"canceled"};

/** What a drop needs to be stitched or sent again, from its record on the board. */
export const preparedOf=(record:DropRecord):PreparedDrop=>({mask:record.mask,...(record.partMask?{partMask:record.partMask}:{}),...(record.part?{part:record.part}:{}),
  ...(record.object?{object:record.object}:{}),...(record.light?{light:record.light}:{}),...(record.crop?{crop:record.crop}:{}),...(record.strict?{strict:true}:{})});

const stitches=new Map<string,{done:Promise<DropOutcome>;polls:Set<(run:Run)=>void>}>();
/** Wait for a drop's run and stitch its frame into `source`; once per run however many screens ask. `onPoll` hears the
 *  run's state while it is made. A stitch that broke (the network) is tried again by the next caller. */
export function stitchRun(context:DropContext,run:Run|string,source:string,prepared:PreparedDrop,onPoll?:(run:Run)=>void):Promise<DropOutcome>{
  const runId=typeof run==="string"?run:run.id;
  let entry=stitches.get(runId);
  if(!entry){
    const polls=new Set<(run:Run)=>void>();
    const done=(async():Promise<DropOutcome>=>{
      const first=typeof run==="string"?await context.call<Run>(workspacePath(context.workspaceId,`runs/${encodeURIComponent(run)}`)):run;
      const finished=await awaitRun(context.call,context.workspaceId,first,1500,polled=>polls.forEach(listen=>listen(polled)));
      if(finished.state==="canceled")return {state:"canceled"};
      const made=finished.state==="succeeded"?finished.output_ids[0]:undefined;
      if(!made)return {state:"failed",error:finished.error||"The material drop did not finish."};
      /* A part that came back unchanged is a finished drop with a reason, not a broken stitch to try again. */
      try{return {state:"succeeded",made,stitched:await stitchDrop(context,source,prepared,made)};}
      catch(error){if((error as Error).message===UNCHANGED_DROP)return {state:"failed",error:UNCHANGED_DROP};throw error;}
    })();
    const made={done,polls};entry=made;stitches.set(runId,made);
    done.catch(()=>{if(stitches.get(runId)===made)stitches.delete(runId);});
  }
  if(onPoll){const {polls}=entry;polls.add(onPoll);entry.done.finally(()=>polls.delete(onPoll)).catch(()=>{});}
  return entry.done;
}

/** The board with a drop's stitching mark taken off (it landed, failed or was cancelled). */
export function unmarkDrop(board:Board,ownerId:string,runId:string):Board{
  const owner=itemById(board,ownerId);
  const record=isMedia(owner)?owner.drops?.[runId]:undefined;
  if(!isMedia(owner)||!record?.stitching)return board;
  const {stitching:_,...rest}=record;
  return updateItem(board,ownerId,{drops:{...owner.drops,[runId]:rest}});
}
/** The drops on a board still waiting for their stitch: their picture and run, oldest first. */
export function markedDrops(board:Board):{ownerId:string;runId:string;record:DropRecord}[]{
  return board.items.flatMap(item=>isMedia(item)&&item.drops?Object.entries(item.drops).filter(([,record])=>record.stitching).map(([runId,record])=>({ownerId:item.id,runId,record})):[]);
}

/* The Simple chat's recipes, in this browser, by run id. */
type Kept={source:string;prepared:PreparedDrop;projectId:string;at:number;/** Its run failed: kept for Try again only. */failed?:boolean};
const KEEP_DAYS=7;
const keptKey=(workspaceId:string)=>`cf-drop-stitches:${workspaceId}`;
function keptDrops(workspaceId:string):Record<string,Kept>{
  try{const all=JSON.parse(globalThis.localStorage?.getItem(keptKey(workspaceId))??"{}") as Record<string,Kept>;
    return Object.fromEntries(Object.entries(all).filter(([,kept])=>Date.now()-kept.at<KEEP_DAYS*86_400_000));}catch{return {};}
}
function writeKept(workspaceId:string,update:(all:Record<string,Kept>)=>Record<string,Kept>){
  try{const next=update(keptDrops(workspaceId));
    if(Object.keys(next).length)globalThis.localStorage?.setItem(keptKey(workspaceId),JSON.stringify(next));else globalThis.localStorage?.removeItem(keptKey(workspaceId));}catch{/* no storage: the drop is finished in this tab only */}
}

const finishing=new Map<string,Promise<string|undefined>>();
/** Stitch a chat drop's frame and make the stitched picture its run's result (server/drop-stitch.ts); the recipe is
 *  forgotten once that is done, or the run failed or was cancelled. Resolves with the stitched picture (undefined when
 *  cancelled). */
function finishKept(context:DropContext,runId:string,kept:Kept,run?:Run):Promise<string|undefined>{
  let made=finishing.get(runId);
  if(made)return made;
  const forget=()=>writeKept(context.workspaceId,all=>{const {[runId]:_,...rest}=all;return rest;});
  made=(async()=>{
    const outcome=await stitchRun({...context,projectId:kept.projectId},run??runId,kept.source,kept.prepared);
    if(outcome.state==="canceled"){forget();return undefined;}
    if(outcome.state==="failed"){
      if(outcome.error===UNCHANGED_DROP)forget();
      else writeKept(context.workspaceId,all=>all[runId]?{...all,[runId]:{...all[runId],failed:true}}:all);
      throw new Error(outcome.error);
    }
    try{await context.call(workspacePath(context.workspaceId,`runs/${encodeURIComponent(runId)}/stitched`),"POST",{assetId:outcome.stitched});}
    catch(error){
      /* Stitched by another tab, or never this person's to stitch: nothing is left to do. A network error keeps it. */
      if(!(error instanceof ApiError)||error.status<400||error.status>=500)throw error;
    }
    forget();
    return outcome.stitched;
  })();
  finishing.set(runId,made);
  made.catch(()=>{}).finally(()=>finishing.delete(runId));
  return made;
}

/** A drop sent from a place that shows the run's own result (Simple chat): keep its recipe, wait for the edit, stitch
 *  it back with the part's mask as a guide, as the canvas does, and make the stitched picture the run's result.
 *  Resolves with the stitched picture, or the run's own when there was nothing to stitch. */
export async function finishDrop(context:DropContext,sourceAssetId:string,prepared:PreparedDrop,run:Run):Promise<string>{
  if(!prepared.crop&&!prepared.partMask){
    const done=await awaitRun(context.call,context.workspaceId,run,1500);
    const made=done.state==="succeeded"?done.output_ids[0]:undefined;
    if(!made)throw new Error(done.error||"The material drop did not finish.");
    return made;
  }
  const kept:Kept={source:sourceAssetId,prepared,projectId:context.projectId,at:Date.now()};
  writeKept(context.workspaceId,all=>({...all,[run.id]:kept}));
  const stitched=await finishKept(context,run.id,kept,run);
  if(!stitched)throw new Error("The material drop was cancelled.");
  return stitched;
}

const watching=new Set<(runId:string,stitching:boolean)=>void>();
function finishShown(context:DropContext,runId:string,kept:Kept){
  const listeners=[...watching];
  listeners.forEach(listen=>listen(runId,true));
  void finishKept(context,runId,kept).catch(()=>{}).finally(()=>listeners.forEach(listen=>listen(runId,false)));
}
const bare=(call:DropContext["call"],workspaceId:string):DropContext=>({call,workspaceId,projectId:"",threadId:"",ready:[],workers:[]});

/** Whether this browser holds the recipe that puts this run's result back into its picture. */
export const holdsDrop=(workspaceId:string,runId:string):boolean=>!!keptDrops(workspaceId)[runId];
/** Try again made a new run for a chat drop: the recipe moves to it, and its result is stitched as the first would have been. */
export function moveDrop(call:DropContext["call"],workspaceId:string,from:string,to:string):void{
  const old=keptDrops(workspaceId)[from];
  if(!old||from===to)return;
  const {failed:_,...recipe}=old,kept:Kept={...recipe,at:Date.now()};
  writeKept(workspaceId,all=>{const {[from]:_gone,...rest}=all;return {...rest,[to]:kept};});
  finishShown(bare(call,workspaceId),to,kept);
}

/** Finish the chat drops this browser sent whose stitch never ran (the chat was left or the tab closed). `onStitching`
 *  hears each run while it is stitched (its turn stays hidden: the raw frame never shows) and when it is done, a repeat
 *  of a failed drop included, until the returned function is called. */
export function resumeChatDrops(context:DropContext,onStitching:(runId:string,stitching:boolean)=>void):()=>void{
  watching.add(onStitching);
  for(const [runId,kept] of Object.entries(keptDrops(context.workspaceId)))if(!kept.failed){
    onStitching(runId,true);
    void finishKept(context,runId,kept).catch(()=>{}).finally(()=>onStitching(runId,false));
  }
  return()=>{watching.delete(onStitching);};
}
