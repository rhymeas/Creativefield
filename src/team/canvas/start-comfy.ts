/** "Start ComfyUI" from where the person is (a canvas block, the chat): start the worker, then ask until it answers. */
import {useEffect,useMemo,useState} from "react";
import {workspacePath,type Call,type Worker} from "../api";

/** Said on `window` when a ComfyUI answers again, so the app reads its workers and models at once. */
export const WORKERS_CHANGED="cf-workers-changed";
export const workersChanged=()=>{globalThis.dispatchEvent?.(new Event(WORKERS_CHANGED));};

/** Said when Start launched nothing, because an earlier start is still coming up (server/worker-revive.ts). */
export const COMING_UP="ComfyUI was already started a moment ago and is still coming up.";
/** It has not answered by the end of the wait, and no new launch was made: not a failed start. */
export class ComingUp extends Error{constructor(){super(COMING_UP);}}

/** The one request that starts a ComfyUI. True when nothing was launched because an earlier start is still coming up. */
export async function askStart(call:Call,workspaceId:string,workerId:string){
  const answer=await call<{state?:string}|undefined>(workspacePath(workspaceId,`workers/${workerId}/start`),"POST");
  return answer?.state==="already_starting";
}

/** `onComingUp` is told at once; the wait for the answer goes on. */
export async function startComfy(call:Call,workspaceId:string,workerId:string,wait=()=>new Promise<void>(resolve=>setTimeout(resolve,4000)),tries=45,onComingUp?:()=>void){
  const comingUp=await askStart(call,workspaceId,workerId);
  if(comingUp)onComingUp?.();
  for(let count=0;count<tries;count++){
    await wait();
    const found=await call<{inventory:{online?:boolean}}>(workspacePath(workspaceId,`workers/${workerId}/probe`),"POST").catch(()=>null);
    if(found?.inventory.online){workersChanged();return;}
  }
  throw comingUp?new ComingUp():new Error("ComfyUI did not come up. Check it on that computer, then try again.");
}

/** Whose start is still coming up once a try has ended: nobody's after ComfyUI answered or the try failed for another
 *  reason, so a later outage is never described as a start. */
export const stillComingUp=(workerId:string,error:unknown)=>error instanceof ComingUp?workerId:"";

/** How long a fresh answer stands in for the app's worker list, which is read again every minute. */
const FRESH_MS=70_000;

/** One start at a time; a failure is kept in `failed` until the next try. `said` stands while an earlier start is still
 *  coming up. `check` only asks a ComfyUI it cannot start.
 *  `workers` is the app's list with the one that just answered already in it. */
export function useStartComfy(call:Call,workspaceId:string,given:Worker[]){
  const [starting,setStarting]=useState(""),[failed,setFailed]=useState(""),[answered,setAnswered]=useState<Worker[]>([]);
  useEffect(()=>{if(!answered.length)return;const timer=setTimeout(()=>setAnswered([]),FRESH_MS);return()=>clearTimeout(timer);},[answered]);
  const [comingUp,setComingUp]=useState("");
  const workers=useMemo(()=>answered.length?given.map(worker=>answered.find(fresh=>fresh.id===worker.id)??worker):given,[given,answered]);
  const run=async(workerId:string,action:()=>Promise<unknown>)=>{
    if(starting)return;setStarting(workerId);setFailed("");setComingUp("");
    try{await action();setComingUp(stillComingUp(workerId,null));const list=await call<Worker[]>(workspacePath(workspaceId,"workers"));setAnswered(list.filter(worker=>worker.id===workerId));}
    catch(e){setComingUp(stillComingUp(workerId,e));if(!(e instanceof ComingUp))setFailed((e as Error).message);}finally{setStarting("");}
  };
  const said=comingUp&&!workers.find(worker=>worker.id===comingUp)?.inventory?.online?COMING_UP:"";
  return {starting,failed,said,workers,
    start:(workerId:string)=>run(workerId,()=>startComfy(call,workspaceId,workerId,undefined,undefined,()=>setComingUp(workerId))),
    check:(workerId:string)=>run(workerId,async()=>{await call(workspacePath(workspaceId,`workers/${workerId}/probe`),"POST");workersChanged();})};
}
