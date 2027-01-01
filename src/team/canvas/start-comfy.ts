/** "Start ComfyUI" from where the person is (a canvas block, the chat): start the worker, then ask until it answers. */
import {useEffect,useMemo,useState} from "react";
import {workspacePath,type Call,type Worker} from "../api";

/** Said on `window` when a ComfyUI answers again, so the app reads its workers and models at once. */
export const WORKERS_CHANGED="cf-workers-changed";
export const workersChanged=()=>{globalThis.dispatchEvent?.(new Event(WORKERS_CHANGED));};

export async function startComfy(call:Call,workspaceId:string,workerId:string,wait=()=>new Promise<void>(resolve=>setTimeout(resolve,4000)),tries=45){
  await call(workspacePath(workspaceId,`workers/${workerId}/start`),"POST");
  for(let count=0;count<tries;count++){
    await wait();
    const found=await call<{inventory:{online?:boolean}}>(workspacePath(workspaceId,`workers/${workerId}/probe`),"POST").catch(()=>null);
    if(found?.inventory.online){workersChanged();return;}
  }
  throw new Error("ComfyUI did not come up. Check it on that computer, then try again.");
}

/** How long a fresh answer stands in for the app's worker list, which is read again every minute. */
const FRESH_MS=70_000;

/** One start at a time; a failure is kept in `failed` until the next try. `check` only asks a ComfyUI it cannot start.
 *  `workers` is the app's list with the one that just answered already in it. */
export function useStartComfy(call:Call,workspaceId:string,given:Worker[]){
  const [starting,setStarting]=useState(""),[failed,setFailed]=useState(""),[answered,setAnswered]=useState<Worker[]>([]);
  useEffect(()=>{if(!answered.length)return;const timer=setTimeout(()=>setAnswered([]),FRESH_MS);return()=>clearTimeout(timer);},[answered]);
  const workers=useMemo(()=>answered.length?given.map(worker=>answered.find(fresh=>fresh.id===worker.id)??worker):given,[given,answered]);
  const run=async(workerId:string,action:()=>Promise<unknown>)=>{
    if(starting)return;setStarting(workerId);setFailed("");
    try{await action();const list=await call<Worker[]>(workspacePath(workspaceId,"workers"));setAnswered(list.filter(worker=>worker.id===workerId));}
    catch(e){setFailed((e as Error).message);}finally{setStarting("");}
  };
  return {starting,failed,workers,
    start:(workerId:string)=>run(workerId,()=>startComfy(call,workspaceId,workerId)),
    check:(workerId:string)=>run(workerId,async()=>{await call(workspacePath(workspaceId,`workers/${workerId}/probe`),"POST");workersChanged();})};
}
