/** The open board's document: loaded once, changed only through the pure functions in `board.ts`,
 *  with undo and redo, and saved a moment after each change with the server's revision check.
 *  States: loading → ready ⇄ saving; a refused save (409) reloads the server's board and keeps working on it.
 *  Two tabs on one board (user 2026-12-07: "two tabs overwriting each other"): every open tab asks the server every few
 *  seconds whether the board changed and adopts it (adopt): the other tab's changes come in, this tab's unsaved ones stay,
 *  and the undo history is rebased the same way, so undo takes back only this tab's steps, never the other tab's. */
import {useCallback,useEffect,useRef,useState} from "react";
import {ApiError,type Call} from "../api";
import {emptyBoard,type Board} from "./board";
import {boardSince,loadBoard,saveBoard} from "./boards-api";

export type BoardState={status:"loading"}|{status:"failed";error:string}|{status:"ready";board:Board;saving:boolean;error?:string};
const HISTORY=80;
const MAX_CONFLICT_RETRIES=2;
/** How often an open tab asks whether another tab saved (ms); a cheap revision check while nothing changed. */
export const BOARD_SYNC_MS=2500;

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
  const spots:Record<string,{x:number;y:number}>={...(remote.spots??{})};
  const baseSpots=base.spots??{},localSpots=local.spots??{};
  for(const key of Object.keys(baseSpots)){
    if(!(key in localSpots))delete spots[key];
  }
  for(const [key,spot] of Object.entries(localSpots)){
    const baseSpot=baseSpots[key];
    if(!baseSpot||baseSpot.x!==spot.x||baseSpot.y!==spot.y)spots[key]=spot;
  }
  return {version:1,items,edges,...(remote.view||local.view?{view:local.view??remote.view}:{}),...(Object.keys(spots).length?{spots}:{})};
}

export function useBoard(call:Call,workspace:string,boardId:string,paused?:()=>boolean){
  const [state,setState]=useState<BoardState>({status:"loading"});
  const revision=useRef(0),past=useRef<Board[]>([]),future=useRef<Board[]>([]),dirty=useRef(false),current=useRef<Board>(emptyBoard()),synced=useRef<Board>(emptyBoard()),conflictRetries=useRef(0),pausedRef=useRef(paused);
  pausedRef.current=paused;
  const [version,setVersion]=useState(0);
  /** Takes the server's newer board: its changes come in, this tab's unsaved changes and its undo steps are kept on top. */
  const adopt=useCallback((remote:Board,rev:number)=>{
    const base=synced.current,rebase=(board:Board)=>mergeBoards(base,board,remote);
    past.current=past.current.map(rebase);future.current=future.current.map(rebase);
    const merged=rebase(current.current);
    revision.current=rev;synced.current=remote;current.current=merged;
    setState(old=>old.status==="ready"?{...old,board:merged,saving:false,error:undefined}:{status:"ready",board:merged,saving:false});
    return merged;
  },[]);

  const load=useCallback(async()=>{
    setState({status:"loading"});
    try{
      const saved=await loadBoard(call,workspace,boardId);
      const doc=saved.document??emptyBoard();
      revision.current=saved.revision;current.current=doc;synced.current=doc;conflictRetries.current=0;past.current=[];future.current=[];dirty.current=false;
      setState({status:"ready",board:current.current,saving:false});
    }catch(e){setState({status:"failed",error:(e as Error).message});}
  },[call,workspace,boardId]);
  useEffect(()=>{void load();},[load]);

  /** Applies a change. `record: false` for steps inside one gesture (a drag), so undo goes back to its start. */
  const change=useCallback((next:Board|((board:Board)=>Board),record=true)=>{
    const before=current.current,after=typeof next==="function"?next(before):next;
    if(after===before)return;
    if(record){past.current=[...past.current.slice(-HISTORY+1),before];future.current=[];}
    conflictRetries.current=0;
    current.current=after;dirty.current=true;
    setState(old=>old.status==="ready"?{...old,board:after}:old);setVersion(v=>v+1);
  },[]);
  /** Marks the start of a gesture in the history without changing anything. A gesture that changed nothing (a click
   *  on a picture) leaves the same board behind: undo skips those steps, so one Ctrl+Z always undoes something. */
  const checkpoint=useCallback(()=>{if(past.current.at(-1)!==current.current)past.current=[...past.current.slice(-HISTORY+1),current.current];future.current=[];},[]);
  const undo=useCallback(()=>{while(past.current.length&&past.current.at(-1)===current.current)past.current=past.current.slice(0,-1);const previous=past.current.at(-1);if(!previous)return;past.current=past.current.slice(0,-1);future.current=[current.current,...future.current];current.current=previous;dirty.current=true;setState(old=>old.status==="ready"?{...old,board:previous}:old);setVersion(v=>v+1);},[]);
  const redo=useCallback(()=>{const next=future.current[0];if(!next)return;future.current=future.current.slice(1);past.current=[...past.current,current.current];current.current=next;dirty.current=true;setState(old=>old.status==="ready"?{...old,board:next}:old);setVersion(v=>v+1);},[]);

  /* Autosave (it saves on its own): 600 ms after the last change, one save at a time; flush() saves immediately. */
  const saving=useRef(false),queued=useRef(false),timerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
  const flush=useCallback(async function flushSave(){
    if(timerRef.current){clearTimeout(timerRef.current);timerRef.current=null;}
    if(!dirty.current)return;
    if(saving.current){queued.current=true;return;}
    saving.current=true;dirty.current=false;const sent=current.current;
    setState(old=>old.status==="ready"?{...old,saving:true}:old);
    try{const result=await saveBoard(call,workspace,boardId,revision.current,sent);revision.current=result.revision;synced.current=sent;conflictRetries.current=0;setState(old=>old.status==="ready"?{...old,saving:false,error:undefined}:old);}
    catch(e){
      if(e instanceof ApiError&&e.status===409){
        if(conflictRetries.current<MAX_CONFLICT_RETRIES){
          conflictRetries.current+=1;
          try{
            const fresh=await loadBoard(call,workspace,boardId);
            adopt(fresh.document??emptyBoard(),fresh.revision);
            dirty.current=true;queued.current=true;
          }catch(loadErr){dirty.current=true;setState(old=>old.status==="ready"?{...old,saving:false,error:(loadErr as Error).message}:old);}
        }else{
          dirty.current=true;
          setState(old=>old.status==="ready"?{...old,saving:false,error:"Someone else saved newer changes on this board; keep editing or reload."}:old);
        }
      }
      else{dirty.current=true;setState(old=>old.status==="ready"?{...old,saving:false,error:(e as Error).message}:old);}
    }finally{
      saving.current=false;
      if(queued.current&&dirty.current){queued.current=false;void flushSave();}
    }
  },[call,workspace,boardId,adopt]);

  /* Another tab's saves come in while this one is open and visible (see the header). */
  const ready=state.status==="ready";
  useEffect(()=>{
    if(!ready)return;
    let stopped=false;
    const check=async()=>{
      if(stopped||saving.current||document.visibilityState!=="visible"||pausedRef.current?.())return;
      try{
        const asked=revision.current,answer=await boardSince(call,workspace,boardId,asked);
        if(stopped||saving.current||"unchanged" in answer||answer.revision<=revision.current||revision.current!==asked)return;
        adopt(answer.document??emptyBoard(),answer.revision);
        if(dirty.current)setVersion(v=>v+1);
      }catch{/* the next check tries again; a save still reports its own problems */}
    };
    const timer=setInterval(()=>void check(),BOARD_SYNC_MS);
    const onShow=()=>{if(document.visibilityState==="visible")void check();};
    document.addEventListener("visibilitychange",onShow);window.addEventListener("focus",onShow);
    return()=>{stopped=true;clearInterval(timer);document.removeEventListener("visibilitychange",onShow);window.removeEventListener("focus",onShow);};
  },[ready,call,workspace,boardId,adopt]);

  useEffect(()=>{
    if(!dirty.current||state.status!=="ready")return;
    if(timerRef.current)clearTimeout(timerRef.current);
    timerRef.current=setTimeout(()=>{timerRef.current=null;void flush();},600);
    return()=>{if(timerRef.current){clearTimeout(timerRef.current);timerRef.current=null;}};
  },[version,state.status,flush]);

  useEffect(()=>{
    const onLeave=()=>{if(dirty.current)void flush();};
    window.addEventListener("pagehide",onLeave);window.addEventListener("beforeunload",onLeave);
    return()=>{window.removeEventListener("pagehide",onLeave);window.removeEventListener("beforeunload",onLeave);};
  },[flush]);

  return {state,change,checkpoint,undo,redo,flush,reload:load,canUndo:past.current.length>0,canRedo:future.current.length>0,current};
}
