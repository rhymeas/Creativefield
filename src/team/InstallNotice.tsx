import {useEffect,useRef,useState} from "react";
import {Button,Notice,StatusText} from "../ds";
import {PermissionNotice,type ModelPermissionNeed} from "./ModelPermission";
import {workspacePath,type Call} from "./api";
import {diskFull,diskShort} from "./install-words";
import {plainProblem} from "./problems";
import {toolName} from "./tool-gap";

/** The server's install job (server/model-install.ts). */
export type InstallJob={capabilityId:string;workerId:string;title:string;state:"installing"|"restart"|"restarting"|"done"|"failed"|"stopped";error?:string;
  items:{kind:"model"|"node";name:string;bytes:number;done:number;state:"queued"|"working"|"done"|"failed";error?:string}[];
  /** Bytes per second over the last 10 s, while known. */
  rate?:number;
  /** Tools that download after this one. */
  after?:number;
  /** Installs that wait for this one, then start by themselves. */
  waiting?:{capabilityId:string;workerId:string;title?:string}[];
  /** Earlier jobs that still need the person, kept while others download. */
  earlier?:InstallJob[];
  /** Failed because its ComfyUI was removed. */
  gone?:boolean;
  /** The files are there; smaller copies are being made for this computer. */
  preparing?:boolean;
  /** The model's maker asks for a free sign-in first (ModelPermission.tsx). */
  permission?:ModelPermissionNeed};

/** The install job when it needs the person: restarting, stopped or failed, each with its one way out. A running
    download is not a problem: it is a job in the Jobs menu (JobQueueIndicator, with Stop) and a line on the tool's
    Generate footer (install-words.ts). Only a failure is amber; restarting and stopped are calm. */
export function InstallNotice({inline,quiet,brand,job,onRetry,onCheck,call,workspaceId,failure,nextStarted}:{/** At the tool's Generate instead of the problem bar, which is closed in the Jobs menu. */inline?:boolean;/** Listed in Jobs without its own card: the open tool says it already. */quiet?:boolean;/** Its button stands in Generate's place. */brand?:boolean;job:InstallJob;call:Call;workspaceId:string;onStop?:()=>void;/** Both may answer with a promise: the button is busy until it settles. */onRetry:()=>unknown;onCheck:()=>unknown;/** Why the last press on this notice did not work. */failure?:string;/** Another install runs since this one was stopped. */nextStarted?:boolean}){
  /* A full disk says how much is missing and where: the plan knows what is still to fetch and the drive. */
  const [room,setRoom]=useState<string>(),full=job.state==="failed"&&diskFull(job.error);
  useEffect(()=>{
    setRoom(undefined);
    if(!full)return;
    let live=true;
    void call<Parameters<typeof diskShort>[0]>(workspacePath(workspaceId,`install/plan?capabilityId=${encodeURIComponent(job.capabilityId)}&workerId=${job.workerId}`),"GET").then(plan=>{if(live)setRoom(diskShort(plan));},()=>{/* The server's own sentence stays. */});
    return()=>{live=false;};
  },[full,job.capabilityId,job.workerId,workspaceId]);
  /* One press, one request: the button says what runs, and a check that changed nothing says so. */
  const [sending,setSending]=useState(""),[checked,setChecked]=useState(""),running=useRef(false),entry=`${job.capabilityId}:${job.workerId}`;
  const way=(label:string,during:string,onClick:()=>unknown)=>{
    const run=async()=>{
      if(running.current)return;
      running.current=true;setSending(during);setChecked("");
      try{await onClick();setChecked(entry);}finally{running.current=false;setSending("");}
    };
    const said=failure||(job.state==="restart"&&checked===entry?"ComfyUI has not restarted yet.":"");
    return <><Button data-once variant={brand?"brand":"secondary"} disabled={!!sending} onClick={()=>void run()}>{sending||label}</Button>{!sending&&said&&<StatusText tone="warn">{said}</StatusText>}</>;
  };
  /* Calm states stay in place beside a tool; elsewhere they are listed with the app's other problems without amber. */
  const calm=inline?"info":"working";
  if(job.state==="installing")return null;
  if(job.state==="restarting")return <Notice inline={inline} tone="working" consequence priority={35} title="Restarting ComfyUI">The new add-ons load when ComfyUI is back. This takes about a minute.</Notice>;
  if(job.state==="restart")return <Notice inline={inline} tone={calm} consequence priority={35} title="Restart ComfyUI to finish" actions={way("Check again","Checking…",onCheck)}>{job.error?plainProblem(job.error).text:"Close the ComfyUI window and start it again so it loads the new add-ons."}</Notice>;
  if(job.state==="stopped")return <Notice inline={inline} tone={calm} consequence priority={35} title="Install stopped" actions={way("Continue","Starting…",onRetry)}>Downloaded parts are kept, so it continues where it stopped.{nextStarted?" The next waiting install has started by itself.":""}</Notice>;
  if(job.permission)return <><PermissionNotice inline={inline} need={job.permission} call={call} workspaceId={workspaceId} onSaved={onRetry}/>{failure&&<StatusText tone="warn">{failure}</StatusText>}</>;
  const name=toolName(job),details=[...job.items.filter(item=>item.error).map(item=>`${item.name}: ${item.error}`),job.error??""].filter(Boolean).join("\n");
  return <Notice inline={inline} quiet={quiet} consequence priority={35} title={`${name.charAt(0).toUpperCase()}${name.slice(1)} was not installed`} actions={way("Try again","Starting…",onRetry)} details={details||undefined}>{room?`${room} Free it up, then try again.`:job.error?plainProblem(job.error).text:"Something went wrong while installing."} Downloaded parts are kept.</Notice>;
}
