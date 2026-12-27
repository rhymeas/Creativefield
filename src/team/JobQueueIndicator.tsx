import {useEffect,useRef,useState} from "react";
import {JobQueueMenu} from "../ds";
import {assetUrl,SESSION_RENEWED,workspacePath,type Call,type Worker,type Workspace} from "./api";
import {modelName} from "../capabilities/model-names";
import {runLabel,runWaitLabel} from "./state";
import {InstallNotice,type InstallJob} from "./InstallNotice";
import {SignInWait} from "./SignInWait";
import {removeWaiting,shownAtTool,stopBody,subscribeInstallJob,useToolScreens} from "./InstallProgress";
import {installStatus,press,WAITING_WORDS} from "./install-words";
import {useSetupTimeline} from "./use-setup-running";
import {platform} from "../platform/bridge";
import {emptyJobQueue,monitorJobQueue,jobQueueTitle,type JobQueueSnapshot,type JobQueueRun} from "./job-queue";

/** "started 3 min ago", short and calm. */
function since(iso:string){
  const minutes=Math.max(0,Math.round((Date.now()-new Date(iso).getTime())/60000));
  return minutes<1?"just started":minutes<60?`${minutes} min`:minutes<1440?`${Math.round(minutes/60)} h`:`${Math.round(minutes/1440)} d`;
}
/** One row per install, so "Cancelling…" never carries over to the next one. */
const installRow=(job:InstallJob)=>`install:${job.capabilityId}:${job.workerId}`;

/** Every install that failed and still needs the person, whichever screen is open. */
const failedInstalls=(job?:InstallJob)=>[job,...(job?.earlier??[])].filter((entry):entry is InstallJob=>!!entry&&entry.state==="failed");

/** The install job: streamed over SSE, falling back to 10 s / 2 s visibility-aware polling on error. */
function useInstall(call:Call,workspaceId:string,authorized:boolean){
  const [job,setJob]=useState<InstallJob>();
  useEffect(()=>{
    setJob(undefined);
    if(!authorized)return;
    let live=true,fallback=false,timer:ReturnType<typeof setTimeout>|undefined;
    const poll=async()=>{
      const next=document.visibilityState==="hidden"?undefined:await call<InstallJob|{state:"idle"}>(workspacePath(workspaceId,"install"),"GET").catch(()=>undefined);
      if(!live)return;
      if(next)setJob(next.state==="idle"?undefined:next as InstallJob);
      timer=setTimeout(()=>void poll(),next?.state==="installing"?2000:10_000);
    };
    const unsubscribe=subscribeInstallJob(
      workspaceId,
      next=>{if(!live)return;setJob(next.state==="idle"?undefined:next as InstallJob);},
      ()=>{if(!live||fallback)return;fallback=true;void poll();},
    );
    return()=>{live=false;unsubscribe();if(timer)clearTimeout(timer);};
  },[call,workspaceId,authorized]);
  return job;
}

const preparationState=(state:string)=>state==="pending"||state==="preparing"?runLabel.pending:state==="cancel_requested"?runLabel.cancel_requested:runLabel.queued;
const preparationTitle=(state:string)=>state==="pending"||state==="preparing"?"Preparing pose preview":"Pose preview queued";

export function JobQueueIndicator({workspace,call,authorized,titles,onOpenRun,version=0}:{workspace:Workspace;call:Call;authorized:boolean;titles:Record<string,string>;onOpenRun:(run:JobQueueRun)=>void;version?:number}){
  const [snapshot,setSnapshot]=useState<{workspace:string;data:JobQueueSnapshot}>();
  const monitor=useRef<ReturnType<typeof monitorJobQueue>>();
  useEffect(()=>{
    if(!authorized)return;
    const next=monitorJobQueue(workspace.id,data=>setSnapshot({workspace:workspace.id,data}));
    monitor.current=next;
    const visibility=()=>next.setVisible(document.visibilityState!=="hidden");
    const focus=()=>{if(document.visibilityState!=="hidden")void next.refresh();};
    /* A renewed session: the open stream still runs on the old one and would be turned away, so it starts over. */
    const renewed=()=>{next.setVisible(false);visibility();};
    document.addEventListener("visibilitychange",visibility);window.addEventListener("focus",focus);window.addEventListener(SESSION_RENEWED,renewed);
    visibility();
    return()=>{next.dispose();monitor.current=undefined;document.removeEventListener("visibilitychange",visibility);window.removeEventListener("focus",focus);window.removeEventListener(SESSION_RENEWED,renewed);};
  },[workspace.id,authorized,call]);
  useEffect(()=>{void monitor.current?.refresh();},[version]);
  const install=useInstall(call,workspace.id,authorized),download=install?.state==="installing"?install:undefined;
  /* Said at the install it belongs to. */
  const [failures,setFailures]=useState<Record<string,string>>({});
  useToolScreens();
  const retry=(entry:InstallJob)=>press(async()=>{
    if(entry.capabilityId==="film-studio")return call(workspacePath(workspace.id,"film-studio/install"),"POST");
    /* Its ComfyUI was removed: the one on this computer takes it. */
    const workerId=entry.gone?(await call<Worker[]>(workspacePath(workspace.id,"workers"),"GET")).find(worker=>worker.enabled&&/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(worker.origin))?.id??entry.workerId:entry.workerId;
    return call(workspacePath(workspace.id,"install"),"POST",{capabilityId:entry.capabilityId,workerId});
  }).then(failure=>setFailures(said=>({...said,[installRow(entry)]:failure})));
  const downloading=installStatus(download);
  useEffect(()=>{void platform.busy?.("download",!!download);},[!!download]);
  /* A setup of CreativeField itself shows here too, so it is visible from every screen. */
  const setup=useSetupTimeline();
  const state=authorized&&snapshot?.workspace===workspace.id?snapshot.data:emptyJobQueue;
  const newest=[...state.runs].sort((a,b)=>b.created_at.localeCompare(a.created_at)).slice(0,8);
  const preparations=[...state.preparations].sort((a,b)=>b.created_at.localeCompare(a.created_at)).slice(0,4);
  const items=[
    ...(setup?[{id:"setup",title:"Setting up CreativeField",status:`${setup.percent??0}% · ${setup.headline}`,progress:(setup.percent??0)/100,selectable:false}]:[]),
    /* The one tool download (server/model-install.ts): a running job with its words and Stop, never a problem. */
    ...(!setup&&download&&downloading?[{id:installRow(download),title:download.title,status:downloading.line,progress:downloading.progress,selectable:false,cancellable:true}]:[]),
    ...(setup?[]:install?.waiting??[]).map(entry=>({id:`waiting:${entry.capabilityId}:${entry.workerId}`,title:entry.title??modelName(jobQueueTitle(entry.capabilityId,titles)),status:WAITING_WORDS,selectable:false,cancellable:true})),
    /* "TRELLIS.2 · Take 5" over "Running · 1 min": the short model name (model-names.ts), the job's picture beside it. */
    ...newest.map(run=>({id:run.id,title:[modelName(jobQueueTitle(run.capability_id,titles)),run.take?`Take ${run.take}`:null].filter(Boolean).join(" · "),
      status:`${run.waiting?runWaitLabel[run.waiting]:runLabel[run.state]??runLabel.running} · ${since(run.created_at)}`,detail:run.subject?`“${run.subject}”`:undefined,progress:state.progress[run.id],
      picture:run.picture?assetUrl(workspace.id,run.picture):undefined,cancellable:run.state!=="cancel_requested"})),
    ...preparations.map(preparation=>({id:`pose-${preparation.id}`,title:preparationTitle(preparation.state),status:`${preparationState(preparation.state)} · ${since(preparation.created_at)}`,detail:preparation.source_name?`from ${preparation.source_name}`:undefined,selectable:false})),
  ];
  /* Nothing running, waiting or wrong: no Jobs button (user 2026-12-07; quietWhenEmpty). It stays mounted, because it
     also holds the screen's problems (user 2026-12-09), and comes back with the next job or problem. */
  return <>
    <SignInWait workspaceId={workspace.id} call={call} runIds={state.runs.filter(run=>run.waiting==="signin").map(run=>run.id)} memoryIds={state.runs.filter(run=>run.waiting==="memory").map(run=>run.id)}/>
    {(setup?[]:failedInstalls(install)).map(entry=><InstallNotice key={installRow(entry)} quiet={shownAtTool(entry)} job={entry} call={call} workspaceId={workspace.id} failure={failures[installRow(entry)]} onRetry={()=>retry(entry)} onCheck={()=>retry(entry)}/>)}
    <JobQueueMenu quietWhenEmpty total={state.total+(setup?1:(downloading?1:0)+(install?.waiting?.length??0))} items={items} loading={state.loading} error={state.error} onRefresh={()=>void monitor.current?.refresh()} onSelect={id=>{const run=state.runs.find(item=>item.id===id);if(run)onOpenRun(run);}} onAll={()=>{location.hash="library/runs";}}
    onCancel={async id=>{if(download&&id===installRow(download)){await call(workspacePath(workspace.id,"install/stop"),"POST",stopBody(download));return;}
      const waiting=install?.waiting?.find(entry=>id===`waiting:${entry.capabilityId}:${entry.workerId}`);
      if(waiting){await removeWaiting(call,workspace.id,waiting);return;}
      /* The row of an install that has ended meanwhile: nothing to stop. */
      if(id.startsWith("install:"))return;
      await call(workspacePath(workspace.id,`runs/${encodeURIComponent(id)}/cancel`),"POST",{});await monitor.current?.refresh();}}/>
  </>;
}
