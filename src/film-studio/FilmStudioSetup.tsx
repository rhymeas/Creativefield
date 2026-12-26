// Film Studio before its editor answers: one sentence and one way on. The server says where it stands
// (server/film-studio-install.ts); this asks again every few seconds, so the studio opens by itself when it is there.
import {useCallback,useEffect,useRef,useState} from "react";
import {Button,EmptyState,ShimmerText} from "../ds";
import {workspacePath,type Call,type Worker} from "../team/api";

export type FilmStudioStatus={state:"no-comfy"|"offline"|"missing"|"installing"|"ready";worker?:{id:string;name:string;origin:string};canInstall:boolean;restarting?:boolean;reason?:string};
const ASK_AGAIN_MS=3000;

/** Where the Film Studio stands, asked until it is ready. `opened` counts up each time it becomes ready: the key of
 *  the editor's frame, so a frame that showed an error is loaded again. `recheck` starts asking again. */
export function useFilmStudio(call:Call,workspaceId:string){
  const [status,setStatus]=useState<FilmStudioStatus>();
  const [opened,setOpened]=useState(0);
  const [asking,setAsking]=useState(0);
  useEffect(()=>{
    let live=true,timer:number|undefined;
    const ask=async()=>{
      const next=await call<FilmStudioStatus>(workspacePath(workspaceId,"film-studio"),"GET").catch(()=>undefined);
      if(!live)return;
      if(next)setStatus(next);
      if(next?.state==="ready"){setOpened(count=>count+1);return;}
      timer=window.setTimeout(()=>void ask(),ASK_AGAIN_MS);
    };
    void ask();
    return()=>{live=false;window.clearTimeout(timer);};
  },[call,workspaceId,asking]);
  const recheck=useCallback(()=>{setStatus(undefined);setAsking(count=>count+1);},[]);
  return {status,setStatus,opened,recheck};
}

/** The words for each state; the button's word when there is something to press. */
export function setupWords(status:FilmStudioStatus,canStart:boolean):{title:string;text:string;action?:"Install"|"Try again"|"Start ComfyUI"}{
  if(status.state==="no-comfy")return {title:"Film Studio needs ComfyUI",text:"No ComfyUI on this computer is connected yet. Connect it in Settings; Film Studio opens here afterwards."};
  if(status.state==="offline")return {title:"ComfyUI is not running",text:canStart?"Film Studio works inside ComfyUI. Start it to go on.":"Film Studio works inside ComfyUI. Start ComfyUI; this page goes on by itself.",...(canStart?{action:"Start ComfyUI" as const}:{})};
  if(!status.canInstall)return {title:"Film Studio is not installed yet",text:"Open CreativeField on the computer that runs ComfyUI and press Install in Film Studio."};
  if(status.reason)return {title:"Film Studio was not installed",text:status.reason,action:"Try again"};
  return {title:"Film Studio is not installed yet",text:"Install adds its timeline editor to your ComfyUI. It takes a few minutes, and ComfyUI restarts once at the end.",action:"Install"};
}

export function FilmStudioSetup({call,workspaceId,status,onStatus,onClassic}:{call:Call;workspaceId:string;status?:FilmStudioStatus;onStatus:(status:FilmStudioStatus)=>void;/** The older studio that needs no editor. */onClassic:()=>void}){
  const [canStart,setCanStart]=useState(false);
  const [busy,setBusy]=useState(false);
  const [failed,setFailed]=useState("");
  const alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const offline=status?.state==="offline"?status.worker?.id:undefined;
  useEffect(()=>{
    if(!offline)return;
    void call<Worker[]>(workspacePath(workspaceId,"workers")).then(workers=>{if(alive.current)setCanStart(!!workers.find(worker=>worker.id===offline)?.can_start);}).catch(()=>undefined);
  },[call,workspaceId,offline]);
  if(!status)return <EmptyState stage plain title="Film Studio" action={<ShimmerText>Opening</ShimmerText>}/>;
  if(status.state==="ready")return null;
  if(status.state==="installing")return <EmptyState stage plain title="Installing Film Studio" text="It opens here by itself when it is done. You can go on working elsewhere."
    action={<ShimmerText>{status.restarting?"Restarting ComfyUI":"Adding the timeline editor"}</ShimmerText>}/>;
  const words=setupWords(failed?{...status,reason:failed}:status,canStart);
  const act=async()=>{
    setBusy(true);setFailed("");
    try{
      if(status.state==="offline")await call(workspacePath(workspaceId,`workers/${status.worker!.id}/start`),"POST");
      else onStatus(await call<FilmStudioStatus>(workspacePath(workspaceId,"film-studio/install"),"POST"));
    }catch(cause){if(alive.current)setFailed((cause as Error).message);}
    finally{if(alive.current)setBusy(false);}
  };
  return <EmptyState stage plain title={words.title} text={status.state==="offline"&&failed?failed:words.text}
    action={busy?<ShimmerText>{status.state==="offline"?"Starting ComfyUI":"Starting the install"}</ShimmerText>:<>{words.action&&<Button variant="primary" onClick={()=>void act()}>{words.action}</Button>}<Button variant="ghost" onClick={onClassic}>Use classic studio</Button></>}/>;
}
