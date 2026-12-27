import {useEffect,useState} from "react";
import {Button,Notice} from "../ds";
import {request,workspacePath,type Call} from "./api";
import {CloudSignIn} from "./CloudSignIn";
import {monitorJobQueue} from "./job-queue";

type Wait={onYou:boolean};

/** The words: mine with the way out, somebody else's without their name. */
export function SignInNotice({onYou,onSignIn}:{onYou:boolean;onSignIn:()=>void}){
  return <Notice tone="working" priority={40} title={onYou?"Waiting for your Comfy sign-in":"Waiting for another person"}
    actions={onYou?<Button variant="secondary" onClick={onSignIn}>Sign in to Comfy Cloud</Button>:undefined}>{onYou?"Sign in and it starts by itself.":"It starts by itself once they sign in to Comfy."}</Notice>;
}

/** A short wait stays "Making room" (Jobs, the tile); a longer one says what it needs and what to do. */
export const MEMORY_NOTICE_AFTER_MS=20_000;
/** Always the same words: a closed card stays closed, whatever the numbers do (they are in the run's details,
 *  commit-need.ts). Like a restarting ComfyUI it ends by itself: `consequence`, so a real problem goes first. */
export function MemoryNotice(){
  return <Notice tone="working" consequence priority={30} title="Waiting for free memory">Close a program you don't need, or just wait. It starts by itself.</Notice>;
}

/** Whether some run has waited for memory for a while. */
function useLongMemoryWait(waiting:boolean){
  const [long,setLong]=useState(false);
  useEffect(()=>{
    if(!waiting){setLong(false);return;}
    const timer=setTimeout(()=>setLong(true),MEMORY_NOTICE_AFTER_MS);
    return()=>clearTimeout(timer);
  },[waiting]);
  return waiting&&long;
}

/** Queued work that waits for a Comfy sign-in (server/cloud-key-wait.ts): what to do, on whichever screen is open.
 *  Reading the run is also a request that carries this browser's key, so a key the server forgot goes back by itself
 *  and nothing is asked. Signing in sends the run; no press on it is needed. */
export function SignInWait({workspaceId,call,runIds,memoryIds=[],onSignIn}:{workspaceId:string;call:Call;runIds:string[];/** Runs waiting for free memory: said in the same place. */memoryIds?:string[];/** The app's own sign-in, where there is one to reach. */onSignIn?:()=>void}){
  const [wait,setWait]=useState<Wait>(),[open,setOpen]=useState(false),ids=runIds.join(",");
  useEffect(()=>{
    if(!ids){setWait(undefined);return;}
    let live=true;
    void Promise.all(ids.split(",").map(id=>call<{waiting?:string;waitingOnYou?:boolean}>(workspacePath(workspaceId,`runs/${id}`),"GET").catch(()=>undefined))).then(runs=>{
      if(!live)return;
      const held=runs.filter(run=>run?.waiting==="signin"),mine=held.some(run=>run!.waitingOnYou);
      setWait(held.length?{onYou:mine}:undefined);
    });
    return()=>{live=false;};
  },[ids,workspaceId,call]);
  const memory=useLongMemoryWait(memoryIds.length>0);
  return <>
    {memory&&<MemoryNotice/>}
    {wait&&<SignInNotice {...wait} onSignIn={onSignIn??(()=>setOpen(true))}/>}
    {open&&<CloudSignIn workspaceId={workspaceId} call={call} onClose={()=>setOpen(false)} onSignedIn={()=>{setOpen(false);setWait(undefined);}}/>}
  </>;
}

/** A hosted visitor signed out of Comfy has no Jobs menu (navigation.ts): queued work still says what to do. */
export function SignedOutWait({workspaceId,onSignIn}:{workspaceId:string;onSignIn:()=>void}){
  const [ids,setIds]=useState<string[]>([]);
  useEffect(()=>{
    const feed=monitorJobQueue(workspaceId,next=>setIds(next.runs.filter(run=>run.waiting==="signin").map(run=>run.id)));
    feed.refresh();
    return()=>feed.dispose();
  },[workspaceId]);
  return <SignInWait workspaceId={workspaceId} call={request} runIds={ids} onSignIn={onSignIn}/>;
}
