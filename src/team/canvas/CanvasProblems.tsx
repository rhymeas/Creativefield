/** The board's one problem (rule 36), on the board: what was not done, why, and the press that does it again.
 *  A save that did not land comes first and cannot be closed; it retries by itself (useBoard.ts) and goes when saved. */
import {useCallback,useState} from "react";
import {Button} from "../../ds";
import {ProblemCard} from "../../ds/problem-card";
import {plainProblem} from "../problems";

/** Said by everything that works for the board: what failed, the technical words, and how to do it again. */
export type Say=(raw:string,title?:string,retry?:()=>unknown)=>void;
type Said={raw:string;title:string;retry?:()=>unknown};

/** Takes a problem off only when it is still the one pressed on: a retry that failed again has said a new one. */
export const without=<T,>(current:T|null,which:T):T|null=>current===which?null:current;
/** Try again, and close only after it went through: one that throws keeps the card, which says so. */
export const retryThenClose=(retry:()=>unknown,close:()=>void)=>async()=>{await retry();close();};

export function useCanvasProblem(){
  const [said,setSaid]=useState<Said|null>(null);
  const say=useCallback<Say>((raw,title="That did not finish",retry)=>setSaid({raw,title,retry}),[]);
  const clear=useCallback((which?:Said)=>setSaid(current=>which?without(current,which):null),[]);
  return {said,say,clear};
}

type Read={error:string;retry:()=>unknown};
export type Save=Read&{stopped?:"archived"|"refused";/** Goes on as a new board; offered once this one refuses changes. */saveAsNew?:()=>unknown;
  /** Unsaved changes of an earlier visit. */offer?:{restore:()=>unknown;discard:()=>void}};

export function CanvasProblems({save,said,onClear,runs,styles}:{save:Save;said:Said|null;onClear:(which?:Said)=>void;/** Background reads: results and saved styles. */runs:Read;styles:Read}){
  const [closed,setClosed]=useState("");
  if(save.stopped==="archived")return <div className="cf-canvas__problem"><ProblemCard tone="needs" title="This board was archived" text="Your latest changes are not in it. Save them as a new board to keep them."
    action={save.saveAsNew?{label:"Save as a new board",onClick:save.saveAsNew,failed:"The new board was not saved. Try again."}:undefined}/></div>;
  const read=[{title:"New results could not be read",...runs},{title:"Saved styles could not be read",...styles}].find(item=>item.error&&item.error!==closed);
  if(!save.error&&save.offer)return <div className="cf-canvas__problem"><ProblemCard tone="needs" title="Some changes were not saved last time" text="They are kept in this browser."
    action={{label:"Bring them back",onClick:save.offer.restore}} onDismiss={save.offer.discard} dismissLabel="Discard"/></div>;
  const card=save.error?{tone:"failed" as const,title:"Your changes are not saved yet",raw:save.error,retry:save.retry,press:save.retry,close:undefined}
    :said?{tone:"failed" as const,title:said.title,raw:said.raw,retry:said.retry,press:said.retry&&retryThenClose(said.retry,()=>onClear(said)),close:()=>onClear()}
    :read?{tone:"needs" as const,title:read.title,raw:read.error,retry:read.retry,press:read.retry,close:()=>setClosed(read.error)}:null;
  if(!card)return null;
  const plain=plainProblem(card.raw);
  const text=/signed in to this browser/.test(save.error)?save.error:!save.error||/newer changes/.test(save.error)?plain.text:save.stopped?`CreativeField could not save your board. ${plain.text}`:"CreativeField could not save your board. It tries again by itself.";
  return <div className="cf-canvas__problem"><ProblemCard key={`${card.title}:${card.raw}`} tone={card.tone} title={card.title}
    text={text} details={plain.details} onDismiss={card.close} dismissLabel="Close"
    action={card.press?{label:"Try again",onClick:card.press}:undefined}
    actions={save.error&&save.stopped&&save.saveAsNew?<Button variant="ghost" onClick={()=>void save.saveAsNew!()}>Save as a new board</Button>:undefined}/></div>;
}
