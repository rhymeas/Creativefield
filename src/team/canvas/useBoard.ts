/** The open board's document: loaded once, changed only through the pure functions in `board.ts`,
 *  with undo and redo, and saved by `board-saver.ts` a moment after each change with the server's revision check.
 *  Two tabs on one board (user 2026-12-07: "two tabs overwriting each other"): every open tab asks the server every few
 *  seconds whether the board changed and merges it in (board-merge.ts): the other tab's changes come in, this tab's
 *  unsaved ones stay, and the undo history is rebased the same way, so undo takes back only this tab's steps. */
import {useCallback,useEffect,useRef,useState} from "react";
import type {Call} from "../api";
import {emptyBoard,type Board} from "./board";
import {mergeBoards} from "./board-merge";
import {boardSaver,draftKey,type BoardSaver,type SaveStatus} from "./board-saver";
import {holdUnsaved} from "../unsaved-work";
import {boardSince,loadBoard} from "./boards-api";

export {mergeBoards};
export type BoardState={status:"loading"}|{status:"failed";error:string}|({status:"ready";board:Board}&SaveStatus);
const HISTORY=80;
/** How often an open tab asks whether another tab saved (ms); a cheap revision check while nothing changed. */
export const BOARD_SYNC_MS=2500;

export function useBoard(call:Call,workspace:string,boardId:string,paused?:()=>boolean,{canEdit=true,userId=""}:{canEdit?:boolean;userId?:string}={}){
  const [state,setState]=useState<BoardState>({status:"loading"});
  const past=useRef<Board[]>([]),future=useRef<Board[]>([]),current=useRef<Board>(emptyBoard()),pausedRef=useRef(paused);
  pausedRef.current=paused;
  /* A changed canEdit must not rebuild the saver or read the board again: that replaced the unsaved edits with the
     server's board and dropped their copy. */
  const editable=useRef(canEdit);
  editable.current=canEdit;
  const saver=useRef<BoardSaver|null>(null);
  useEffect(()=>{
    const made=boardSaver({call,workspace,boardId,key:draftKey(userId,workspace,boardId),get canEdit(){return editable.current;},board:()=>current.current,
      rebase:(base,remote)=>{
        const rebase=(board:Board)=>mergeBoards(base,board,remote);
        past.current=past.current.map(rebase);future.current=future.current.map(rebase);
        const merged=current.current=rebase(current.current);
        setState(old=>old.status==="ready"?{...old,board:merged}:old);
      },
      onStatus:status=>setState(old=>old.status==="ready"?{status:"ready",board:current.current,...status}:old)});
    saver.current=made;
    /* Signing out asks first (unsaved-work.ts): a save is tried, and what stays unsaved is named. */
    const release=holdUnsaved({pending:()=>made.dirty()||made.busy(),onlyHere:made.onlyHere,save:async()=>{await made.flush();if(made.dirty())await made.flush();}});
    return()=>{release();made.close();};
  },[call,workspace,boardId,userId]);

  const load=useCallback(async()=>{
    setState({status:"loading"});
    try{
      const saved=await loadBoard(call,workspace,boardId);
      const doc=saved.document??emptyBoard();
      current.current=doc;past.current=[];future.current=[];
      setState({status:"ready",board:doc,saving:false});
      saver.current?.start(doc,saved.revision);
    }catch(e){setState({status:"failed",error:(e as Error).message});}
  },[call,workspace,boardId,userId]); // eslint-disable-line react-hooks/exhaustive-deps -- a new saver needs a new load
  useEffect(()=>{void load();},[load]);

  const show=useCallback((board:Board)=>{current.current=board;setState(old=>old.status==="ready"?{...old,board}:old);saver.current?.changed();},[]);
  /** Applies a change. `record: false` for steps inside one gesture (a drag), so undo goes back to its start. */
  const change=useCallback((next:Board|((board:Board)=>Board),record=true)=>{
    const before=current.current,after=typeof next==="function"?next(before):next;
    if(after===before)return;
    if(record){past.current=[...past.current.slice(-HISTORY+1),before];future.current=[];}
    show(after);
  },[show]);
  /** Marks the start of a gesture in the history without changing anything. A gesture that changed nothing (a click
   *  on a picture) leaves the same board behind: undo skips those steps, so one Ctrl+Z always undoes something. */
  const checkpoint=useCallback(()=>{if(past.current.at(-1)!==current.current)past.current=[...past.current.slice(-HISTORY+1),current.current];future.current=[];},[]);
  const undo=useCallback(()=>{while(past.current.length&&past.current.at(-1)===current.current)past.current=past.current.slice(0,-1);const previous=past.current.at(-1);if(!previous)return;past.current=past.current.slice(0,-1);future.current=[current.current,...future.current];show(previous);},[show]);
  const redo=useCallback(()=>{const next=future.current[0];if(!next)return;future.current=future.current.slice(1);past.current=[...past.current,current.current];show(next);},[show]);

  const flush=useCallback(()=>saver.current?.flush()??Promise.resolve(),[]);
  const retrySave=useCallback(()=>saver.current?.retry()??Promise.resolve(),[]);
  const takeOffer=useCallback(()=>{const apply=saver.current?.take();if(apply)change(apply);},[change]);
  const discardOffer=useCallback(()=>saver.current?.discard(),[]);
  const saveAsNew=useCallback((projectId:string,title:string,made?:{id:string})=>saver.current!.saveAsNew(projectId,title,made),[]);

  /* Another tab's saves come in while this one is open and visible (see the header). */
  const ready=state.status==="ready";
  useEffect(()=>{
    if(!ready)return;
    let stopped=false;
    const check=async()=>{
      const save=saver.current;
      if(stopped||!save||save.busy()||save.stopped()||document.visibilityState!=="visible"||pausedRef.current?.())return;
      try{
        const asked=save.revision(),answer=await boardSince(call,workspace,boardId,asked);
        if(stopped||save.busy()||"unchanged" in answer||answer.revision<=save.revision()||save.revision()!==asked)return;
        save.remote(answer.document??emptyBoard(),answer.revision);
        if(save.dirty())save.changed();
      }catch{/* the next check tries again; a save still reports its own problems */}
    };
    const timer=setInterval(()=>void check(),BOARD_SYNC_MS);
    const onShow=()=>{if(document.visibilityState==="visible")void check();};
    document.addEventListener("visibilitychange",onShow);window.addEventListener("focus",onShow);
    return()=>{stopped=true;clearInterval(timer);document.removeEventListener("visibilitychange",onShow);window.removeEventListener("focus",onShow);};
  },[ready,call,workspace,boardId]);

  useEffect(()=>{
    const onLeave=()=>{void saver.current?.leave();};
    window.addEventListener("pagehide",onLeave);window.addEventListener("beforeunload",onLeave);
    return()=>{window.removeEventListener("pagehide",onLeave);window.removeEventListener("beforeunload",onLeave);};
  },[]);

  return {state,change,checkpoint,undo,redo,flush,retrySave,takeOffer,discardOffer,saveAsNew,reload:load,canUndo:past.current.length>0,canRedo:future.current.length>0,current};
}
