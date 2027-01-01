/** "Start ComfyUI" from where the person is (a canvas block, the chat): start the worker, then ask until it answers. */
import {useEffect,useMemo,useRef,useState} from "react";
import {workspacePath,type Call,type Worker} from "../api";
import {plainProblem} from "../problems";

/** Said on `window` when a ComfyUI answers again, so the app reads its workers and models at once. */
export const WORKERS_CHANGED="cf-workers-changed";
export const workersChanged=()=>{globalThis.dispatchEvent?.(new Event(WORKERS_CHANGED));};

/** Said when Start launched nothing, because an earlier start is still coming up (server/worker-revive.ts). */
export const COMING_UP="ComfyUI was already started a moment ago and is still coming up.";
const DID_NOT_COME_UP="ComfyUI did not come up. Check it on that computer, then try again.";
/** It has not answered by the end of the wait, and no new launch was made: not a failed start. */
export class ComingUp extends Error{constructor(){super(COMING_UP);}}

/** The one request that starts a ComfyUI. `being_started`: CreativeField tracks this launch. */
const sendStart=(call:Call,workspaceId:string,workerId:string)=>call<{state?:string;being_started?:boolean}|undefined>(workspacePath(workspaceId,`workers/${workerId}/start`),"POST");
/** True when nothing was launched because an earlier start is still coming up. */
export async function askStart(call:Call,workspaceId:string,workerId:string){
  return (await sendStart(call,workspaceId,workerId))?.state==="already_starting";
}

/** `onComingUp` is told at once; the wait for the answer goes on. It ends early when CreativeField counted the ComfyUI
 *  as being started and no longer does (a failed start script, a process that ended): not on a start it never counted. */
export async function startComfy(call:Call,workspaceId:string,workerId:string,wait=()=>new Promise<void>(resolve=>setTimeout(resolve,4000)),tries=45,onComingUp?:()=>void){
  const answer=await sendStart(call,workspaceId,workerId),comingUp=answer?.state==="already_starting";
  if(comingUp)onComingUp?.();
  let counted=!!answer?.being_started;
  for(let count=0;count<tries;count++){
    await wait();
    const found=await call<{being_started?:boolean;inventory:{online?:boolean;probeFailures?:number}}>(workspacePath(workspaceId,`workers/${workerId}/probe`),"POST").catch(()=>null);
    /* A first failed probe still reads online (server/workers.ts): only a real answer ends the start. */
    if(found?.inventory.online&&!found.inventory.probeFailures){workersChanged();return;}
    if(found?.being_started)counted=true;
    else if(found&&counted)throw new Error(DID_NOT_COME_UP);
  }
  throw comingUp?new ComingUp():new Error(DID_NOT_COME_UP);
}

/** Whose start is still coming up once a try has ended: nobody's after ComfyUI answered or the try failed for another
 *  reason, so a later outage is never described as a start. */
export const stillComingUp=(workerId:string,error:unknown)=>error instanceof ComingUp?workerId:"";

/** One ComfyUI's own start: under way, why it failed, or the sentence about an earlier one still coming up. */
export type StartTry={starting:boolean;failed:string;said:string};
const NO_TRY={busy:false,failed:"",comingUp:false};

/** What a screen that is closed while ComfyUI is off says about a start, and the button that goes with it (none while
 *  there is nothing to press). Undefined when there is nothing to say: ComfyUI answers, or nobody is starting it.
 *  `opens` is the screen's own sentence for what happens once it answers. */
export function startView(worker:Worker|undefined,starter:{of:(workerId:string)=>StartTry},opens:string):
  {title:string;text:string;button:""|"Start ComfyUI"|"Starting…"}|undefined{
  if(!worker)return;
  const title="ComfyUI is starting",mine=starter.of(worker.id);
  /* Before the online check: the list may still say online for a ComfyUI that just died. */
  if(mine.starting)return {title,text:mine.said||opens,button:"Starting…"};
  if(worker.inventory?.online)return;
  if(worker.being_started)return {title,text:opens,button:""};
  if(mine.failed)return {title:"ComfyUI did not start",text:plainProblem(mine.failed).text,button:"Start ComfyUI"};
  if(mine.said)return {title,text:mine.said,button:"Start ComfyUI"};
}

/** How long a fresh answer stands in for the app's worker list, which is read again every minute. */
const FRESH_MS=70_000;

/** One start at a time for each ComfyUI, as the server decides (server/local-comfy-start.ts); a failure is kept until
 *  that one's next try. `said` stands while an earlier start is still coming up. `of` tells one ComfyUI's state;
 *  `starting`, `failed` and `said` are those of the one pressed last. `check` only asks a ComfyUI it cannot start.
 *  `workers` is the app's list with the ones that just answered already in it. */
export function useStartComfy(call:Call,workspaceId:string,given:Worker[]){
  const [tries,setTries]=useState<Record<string,typeof NO_TRY>>({}),[last,setLast]=useState(""),[answered,setAnswered]=useState<Worker[]>([]);
  const running=useRef(new Set<string>());
  useEffect(()=>{if(!answered.length)return;const timer=setTimeout(()=>setAnswered([]),FRESH_MS);return()=>clearTimeout(timer);},[answered]);
  const workers=useMemo(()=>answered.length?given.map(worker=>answered.find(fresh=>fresh.id===worker.id)??worker):given,[given,answered]);
  const note=(workerId:string,change:Partial<typeof NO_TRY>)=>setTries(old=>({...old,[workerId]:{...(old[workerId]??NO_TRY),...change}}));
  const run=async(workerId:string,action:()=>Promise<unknown>)=>{
    if(running.current.has(workerId))return;running.current.add(workerId);setLast(workerId);
    const setComingUp=(who:string)=>note(workerId,{comingUp:!!who});
    const readAgain=async()=>{const list=await call<Worker[]>(workspacePath(workspaceId,"workers"));setAnswered(old=>[...old.filter(worker=>worker.id!==workerId),...list.filter(worker=>worker.id===workerId)]);};
    note(workerId,{...NO_TRY,busy:true});
    try{await action();setComingUp(stillComingUp(workerId,null));await readAgain();}
    /* The list is read again after a failure too: an older one may still say it is being started. */
    catch(e){setComingUp(stillComingUp(workerId,e));if(!(e instanceof ComingUp))note(workerId,{failed:(e as Error).message});await readAgain().catch(()=>{});}
    finally{running.current.delete(workerId);note(workerId,{busy:false});}
  };
  const of=(workerId:string):StartTry=>{
    const found=tries[workerId]??NO_TRY;
    return {starting:found.busy,failed:found.failed,said:found.comingUp&&!workers.find(worker=>worker.id===workerId)?.inventory?.online?COMING_UP:""};
  };
  const starting=tries[last]?.busy?last:Object.keys(tries).find(id=>tries[id].busy)??"";
  return {starting,failed:of(last).failed,said:of(last).said,of,workers,
    start:(workerId:string)=>run(workerId,()=>startComfy(call,workspaceId,workerId,undefined,undefined,()=>note(workerId,{comingUp:true}))),
    check:(workerId:string)=>run(workerId,async()=>{await call(workspacePath(workspaceId,`workers/${workerId}/probe`),"POST");workersChanged();})};
}
