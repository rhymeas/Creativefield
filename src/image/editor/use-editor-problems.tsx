/* The one place for a failed action in FotoField (rule 36): one card, in the Modify panel for its actions and at the
   lower edge of the picture area for everything else. It sits in the layout, so it never covers the selection handles
   or a button, and the picture and history stay as they were. Nothing here is a toast: toasts are for success. */
import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import {ProblemCard} from "../../ds/problem-card";
import {plainProblem} from "../../team/problems";

export type EditorPlace="ai"|"stage";
type Action={label:string;run:()=>unknown};
export type EditorProblem={title:string;text:string;details?:string;tone:"failed"|"needs";place:EditorPlace;action?:Action;/** The picture as it was when something was missing. */at?:unknown;/** Reports on a change already made, so that change does not take it back. */keep?:boolean};
export type FailOptions={place?:EditorPlace;/** Repeats exactly this action with the same input; leave out where that is not safe. */retry?:()=>unknown;/** Our own sentence, instead of the one read from the error. */text?:string};

/** What a caught error becomes; null when the person stopped it, which is not a problem. */
export function failedProblem(title:string,cause:unknown,options:FailOptions={}):EditorProblem|null{
  const raw=cause instanceof Error?cause.message:String(cause??"");
  const plain=plainProblem(raw);
  if(plain.calm)return null;
  return {title,text:options.text??plain.text,details:options.text?raw||undefined:plain.details,tone:"failed",place:options.place??"stage",
    action:options.retry&&{label:"Try again",run:options.retry}};
}

/** "Something is missing" is over once the picture changed: what was pressed, or something else, has worked since. */
export const stillStands=(problem:EditorProblem,picture:unknown)=>problem.tone!=="needs"||!!problem.keep||!problem.at||problem.at===picture;

export function useEditorProblems(picture?:unknown){
  const [problem,setProblem]=useState<EditorProblem|null>(null);
  const clear=useCallback(()=>setProblem(null),[]);
  const now=useRef(picture);now.current=picture;
  useEffect(()=>setProblem(current=>current&&stillStands(current,picture)?current:null),[picture]);
  const actions=useMemo(()=>({
    clear,
    /** Takes back the card of an action that has worked meanwhile, and no other. */
    settle:(title:string)=>setProblem(current=>current?.title===title?null:current),
    fail:(title:string,cause:unknown,options?:FailOptions)=>setProblem(failedProblem(title,cause,options)),
    /** Something is missing or has to be done first: calm, no amber. */
    need:(title:string,text:string,options:{place?:EditorPlace;action?:Action;keep?:boolean}={})=>setProblem({title,text,tone:"needs",place:options.place??"stage",action:options.action,keep:options.keep,at:now.current}),
    /** Why Modify did not start; with `openModels`, the way out is the Models page. */
    notStarted:(text:string,openModels?:()=>void)=>setProblem({title:"The edit did not start",text,tone:"needs",place:"ai",action:openModels&&{label:"Open Models",run:openModels}}),
    /** `still`: the word the word search still finds in the selection (still-there.ts). */
    unchanged:(retry:()=>unknown,still?:string)=>setProblem({title:still?"It seems to be still there":"The selection looks unchanged",text:`${still?`The edit finished, but the selected area still seems to show “${still}”.`:"The edit finished, but the selected area still looks the same."} Nothing was added; the result is in Library.`,tone:"needs",place:"ai",action:{label:"Try again",run:retry}}),
    unreadable:()=>setProblem({title:"The material was not applied",text:"That picture could not be read. Try another picture.",tone:"needs",place:"stage"}),
    /** A run of several steps stopped after some landed: says so, and offers no repeat of the applied ones. */
    part:(done:string)=>setProblem(current=>current&&{...current,text:`${done} ${current.text}`,action:undefined}),
  }),[clear]);
  return {problem,...actions};
}

/** The card, drawn where the problem belongs. An AI problem moves to the picture while the Modify panel is closed. */
export function EditorProblemCard({problem,place,panelOpen,onClose}:{problem:EditorProblem|null;place:EditorPlace;panelOpen:boolean;onClose:()=>void}){
  if(!problem||(problem.place==="ai"&&panelOpen?"ai":"stage")!==place)return null;
  const {title,text,details,tone,action}=problem;
  const card=<ProblemCard key={`${title} ${text}`} tone={tone} title={title} text={text} details={details} onDismiss={onClose} dismissLabel="Close"
    action={action&&{label:action.label,onClick:()=>{onClose();return action.run();}}}/>;
  return place==="stage"?<div className="cf-editor-problem">{card}</div>:card;
}
