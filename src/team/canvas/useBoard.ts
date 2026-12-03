/** The open board's document: loaded once, changed only through the pure functions in `board.ts`,
 *  with undo and redo, and saved a moment after each change with the server's revision check.
 *  States: loading → ready ⇄ saving; a refused save (409) reloads the server's board and keeps working on it. */
import {useCallback,useEffect,useRef,useState} from "react";
import {ApiError,type Call} from "../api";
import {emptyBoard,type Board} from "./board";
import {loadBoard,saveBoard} from "./boards-api";

export type BoardState={status:"loading"}|{status:"failed";error:string}|{status:"ready";board:Board;saving:boolean;error?:string};
const HISTORY=80;

export function useBoard(call:Call,workspace:string,boardId:string){
  const [state,setState]=useState<BoardState>({status:"loading"});
  const revision=useRef(0),past=useRef<Board[]>([]),future=useRef<Board[]>([]),dirty=useRef(false),current=useRef<Board>(emptyBoard());
  const [version,setVersion]=useState(0);

  const load=useCallback(async()=>{
    setState({status:"loading"});
    try{
      const saved=await loadBoard(call,workspace,boardId);
      revision.current=saved.revision;current.current=saved.document??emptyBoard();past.current=[];future.current=[];dirty.current=false;
      setState({status:"ready",board:current.current,saving:false});
    }catch(e){setState({status:"failed",error:(e as Error).message});}
  },[call,workspace,boardId]);
  useEffect(()=>{void load();},[load]);

  /** Applies a change. `record: false` for steps inside one gesture (a drag), so undo goes back to its start. */
  const change=useCallback((next:Board|((board:Board)=>Board),record=true)=>{
    const before=current.current,after=typeof next==="function"?next(before):next;
    if(after===before)return;
    if(record){past.current=[...past.current.slice(-HISTORY+1),before];future.current=[];}
    current.current=after;dirty.current=true;
    setState(old=>old.status==="ready"?{...old,board:after}:old);setVersion(v=>v+1);
  },[]);
  /** Marks the start of a gesture in the history without changing anything. */
  const checkpoint=useCallback(()=>{past.current=[...past.current.slice(-HISTORY+1),current.current];future.current=[];},[]);
  const undo=useCallback(()=>{const previous=past.current.at(-1);if(!previous)return;past.current=past.current.slice(0,-1);future.current=[current.current,...future.current];current.current=previous;dirty.current=true;setState(old=>old.status==="ready"?{...old,board:previous}:old);setVersion(v=>v+1);},[]);
  const redo=useCallback(()=>{const next=future.current[0];if(!next)return;future.current=future.current.slice(1);past.current=[...past.current,current.current];current.current=next;dirty.current=true;setState(old=>old.status==="ready"?{...old,board:next}:old);setVersion(v=>v+1);},[]);

  /* Autosave (it saves on its own): 600 ms after the last change, one save at a time; flush() saves immediately. */
  const saving=useRef(false),queued=useRef(false),timerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
  const flush=useCallback(async function flushSave(){
    if(timerRef.current){clearTimeout(timerRef.current);timerRef.current=null;}
    if(!dirty.current)return;
    if(saving.current){queued.current=true;return;}
    saving.current=true;dirty.current=false;const sent=current.current;
    setState(old=>old.status==="ready"?{...old,saving:true}:old);
    try{const result=await saveBoard(call,workspace,boardId,revision.current,sent);revision.current=result.revision;setState(old=>old.status==="ready"?{...old,saving:false,error:undefined}:old);}
    catch(e){
      if(e instanceof ApiError&&e.status===409){await load();}
      else{dirty.current=true;setState(old=>old.status==="ready"?{...old,saving:false,error:(e as Error).message}:old);}
    }finally{
      saving.current=false;
      if(queued.current&&dirty.current){queued.current=false;void flushSave();}
    }
  },[call,workspace,boardId,load]);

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
