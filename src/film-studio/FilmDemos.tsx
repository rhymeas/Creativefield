// Example films (server/film-demos.ts): finished films to watch, download and open as a project of one's own. Nothing
// shows while the app offers none. The dialog opens by itself once, on an empty project; after that from the editor's
// ... menu (scripts/h3-editor-embed.js).
//
// One card, one action:
//   offered (also after the project was removed)  Download · size
//   waiting        Next in line
//   downloading    the install line with its percent
//   importing      Getting it ready
//   paused, failed InstallNotice: Continue, Try again
//   editor too old Update Film Studio, then Updating Film Studio
//   ready          Open
// A phone or another computer installs nothing (`canInstall` false): Watch, and Open once the project exists.
import {useEffect,useRef,useState,type RefObject} from "react";
import {Button,Dialog,MediaCard,MediaViewer,Meta,StatusText,useToast} from "../ds";
import {workspacePath,type Call,type Project} from "../team/api";
import {FILM_DEMO,type InstallJob} from "../team/install-job";
import {InstallLine,jobFor,retryInstall,useInstallJob,useShownAtTool} from "../team/InstallProgress";
import {InstallNotice} from "../team/InstallNotice";
import {press,toolLine,WAITING_WORDS} from "../team/install-words";
import "./film-studio.css";

/** One entry of GET film-studio/demos. */
export type FilmDemoInfo={id:string;title:string;seconds:number;shots:number;/** The version to watch and its still. */film:string;poster:string;bytes:number;canInstall:boolean;
  state:"offered"|"installing"|"ready";waiting?:boolean;projectId?:string;/** Why the last download did not finish. */reason?:string;
  /** The Film Studio must be updated before it can open this (or is being updated). */update?:boolean;license?:{name:string;url:string}};
export type DemoView={step:"offered"|"waiting"|"importing"|"update"|"updating"}|{step:"downloading";line:string}|{step:"paused"|"failed";job:InstallJob}|{step:"ready";projectId:string};

/** The server's words after Stop (film-demos.ts): after a restart of the app there is no job left to say it. */
const STOPPED="The install was stopped.";

/** Where one example film stands: the running job says it first, then the list. */
export function demoView(demo:FilmDemoInfo,job?:InstallJob):DemoView{
  const capabilityId=FILM_DEMO+demo.id,mine=jobFor(job,capabilityId);
  if(mine?.state==="installing")return mine.preparing?{step:"importing"}:{step:"downloading",line:toolLine(mine)!};
  if(demo.waiting||job?.waiting?.some(entry=>entry.capabilityId===capabilityId))return {step:"waiting"};
  if(demo.state==="ready"&&demo.projectId)return {step:"ready",projectId:demo.projectId};
  if(demo.update)return {step:demo.state==="installing"?"updating":"update"};
  if(mine?.state==="stopped"||mine?.state==="failed")return {step:mine.state==="stopped"?"paused":"failed",job:mine};
  if(demo.state==="installing")return {step:"downloading",line:"Downloading"};
  if(!demo.reason)return {step:"offered"};
  const step=demo.reason===STOPPED?"paused":"failed";
  return {step,job:{capabilityId,workerId:"",title:demo.title,state:step==="paused"?"stopped":"failed",error:demo.reason,items:[]}};
}

/** "190 MB", from 1 GB on "1.2 GB". */
export const demoSize=(bytes:number)=>bytes<1e9?`${Math.round(bytes/1e6)} MB`:`${(bytes/1e9).toFixed(1)} GB`;

type CardProps={demo:FilmDemoInfo;view:DemoView;call:Call;workspaceId:string;/** Why the last press did not work. */failure?:string;
  onWatch:()=>void;onUpdate?:()=>unknown;onDownload:()=>unknown;onRetry:(job:InstallJob)=>unknown;onOpen:(projectId:string)=>unknown};

export function FilmDemoCard({demo,view,call,workspaceId,failure,onWatch,onUpdate,onDownload,onRetry,onOpen}:CardProps){
  const stopped=view.step==="paused"||view.step==="failed"?view.job:undefined;
  /* Said here, so Jobs lists it without a second card. */
  useShownAtTool(demo.canInstall?stopped:undefined);
  const watch=!demo.canInstall&&view.step!=="ready"&&<Button variant="secondary" onClick={onWatch}>Watch</Button>;
  const said=failure&&<StatusText tone="warn">{failure}</StatusText>;
  const action=view.step==="ready"?<><Button variant="primary" onClick={()=>void onOpen(view.projectId)}>Open</Button>{said}</>
    :view.step==="waiting"?<><StatusText tone="active">{WAITING_WORDS}</StatusText>{watch}</>
    :view.step==="downloading"?<><InstallLine line={view.line}/>{watch}</>
    :view.step==="importing"?<><StatusText tone="active">Getting it ready</StatusText>{watch}</>
    :view.step==="updating"?<><StatusText tone="active">Updating Film Studio</StatusText>{watch}</>
    :!demo.canInstall?watch
    :view.step==="update"?<><StatusText tone="warn">{demo.reason??failure}</StatusText><Button variant="primary" onClick={()=>void onUpdate?.()}>Update Film Studio</Button></>
    :stopped?<InstallNotice inline call={call} workspaceId={workspaceId} job={stopped} failure={failure} onRetry={()=>onRetry(stopped)} onCheck={()=>onRetry(stopped)}/>
    :<><Button variant="primary" onClick={()=>void onDownload()}>Download · {demoSize(demo.bytes)}</Button>{said}</>;
  const facts=<Meta parts={[`${Math.round(demo.seconds)} s`,demo.shots===1?"1 shot":`${demo.shots} shots`]}/>;
  const licence=demo.license&&<Meta><a href={demo.license.url} target="_blank" rel="noreferrer">{demo.license.name}</a></Meta>;
  return <MediaCard title={demo.title} meta={<>{facts}{licence}</>}
    media={<img src={demo.poster} alt=""/>} viewLabel={`Watch ${demo.title}`} onView={onWatch} actions={action}/>;
}

type DialogProps={open:boolean;demos:FilmDemoInfo[];job?:InstallJob;call:Call;workspaceId:string;failures?:Record<string,string>;onClose:()=>void;
  onUpdate?:(demo:FilmDemoInfo)=>unknown;onDownload:(demo:FilmDemoInfo)=>unknown;onRetry:(demo:FilmDemoInfo,job:InstallJob)=>unknown;onOpen:(demo:FilmDemoInfo,projectId:string)=>unknown};

export function FilmDemosDialog({open,demos,job,call,workspaceId,failures={},onClose,onUpdate,onDownload,onRetry,onOpen}:DialogProps){
  const [watching,setWatching]=useState<FilmDemoInfo>();
  if(!demos.length)return null;
  return <>
    <Dialog open={open} title="Example films" onClose={onClose}>
      <div className="cf-filmdemos">
        {demos.map(demo=><FilmDemoCard key={demo.id} demo={demo} view={demoView(demo,job)} call={call} workspaceId={workspaceId} failure={failures[demo.id]}
          onWatch={()=>setWatching(demo)} onUpdate={()=>onUpdate?.(demo)} onDownload={()=>onDownload(demo)} onRetry={stopped=>onRetry(demo,stopped)} onOpen={projectId=>onOpen(demo,projectId)}/>)}
      </div>
    </Dialog>
    <MediaViewer open={open&&!!watching} src={watching?.film??""} name={watching?.title??""} mediaType="video" onClose={()=>setWatching(undefined)}/>
  </>;
}

// Closing is remembered in this browser: the dialog opens by itself only once.
const CLOSED_KEY="creativefield.film.demos";
const wasClosed=()=>{try{return localStorage.getItem(CLOSED_KEY)==="closed";}catch{return false;}};
const ASK_AGAIN_MS=4000;

export function FilmDemos({call,workspaceId,empty,frame,onAddProject}:{call:Call;workspaceId:string;/** The open project has no clips; unknown until it is read. */empty?:boolean;
  /** The editor: its ... menu gets "Example films". */frame:RefObject<HTMLIFrameElement>;/** A downloaded example becomes the open project. */onAddProject?:(project:Project)=>void}){
  const [demos,setDemos]=useState<FilmDemoInfo[]>([]);
  const [open,setOpen]=useState(false);
  const [failures,setFailures]=useState<Record<string,string>>({});
  const toast=useToast();
  const offered=demos.length>0;
  const {job}=useInstallJob(call,workspaceId,offered,()=>{});
  const path=workspacePath(workspaceId,"film-studio/demos");
  const read=async()=>{
    const list=await call<FilmDemoInfo[]>(path,"GET").catch(()=>undefined);
    if(Array.isArray(list))setDemos(list);
  };
  /* Asked again when the install job moves on and when the dialog opens: a removed project is offered again. */
  const moved=[job?.capabilityId,job?.state,job?.preparing,job?.waiting?.length].join();
  useEffect(()=>{void read();},[path,moved,open]);
  useEffect(()=>{
    if(!demos.some(demo=>demo.state==="installing"))return;
    const timer=setTimeout(()=>void read(),ASK_AGAIN_MS);
    return()=>clearTimeout(timer);
  },[demos]);

  useEffect(()=>{if(empty&&offered&&!wasClosed())setOpen(true);},[empty,offered]);
  const close=()=>{try{localStorage.setItem(CLOSED_KEY,"closed");}catch{/* closed for this visit only */}setOpen(false);};

  useEffect(()=>{
    const editor=frame.current;
    const say=()=>editor?.contentWindow?.postMessage({type:"creativefield:demos",offered},location.origin);
    const listen=(event:MessageEvent)=>{if(event.origin===location.origin&&event.data?.type==="creativefield:demos-open")setOpen(true);};
    say();
    editor?.addEventListener("load",say);
    addEventListener("message",listen);
    return()=>{editor?.removeEventListener("load",say);removeEventListener("message",listen);};
  },[offered]);

  const note=(demo:FilmDemoInfo,failure:string)=>setFailures(said=>({...said,[demo.id]:failure}));
  const openProject=async(demo:FilmDemoInfo,projectId:string)=>note(demo,await press(async()=>{
    const found=(await call<Project[]>(workspacePath(workspaceId,"projects"),"GET")).find(project=>project.id===projectId);
    if(!found)throw new Error("The project is not in your list yet. Try again.");
    close();
    onAddProject?.(found);
  }));
  /* Downloaded while this screen was up: an open dialog opens it, a closed one says so. */
  const seen=useRef(new Map<string,FilmDemoInfo["state"]>());
  useEffect(()=>{
    for(const demo of demos){
      const before=seen.current.get(demo.id);
      seen.current.set(demo.id,demo.state);
      if(!before||before==="ready"||demo.state!=="ready"||!demo.projectId)continue;
      if(open)void openProject(demo,demo.projectId);
      else toast(`${demo.title} is ready`);
    }
  },[demos]);

  const download=async(demo:FilmDemoInfo)=>note(demo,await press(async()=>setDemos(await call<FilmDemoInfo[]>(`${path}/${demo.id}`,"POST"))));
  const update=async(demo:FilmDemoInfo)=>{note(demo,await press(()=>call(workspacePath(workspaceId,"film-studio/install"),"POST")));await read();};
  const retry=async(demo:FilmDemoInfo,stopped:InstallJob)=>{note(demo,await press(()=>retryInstall(call,workspaceId,stopped)));await read();};
  return <FilmDemosDialog open={open} demos={demos} job={job} call={call} workspaceId={workspaceId} failures={failures} onClose={close}
    onUpdate={update} onDownload={download} onRetry={retry} onOpen={openProject}/>;
}
