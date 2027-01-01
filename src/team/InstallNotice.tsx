import {useEffect,useRef,useState} from "react";
import {Button,Notice,StatusText} from "../ds";
import {PermissionNotice} from "./ModelPermission";
import {workspacePath,type Call} from "./api";
import {diskFull,diskShort} from "./install-words";
import {FILM_DEMO,HELD_RESTART} from "./install-job";
import {plainProblem} from "./problems";
import {toolName} from "./tool-gap";
import type {InstallJob} from "./install-job";
export type {InstallJob};

/** The install job when it needs the person: restarting, stopped or failed, each with its one way out. A running
    download is not a problem: it is a job in the Jobs menu (JobQueueIndicator, with Stop) and a line on the tool's
    Generate footer (install-words.ts). Only a failure is amber; restarting and stopped are calm. */
export function InstallNotice({inline,quiet,brand,job,onRetry,onCheck,call,workspaceId,failure}:{/** At the tool's Generate instead of the problem bar, which is closed in the Jobs menu. */inline?:boolean;/** Listed in Jobs without its own card: the open tool says it already. */quiet?:boolean;/** Its button stands in Generate's place. */brand?:boolean;job:InstallJob;call:Call;workspaceId:string;onStop?:()=>void;/** Both may answer with a promise: the button is busy until it settles. */onRetry:()=>unknown;onCheck:()=>unknown;/** Why the last press on this notice did not work. */failure?:string}){
  /* A full disk says how much is missing and where: the plan knows what is still to fetch and the drive. */
  /* An example film has no plan to ask (install/plan knows tools): the server's own sentence says it. */
  const demo=job.capabilityId.startsWith(FILM_DEMO);
  const [room,setRoom]=useState<string>(),full=!demo&&job.state==="failed"&&diskFull(job.error);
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
  if(job.state==="restarting"&&job.held)return <Notice inline={inline} tone="working" consequence priority={35} title={HELD_RESTART.title}>{HELD_RESTART.text}</Notice>;
  if(job.state==="restarting")return <Notice inline={inline} tone="working" consequence priority={35} title="Restarting ComfyUI">The new add-ons load when ComfyUI is back. This takes about a minute.</Notice>;
  if(job.state==="restart")return <Notice inline={inline} tone={calm} consequence priority={35} title="Restart ComfyUI to finish" actions={way("Check again","Checking…",onCheck)}>{job.error?plainProblem(job.error).text:"Close the ComfyUI window and start it again so it loads the new add-ons."}</Notice>;
  /* The person pressed Stop: no problem card, one quiet word at the tool. */
  if(job.state==="stopped")return <><StatusText tone="idle">Paused</StatusText>{way("Continue","Starting…",onRetry)}</>;
  if(job.permission)return <><PermissionNotice inline={inline} need={job.permission} call={call} workspaceId={workspaceId} onSaved={onRetry}/>{failure&&<StatusText tone="warn">{failure}</StatusText>}</>;
  const name=toolName(job),details=[...job.items.filter(item=>item.error).map(item=>`${item.name}: ${item.error}`),job.error??""].filter(Boolean).join("\n");
  return <Notice inline={inline} quiet={quiet} consequence priority={35} title={`${name.charAt(0).toUpperCase()}${name.slice(1)} was not installed`} actions={way("Try again","Starting…",onRetry)} details={details||undefined}>{room?`${room} Free it up, then try again.`:job.error?demo&&diskFull(job.error)?job.error:plainProblem(job.error).text:"Something went wrong while installing."} Downloaded parts are kept.</Notice>;
}
