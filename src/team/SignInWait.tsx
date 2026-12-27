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

/** Queued work that waits for a Comfy sign-in (server/cloud-key-wait.ts): what to do, on whichever screen is open.
 *  Reading the run is also a request that carries this browser's key, so a key the server forgot goes back by itself
 *  and nothing is asked. Signing in sends the run; no press on it is needed. */
export function SignInWait({workspaceId,call,runIds,onSignIn}:{workspaceId:string;call:Call;runIds:string[];/** The app's own sign-in, where there is one to reach. */onSignIn?:()=>void}){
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
  return <>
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
