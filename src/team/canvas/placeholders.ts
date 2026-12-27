/** The tiles that hold a result's place on the board: a run still being made, a material drop, a keyframe render, and a
 *  picture's action that failed (it stays until it is tried again or removed). */
import {isBlock,isMedia,itemById,placeResults,type Board,type MediaItem,type RunOutput} from "./board";
import type {Run} from "../api";
import type {DropStage} from "./drop-stage";
import {pendingAspect} from "./blocks";
import {resultKind,startingOutputs,type useStarting} from "./starting";
import {storyboardRunId} from "./useKeyframeNode";
import {runWorking} from "./useBoardRuns";
import {runFailure} from "../run-failures";

type Keyframe={renderId:string;blockId:string};
type Drop={id:string;runId?:string;target:string;mask?:string;stage:DropStage;spot?:{x:number;y:number;w:number;h:number}};

export function placeholders(board:Board|undefined,runsById:ReadonlyMap<string,Run>,keyframes:readonly Keyframe[],drops:readonly Drop[],starting:ReturnType<typeof useStarting>["starting"],/** Runs that have had a tile. */seen:Set<string>,/** Runs removed elsewhere: no tile. */gone:ReadonlySet<string>){
  const dg=new Map<string,{owner:MediaItem;mask?:string;id:string;stage:DropStage}>();
  if(!board)return {ghosts:[] as MediaItem[],dropGhosts:dg};
  const activeDropRuns=new Set(drops.map(w=>w.runId).filter((id):id is string=>!!id));
  const placedRuns=new Set(board.items.filter((i):i is MediaItem=>isMedia(i)&&!!i.runId).map(i=>i.runId!));
  const pending:RunOutput[]=board.items.flatMap(i=>isBlock(i)||isMedia(i)?(i.runs??[]).filter(id=>{if(activeDropRuns.has(id)||placedRuns.has(id)||gone.has(id))return false;const r=runsById.get(id);return !r||runWorking(r)||!!runFailure(r)&&isMedia(i)&&!i.drops?.[id];}).map(id=>({runId:id,blockId:i.id,assetId:`pending-${id}`,
    kind:isBlock(i)?resultKind(i):"image" as const,
    aspect:pendingAspect(board,i,runsById.get(id)),
    ...(isMedia(i)&&i.drops?.[id]?{size:{w:i.w,h:i.h}}:{})})):[]);
  pending.push(...startingOutputs(starting));
  for(const w of keyframes)pending.push({runId:storyboardRunId(w.renderId),blockId:w.blockId,assetId:`pending-${w.renderId}`,kind:"video",aspect:16/9});
  const fixedGhosts:MediaItem[]=[];
  for(const w of drops){
    const owner=itemById(board,w.target);
    if(!isMedia(owner))continue;
    const ghostRunId=`drop:${w.id}`;
    dg.set(ghostRunId,{owner,mask:w.mask,id:w.id,stage:w.stage});
    if(w.spot)fixedGhosts.push({id:`drop-ghost-${w.id}`,kind:"image",assetId:`pending-drop-${w.id}`,runId:ghostRunId,...w.spot});
    else pending.push({runId:ghostRunId,blockId:w.target,assetId:`pending-drop-${w.id}`,kind:"image",aspect:owner.w/owner.h,size:{w:owner.w,h:owner.h}});
  }
  /* A finish (4K) draws into its own picture, so it has no tile while it runs. Once it failed it needs one beside it. */
  const beside=new Set(pending.filter(p=>{const r=runsById.get(p.runId);return !!r&&!!runFailure(r);}).map(p=>p.runId));
  const laid=beside.size?{...board,items:board.items.map(item=>isMedia(item)&&item.finish&&beside.has(item.finish.runId)?{...item,finish:undefined}:item)}:board;
  const g=[...(pending.length?placeResults(laid,pending).items.slice(board.items.length).filter(isMedia):[]),...fixedGhosts];
  for(const ghost of g)if(ghost.runId)seen.add(ghost.runId);
  return {ghosts:g,dropGhosts:dg};
  }
