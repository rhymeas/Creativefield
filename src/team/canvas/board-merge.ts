/** How two copies of one board become one, and whether a save whose answer was lost had landed.
 *  Pure: no React, storage or network. */
import type {Board} from "./board";

function mergeById<T extends {id:string}>(base:readonly T[],local:readonly T[],remote:readonly T[]):T[]{
  const baseMap=new Map(base.map(entry=>[entry.id,JSON.stringify(entry)]));
  const localMap=new Map(local.map(entry=>[entry.id,entry]));
  const seen=new Set<string>();
  const merged:T[]=[];
  for(const remoteEntry of remote){
    seen.add(remoteEntry.id);
    const localEntry=localMap.get(remoteEntry.id);
    if(!localEntry){
      if(!baseMap.has(remoteEntry.id))merged.push(remoteEntry);
      continue;
    }
    const baseJson=baseMap.get(remoteEntry.id);
    const localChanged=baseJson===undefined||JSON.stringify(localEntry)!==baseJson;
    merged.push(localChanged?localEntry:remoteEntry);
  }
  for(const localEntry of local){
    if(seen.has(localEntry.id))continue;
    if(!baseMap.has(localEntry.id))merged.push(localEntry);
  }
  return merged;
}

/** A finished run's picture, as both open tabs would place it. A material drop makes one picture per run, but each tab
 *  stitches and uploads its own copy (a new asset id), so a drop's result is known by its run alone (2026-12-11: a
 *  board open in two tabs landed every drop twice). */
const placed=(item:Board["items"][number],dropRuns:ReadonlySet<string>)=>{const {runId,assetId}=item as {runId?:string;assetId?:string};return runId&&assetId?(dropRuns.has(runId)?runId:`${runId}|${assetId}`):undefined;};
/** The runs that are material drops: each has its record on the picture it was dropped on. */
const dropRunsOf=(...boards:Board[])=>new Set(boards.flatMap(board=>board.items.flatMap(item=>Object.keys((item as {drops?:Record<string,unknown>}).drops??{}))));

/** Merge concurrent server edits into unsaved local edits while preserving local deletions and undo history.
 *  Both tabs place a finished run's result on their own; the copy this tab added is dropped for the server's (its wires
 *  follow), so a result never lands twice. */
export function mergeBoards(base:Board,localBoard:Board,remote:Board):Board{
  const baseIds=new Set(base.items.map(item=>item.id)),remoteIds=new Set(remote.items.map(item=>item.id));
  const remoteNew=new Map<string,string>(),dropRuns=dropRunsOf(base,localBoard,remote);
  for(const item of remote.items){const key=placed(item,dropRuns);if(key&&!baseIds.has(item.id))remoteNew.set(key,item.id);}
  const same=new Map<string,string>();
  for(const item of localBoard.items){const key=placed(item,dropRuns),twin=key&&remoteNew.get(key);if(twin&&!baseIds.has(item.id)&&!remoteIds.has(item.id))same.set(item.id,twin);}
  const local=same.size?{...localBoard,items:localBoard.items.filter(item=>!same.has(item.id)),edges:localBoard.edges.map(edge=>({...edge,from:same.get(edge.from)??edge.from,to:same.get(edge.to)??edge.to}))}:localBoard;
  const items=mergeById(base.items,local.items,remote.items);
  const present=new Set(items.map(item=>item.id)),pairs=new Set<string>();
  const edges=mergeById(base.edges,local.edges,remote.edges).filter(edge=>{const pair=`${edge.from}>${edge.to}`;if(!present.has(edge.from)||!present.has(edge.to)||pairs.has(pair))return false;pairs.add(pair);return true;});
  const spots:NonNullable<Board["spots"]>={...(remote.spots??{})};
  const baseSpots=base.spots??{},localSpots=local.spots??{};
  for(const key of Object.keys(baseSpots)){
    if(!(key in localSpots))delete spots[key];
  }
  for(const [key,spot] of Object.entries(localSpots)){
    const baseSpot=baseSpots[key];
    if(!baseSpot||baseSpot.x!==spot.x||baseSpot.y!==spot.y||baseSpot.w!==spot.w)spots[key]=spot;
  }
  return {version:1,items,edges,...(remote.view||local.view?{view:local.view??remote.view}:{}),...(Object.keys(spots).length?{spots}:{})};
}

/** A board's content, whatever order its fields arrive in (the server returns them in its own order). */
const stable=(value:unknown):string=>Array.isArray(value)?`[${value.map(stable).join(",")}]`
  :value&&typeof value==="object"?`{${Object.entries(value).filter(([,v])=>v!==undefined).sort(([a],[b])=>a<b?-1:1).map(([k,v])=>`${JSON.stringify(k)}:${stable(v)}`).join(",")}}`:JSON.stringify(value)??"null";
const content=(board:Board)=>stable({items:board.items,edges:board.edges,spots:Object.keys(board.spots??{}).length?board.spots:undefined});
export const sameContent=(a:Board,b:Board)=>content(a)===content(b);

/** What this copy and the server last both had. A save whose answer was lost (`sent`) counts when the server shows it
 *  landed: it reads the same. One item of it on the server is no proof, another copy of this board may have added it
 *  (two tabs after "Bring them back"). Without proof it counts as not landed: a thing another tab deleted may then
 *  return, which is safer than losing one that never arrived. */
export function sharedBase(base:Board,sent:Board|undefined,remote:Board,revisionsOn:number):Board{
  return sent&&revisionsOn>0&&sameContent(sent,remote)?sent:base;
}
