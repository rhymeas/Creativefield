/* A run that fails keeps its place among the results (rule 36): the start picture dimmed, the reason, the one way on.
   One source for which failures show, what they are called and what "Try again" does. */
import {useEffect,useRef,useState} from "react";
import {ConfirmDialog} from "../ds";
import {ProblemCard} from "../ds/problem-card";
import {ApiError,workspacePath,type Call,type Catalogue,type Run,type Worker} from "./api";
import {COMFY_OFF} from "../capabilities/readiness";
import {COMING_UP,ComingUp,startComfy} from "./canvas/start-comfy";
import {holdsDrop,moveDrop} from "./canvas/drop-resume";
import {plainProblem,shortPaths} from "./problems";
import "./run-failures.css";

/** An older failure shows on the Runs tab only, so a library of many months does not fill with old errors. */
export const FAILURE_DAYS=7;

/** Why a run failed, in everyday words; nothing for any other run, and nothing when the person stopped it. */
export function runFailure(run:Pick<Run,"state"|"error">){
  if(run.state!=="failed")return undefined;
  const problem=plainProblem(run.error??"");
  return problem.calm?undefined:problem;
}
/** The feed keeps a week of failures. A chat keeps all of its own (the person's words are there), as do the Runs tab
 *  and a run opened by link. */
export const feedShowsFailure=(run:Parameters<typeof showsFailure>[0],where:{every?:boolean;chat?:boolean;linked?:boolean},now?:number)=>showsFailure(run,!!(where.every||where.chat||where.linked),now);
export function showsFailure(run:Pick<Run,"state"|"error"|"updated_at">,every=false,now=Date.now()):boolean{
  return !!runFailure(run)&&(every||now-Date.parse(run.updated_at)<FAILURE_DAYS*86_400_000);
}

const THINGS:Record<string,string>={image:"picture",video:"video",model3d:"3D model",audio:"sound"};
/** The thing's own word; "result" while its kind is not known. */
export const failedTitle=(kind?:string)=>`The ${THINGS[kind??""]??"result"} was not made`;

/** What each workflow makes, read only when a failure is on screen and the screen does not say its kind itself. */
export function useOutputKinds(call:Call,workspaceId:string,needed:boolean):Record<string,string>{
  const [kinds,setKinds]=useState<Record<string,string>>({});
  useEffect(()=>{if(!needed)return;let current=true;
    void call<Catalogue>(workspacePath(workspaceId,"catalogue")).then(list=>{if(current)setKinds(Object.fromEntries(list.map(m=>[m.id,m.outputs?.[0]?.type??""])));}).catch(()=>{/* the title then says "result" */});
    return()=>{current=false;};},[call,workspaceId,needed]);
  return kinds;
}

/** The person's yes to a paid repeat, given in the dialog for that one press. */
export type RetryConsent={cloudCredits:true};
/** The same run once more. The server repeats its stored record (server/retry-run.ts): a second press, another tab or a
 *  lost answer give the same new run, which takes the failed one's place. Refused with status 422 where it cannot be
 *  repeated exactly; the screen then opens its tool filled in. A paid run without `consent` is not made: status 428
 *  carries the sentence to confirm. `draftAgain`: the kept draft is gone, so it is made again first. A chat material
 *  drop's recipe goes with the new run, so its result is stitched back as the first one's would have been. */
export async function retryRun(call:Call,workspaceId:string,runId:string,consent?:RetryConsent){
  const stitch=holdsDrop(workspaceId,runId);
  const made=await call<Run&{draftAgain?:boolean}>(workspacePath(workspaceId,`runs/${encodeURIComponent(runId)}/retry`),"POST",{...(consent?{consent}:{}),...(stitch?{stitch}:{})})
    .catch(async error=>{
      if(!(error instanceof ApiError)||error.message!==COMFY_OFF)throw error;
      /* The way on goes with the refusal: a ComfyUI this computer can start, as a tool's own button would (gap-fix.ts). */
      const workers=await call<Worker[]>(workspacePath(workspaceId,"workers")).catch(()=>[]);
      const off=Array.isArray(workers)?workers.find(worker=>worker.enabled&&worker.can_start&&!worker.inventory?.online):undefined;
      throw off?Object.assign(error,{startComfy:(onComingUp?:()=>void)=>startComfy(call,workspaceId,off.id,undefined,undefined,onComingUp)}):error;
    });
  if(stitch)moveDrop(call,workspaceId,runId,made.id);
  return made;
}

/** What a press of Try again came to: nothing (it started), a sentence to confirm, a run that cannot be repeated, or a
 *  refusal to read now and press again later. Anything else is thrown to the button that was pressed. */
type Start=(onComingUp?:()=>void)=>Promise<void>;
export async function pressRetry(onRetry:(consent?:RetryConsent)=>unknown,consent?:RetryConsent):Promise<{ask?:string;refused?:string;said?:string;start?:Start}>{
  try{await (consent?onRetry(consent):onRetry());return{};}
  catch(error){
    if(error instanceof ApiError){
      /* A screen that does not pass the consent on would be asked again for ever: then it is a failure. */
      if(error.status===428&&!consent)return{ask:error.message};
      if(error.status===422){const start=(error as ApiError&{startComfy?:Start}).startComfy;return{refused:error.message,...(start?{start}:{})};}
      /* A free render used up, or the last try still stopping: said as it is, pressed again later. */
      if(error.status===429||error.status===409)return{said:error.message};
    }
    throw error;
  }
}

/** The one action under a failure: Try again; after a refusal the reason, and the tool where the screen can open it. A
 *  paid run is confirmed first, in `dialog`, which the caller draws. */
export function useRetry(onRetry?:(consent?:RetryConsent)=>unknown,onOpen?:()=>void,/** Which run, where one place shows a changing run: a reason never carries over to the next. */of=""){
  const [answer,setAnswer]=useState<{of:string;ask?:string;refused?:string;said?:string;start?:Start}>(),mine=answer?.of===of?answer:undefined;
  const [sending,setSending]=useState(false),[failure,setFailure]=useState(""),gate=useRef(false);
  const again=async()=>{setAnswer(undefined);setFailure("");setAnswer({of,...await pressRetry(onRetry!)});};
  const confirm=async()=>{
    if(gate.current)return;gate.current=true;setSending(true);setFailure("");
    try{const next=await pressRetry(onRetry!,{cloudCredits:true});setAnswer({of,...next});}
    catch(error){setFailure(plainProblem((error as Error).message).text);}
    finally{gate.current=false;setSending(false);}
  };
  const blocked=mine?.refused,start=mine?.start;
  /* ComfyUI off: starting it is the way on, then the run is tried again. Its tool could not run it either. */
  const startAndRetry=start&&{label:"Start ComfyUI",failed:"ComfyUI did not start.",onClick:async()=>{
    try{await start(()=>setAnswer({of,said:COMING_UP,start}));}catch(error){if(error instanceof ComingUp)return;throw error;}
    await again();
  }};
  return {blocked,said:mine?.said,action:startAndRetry??(blocked&&blocked!==COMFY_OFF&&onOpen?{label:"Open the tool",onClick:onOpen}:onRetry?{label:"Try again",onClick:again,failed:"It could not be started again."}:undefined),
    dialog:mine?.ask?<ConfirmDialog open title="Render again with your credits?" text={mine.ask} confirmLabel="Use credits and render" failedTitle="The render was not started" error={failure||undefined} busy={sending} onCancel={()=>{setAnswer(undefined);setFailure("");}} onConfirm={()=>void confirm()}/>:null};
}

/** The picture the run started from, to stand dimly behind its failure. */
export function startPictureId(run:Run):string|undefined{
  const inputs=run.invocation?.inputs??{};
  const port=["start_image","source_image","image"].find(name=>inputs[name])??Object.keys(inputs).find(name=>/image|picture/i.test(name)&&inputs[name]);
  return port?inputs[port]:undefined;
}

export function FailedRunTile({run,kind,picture,onRetry,onOpen,onSmaller,onRemove,removeFailed}:{run:Run;kind?:string;picture?:string;/** A returned promise keeps the button busy; a rejection says it did not start. Pass `consent` on to retryRun. */onRetry?:(consent?:RetryConsent)=>unknown;/** Opens the tool filled in, where the run cannot be repeated exactly. */onOpen?:()=>void;/** Opens the tool with smaller settings, for a full graphics card. */onSmaller?:()=>void;onRemove?:()=>void;removeFailed?:boolean}){
  const problem=runFailure(run),{blocked,said,action,dialog}=useRetry(onRetry,onOpen);
  if(!problem)return null;
  return <div className="cf-run-failed" data-kind={kind}><ProblemCard size="tile" title={failedTitle(kind)} picture={picture}
    text={removeFailed?"It was not removed. Press X to try again.":blocked||said?plainProblem(blocked??said!).text:problem.text} details={run.error?shortPaths(run.error):undefined}
    action={onSmaller?{label:"Try again smaller",onClick:onSmaller}:action}
    onDismiss={onRemove} dismissLabel="Remove"/>{dialog}</div>;
}
