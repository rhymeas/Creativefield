// Film Studio before its editor answers: one sentence and one way on. The server says where it stands
// (server/film-studio-install.ts); this asks again every few seconds, so the studio opens by itself when it is there.
import {useCallback,useEffect,useRef,useState} from "react";
import {Button,EmptyState,ShimmerText} from "../ds";
import {workspacePath,type Call,type Worker} from "../team/api";
import {removeWaiting} from "../team/InstallProgress";
import {press} from "../team/install-words";
import {COMING_UP,ComingUp,startComfy} from "../team/canvas/start-comfy";
import {plainProblem} from "../team/problems";
import {showSetup} from "../team/setup-running";
import {useSetupLine} from "../team/use-setup-running";
import {ProblemCard} from "../ds/problem-card";

export type FilmStudioStatus={/** `unread`: the app could not say where the studio stands (this screen's own state, never the server's). */state:"unread"|"no-comfy"|"offline"|"missing"|"installing"|"update"|"restart"|"ready";worker?:{id:string;name:string;origin:string};canInstall:boolean;restarting?:boolean;/** The restart waits for the person's running picture or video. */held?:boolean;waiting?:boolean;reason?:string;/** This computer's card cannot run the film model, and why. */cardNote?:string};
const ASK_AGAIN_MS=3000;
/** "Opening" is not endless: after this long without an answer the screen says so and offers Try again. */
export const OPEN_LIMIT_MS=12_000;

/** Where the Film Studio stands, asked until it is ready. `opened` counts up each time it becomes ready: the key of
 *  the editor's frame, so a frame that showed an error is loaded again. `recheck` starts asking again. */
export function useFilmStudio(call:Call,workspaceId:string){
  const [status,setStatus]=useState<FilmStudioStatus>();
  const [opened,setOpened]=useState(0);
  const [asking,setAsking]=useState(0);
  /* "Not now" on the update offer: the editor that answers is used as it is for this visit. */
  const [asItIs,setAsItIs]=useState(false);
  useEffect(()=>{
    let live=true,timer:number|undefined,why="";
    const limit=window.setTimeout(()=>{if(live)setStatus(current=>current??{state:"unread",canInstall:false,reason:why||"Film Studio did not answer in time."});},OPEN_LIMIT_MS);
    const ask=async()=>{
      const next=await call<FilmStudioStatus>(workspacePath(workspaceId,"film-studio"),"GET").catch(cause=>{why=(cause as Error).message;return undefined;});
      if(!live)return;
      if(next)setStatus(next);
      if(next?.state==="ready"){setOpened(count=>count+1);return;}
      if(asItIs&&(next?.state==="update"||next?.state==="restart"))return;
      timer=window.setTimeout(()=>void ask(),ASK_AGAIN_MS);
    };
    void ask();
    return()=>{live=false;window.clearTimeout(timer);window.clearTimeout(limit);};
  },[call,workspaceId,asking,asItIs]);
  const recheck=useCallback(()=>{setStatus(undefined);setAsking(count=>count+1);},[]);
  const notNow=useCallback(()=>setAsItIs(true),[]);
  return {status:asItIs&&(status?.state==="update"||status?.state==="restart")?{...status,state:"ready" as const}:status,setStatus,opened,recheck,notNow};
}

/** The words for each state; the button's word when there is something to press. */
export function setupWords(status:FilmStudioStatus,canStart:boolean):{title:string;text:string;action?:"Install"|"Update Film Studio"|"Try again"|"Start ComfyUI"|"Set up CreativeField"}{
  if(status.state==="unread")return {title:"Film Studio did not open",text:plainProblem(status.reason??"").text,action:"Try again"};
  if(status.state==="no-comfy")return {title:"Set up CreativeField",text:"Set up CreativeField once, then it makes pictures and videos on this computer. Film Studio opens here afterwards.",action:"Set up CreativeField"};
  if(status.state==="offline")return {title:"ComfyUI is not running",text:canStart?"Film Studio works inside ComfyUI. Start it to go on.":"Film Studio works inside ComfyUI. Start ComfyUI; this page goes on by itself.",...(canStart?{action:"Start ComfyUI" as const}:{})};
  if(status.state==="update")return {title:status.reason?"Film Studio was not updated":"Film Studio has an update",text:status.reason??"Your Film Studio is older than this app. The update takes a few minutes, ComfyUI restarts once at the end, and your projects stay. A copy of the one you have now is kept beside it in ComfyUI's add-on folder.",action:"Update Film Studio"};
  if(status.state==="restart")return {title:"Restart ComfyUI to finish the update",text:status.reason??"Close ComfyUI's window and start it again to load the new nodes.",action:"Try again"};
  if(!status.canInstall)return {title:"Film Studio is not installed yet",text:"Open CreativeField on the computer that runs ComfyUI and press Install in Film Studio."};
  if(status.reason)return {title:"Film Studio was not installed",text:status.reason,action:"Try again"};
  return {title:"Film Studio is not installed yet",text:`Install adds its timeline editor to your ComfyUI. It takes a few minutes, and ComfyUI restarts once at the end.${status.cardNote?` It cannot make clips on this computer: ${status.cardNote}`:""}`,action:"Install"};
}

export function FilmStudioSetup({call,workspaceId,status,onStatus,onClassic,onConnect,onNotNow}:{call:Call;workspaceId:string;status?:FilmStudioStatus;onStatus:(status:FilmStudioStatus)=>void;/** The older studio that needs no editor. */onClassic:()=>void;/** Opens the editor as it is instead of updating. */onNotNow?:()=>void;/** Opens the place that connects ComfyUI; Models without it. */onConnect?:()=>void}){
  const [canStart,setCanStart]=useState(false);
  const setup=useSetupLine();
  const [busy,setBusy]=useState(false);
  /* The last press that did not work, with its reason. */
  const [failed,setFailed]=useState<{title:string;raw:string}>();
  /* Start launched nothing: an earlier start is still coming up. */
  const [comingUp,setComingUp]=useState(false);
  const alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{setFailed(undefined);setComingUp(false);},[status?.state]);
  const offline=status?.state==="offline"?status.worker?.id:undefined;
  useEffect(()=>{
    if(!offline)return;
    /* A list that cannot be read only leaves Start out; the page goes on by itself. */
    void call<Worker[]>(workspacePath(workspaceId,"workers")).then(workers=>{if(alive.current)setCanStart(!!workers.find(worker=>worker.id===offline)?.can_start);}).catch(()=>undefined);
  },[call,workspaceId,offline]);
  if(!status)return <EmptyState stage plain title="Film Studio" action={<ShimmerText>Opening</ShimmerText>}/>;
  if(status.state==="ready")return null;
  const classic=<>{(status.state==="update"||status.state==="restart")&&<Button variant="ghost" onClick={onNotNow}>Not now</Button>}<Button variant="ghost" onClick={onClassic}>Use classic studio</Button></>;
  /* During the first setup nobody is asked to connect or start anything: the setup brings it. */
  if(setup&&status.state!=="installing")return <EmptyState stage plain title="CreativeField is being set up" text="Film Studio opens here once setup is done."
    action={<><Button variant="primary" onClick={showSetup}>See setup progress</Button>{classic}</>}/>;
  const read=async()=>onStatus(await call<FilmStudioStatus>(workspacePath(workspaceId,"film-studio"),"GET"));
  const remove=async()=>{
    setFailed(undefined);
    const raw=await press(async()=>{await removeWaiting(call,workspaceId,{capabilityId:"film-studio",workerId:status.worker!.id});await read();});
    if(raw)setFailed({title:"The waiting install was not removed",raw});
  };
  if(status.state==="installing"){
    if(failed)return <ProblemCard size="page" title={failed.title} text={plainProblem(failed.raw).text} details={failed.raw} action={{label:"Try again",onClick:remove}} actions={classic}/>;
    return <EmptyState stage plain title="Installing Film Studio" text="It opens here by itself when it is done. You can go on working elsewhere."
      action={<><ShimmerText>{status.waiting?"Waiting its turn, then installs by itself":status.held?"Waiting for your running picture or video to finish":status.restarting?"Restarting ComfyUI":"Adding the timeline editor"}</ShimmerText>{status.waiting&&<><Button variant="ghost" onClick={()=>void remove()}>Remove</Button>{classic}</>}</>}/>;
  }
  const words=setupWords(status,canStart);
  const act=async()=>{
    if(status.state==="no-comfy"){if(onConnect)onConnect();else location.hash="catalogue";return;}
    setBusy(true);setFailed(undefined);setComingUp(false);
    try{
      if(status.state==="unread")await read();
      else if(status.state==="offline"){await startComfy(call,workspaceId,status.worker!.id,undefined,undefined,()=>{if(alive.current)setComingUp(true);});await read();}
      else onStatus(await call<FilmStudioStatus>(workspacePath(workspaceId,"film-studio/install"),"POST"));
    }catch(cause){if(alive.current&&!(cause instanceof ComingUp))setFailed({title:status.state==="offline"?"ComfyUI did not start":status.state==="unread"?"Film Studio did not open":status.state==="update"||status.state==="restart"?"Film Studio was not updated":"Film Studio was not installed",raw:(cause as Error).message});}
    finally{if(alive.current)setBusy(false);}
  };
  const broken=failed??(status.state==="unread"||(status.state==="missing"||status.state==="update"||status.state==="restart")&&status.reason?{title:words.title,raw:status.reason??""}:undefined);
  if(broken&&words.action)return <ProblemCard size="page" tone={status.state==="restart"&&!failed?"needs":"failed"} title={broken.title} text={plainProblem(broken.raw).text} details={broken.raw}
    action={{label:words.action==="Install"?"Try again":words.action,onClick:act,busy}} actions={classic}/>;
  return <EmptyState stage plain title={comingUp?"ComfyUI is starting":words.title} text={comingUp?COMING_UP:words.text}
    action={busy?<ShimmerText>{status.state==="offline"?"Starting ComfyUI":"Starting the install"}</ShimmerText>:<>{words.action&&<Button variant="primary" onClick={()=>void act()}>{words.action}</Button>}{classic}</>}/>;
}
