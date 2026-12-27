/* The app-wide problems of the signed-in studio (rule 36): connection lost, signed out, a tool check that keeps failing,
   and the last action or read that failed, named and repeatable. */
import {useSetupTimeline} from "./use-setup-running";
import {useCallback,useEffect,useRef,useState,useSyncExternalStore} from "react";
import {Button,Notice} from "../ds";
import {useProblemCause} from "../ds/problem-bar";
import type {Call} from "./api";
import {WORKERS_CHANGED} from "./canvas/start-comfy";
import {plainProblem} from "./problems";
import {useRetryLoop} from "./retry-loop";
import {acceptsWork} from "./simple/unsent";

/** What failed, named; `again` repeats exactly that. `load` marks a read, cleared by the next good read. */
export type AppFailure={title:string;raw:string;again?:()=>unknown;load?:boolean};

/** How long a failed tool check waits. */
export const RECHECK_MS=5_000;

/** A tool check that keeps failing. `affected`: there is no earlier answer, so tools really wait for it. */
export type FailedCheck={raw:string;retry:()=>void;affected:boolean};
export function keptCheck(reads:{value:unknown;failed:string;retry:()=>void}[]):FailedCheck|undefined{
  const failed=reads.filter(read=>read.failed);
  if(!failed.length)return;
  return {raw:failed[0].failed,affected:failed.some(read=>read.value===null),retry:()=>failed.forEach(read=>read.retry())};
}

/** How long affected tools wait before the check opens the card instead of only being listed in Jobs. */
export const CHECK_QUIET_MS=60_000;
export const checkQuiet=(check:FailedCheck,long:boolean)=>!(check.affected&&long);

/** A read the tools depend on. A failure keeps the last known answer and asks again; the second in a row is reported. */
export function useKeptRead<T>(call:Call,path:string|null,version:number){
  const [value,setValue]=useState<T|null>(null),[failed,setFailed]=useState(""),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(path===null){setValue(null);setFailed("");return;}
    let current=true,tries=0,timer:ReturnType<typeof setTimeout>|undefined;
    const read=()=>void call<T>(path).then(result=>{if(current){setValue(()=>result);setFailed("");}}).catch(cause=>{
      if(!current)return;
      if(++tries>1)setFailed((cause as Error).message||"No detail was reported.");
      timer=setTimeout(read,Math.min(RECHECK_MS*tries,60_000));
    });
    read();
    return()=>{current=false;clearTimeout(timer);};
  },[call,path,version,attempt]);
  const retry=useCallback(()=>setAttempt(n=>n+1),[]);
  return {value,failed,retry};
}

/** After an outage: first who is signed in (another person starts a clean studio), then the screen reads again. */
export async function comeBack(onReconnect:()=>unknown,refresh:()=>void){await onReconnect();refresh();}

/** After an outage that hid a screen's card, the screens read again by themselves: their reads hang on this count.
 *  Nothing else changes for them, so an open form and the words in it stay. */
let reloads=0;
const reading=new Set<()=>void>();
const watch=(changed:()=>void)=>{reading.add(changed);return()=>{reading.delete(changed);};};
export const useReloads=()=>useSyncExternalStore(watch,()=>reloads,()=>reloads);
export function reloadScreens(){reloads++;reading.forEach(changed=>changed());}
export function useScreenReload(refresh:()=>void){
  /* A ComfyUI that answered again is read at once, not a minute later. */
  useEffect(()=>{addEventListener(WORKERS_CHANGED,refresh);return()=>removeEventListener(WORKERS_CHANGED,refresh);},[refresh]);
  return useCallback((reload:boolean)=>{refresh();if(reload)reloadScreens();},[refresh]);
}

/** A busy server answers late now and then: only a gap this long is worth a line. */
const GAP_MS=20_000;

export function AppProblems({call,offline,authorized,failure,check,onBack,onReconnect,gapMs=GAP_MS}:{
  call:Call;offline:boolean;authorized:boolean;failure:AppFailure|null;
  /** The tool check that keeps failing, if one does. */
  check?:FailedCheck;
  /** `reload`: a screen's card was hidden behind this outage. */
  onBack:(reload:boolean)=>void;onReconnect:()=>unknown;
  gapMs?:number;
}){
  const [still,setStill]=useState(false),[refused,setRefused]=useState("");
  const [gone,setGone]=useState(()=>offline&&!gapMs);
  useEffect(()=>{
    if(!offline){setGone(false);return;}
    const timer=setTimeout(()=>setGone(true),gapMs);
    return()=>clearTimeout(timer);
  },[offline,gapMs]);
  /* While CreativeField sets itself up, its own progress is the one message. */
  const setting=!!useSetupTimeline()?.active;
  const takeHidden=useProblemCause(offline?"server":authorized?undefined:"session");
  useRetryLoop(()=>call("/auth/me"),offline);
  const [returning,setReturning]=useState(false),wasOffline=useRef(false);
  useEffect(()=>{
    if(offline){wasOffline.current=true;setReturning(false);return;}
    if(wasOffline.current){wasOffline.current=false;setReturning(true);}
    setStill(false);
  },[offline]);
  useRetryLoop(async()=>{await comeBack(onReconnect,()=>onBack(takeHidden()));setReturning(false);},returning,true);
  useEffect(()=>{if(authorized)setRefused("");},[authorized]);
  const [long,setLong]=useState(false),checkFails=!!check;
  useEffect(()=>{if(!checkFails){setLong(false);return;}const timer=setTimeout(()=>setLong(true),CHECK_QUIET_MS);return()=>clearTimeout(timer);},[checkFails]);
  const plain=failure?plainProblem(failure.raw):null,again=failure?.load?()=>onBack(false):failure?.again;
  async function retryConnection(){
    setStill(false);
    try{await call("/auth/me");}catch{setStill(true);}
  }
  async function signInAgain(){
    setRefused("");
    try{await onReconnect();}catch(cause){setRefused((cause as Error).message||"No detail was reported.");}
  }
  return <>
    {gone&&offline&&!setting&&<Notice root tone="working" priority={100} title="CreativeField is not answering" actions={<Button variant="secondary" onClick={()=>void retryConnection()}>Try again</Button>}>
      {still?"Still no answer. Your drafts are kept, and it keeps trying by itself.":"Your drafts are kept. It reconnects by itself."}</Notice>}
    {!authorized&&!offline&&<Notice root priority={90} title="Sign in again" details={refused||undefined} actions={<Button variant="secondary" onClick={()=>void signInAgain()}>Sign in again</Button>}>
      {refused?"That did not work. Your words are kept; try again in a moment.":acceptsWork()?"Your words and pictures are kept.":"You signed out in another tab. Keep this one open until you are signed in again."}</Notice>}
    {check&&!offline&&authorized&&!setting&&<Notice tone="working" quiet={checkQuiet(check,long)} priority={45} consequence={!!failure?.load} title="Some tools could not be checked" details={check.raw} actions={<Button variant="secondary" onClick={check.retry}>Try again</Button>}>
      They stay as they were, and CreativeField keeps checking.</Notice>}
    {failure&&plain&&!plain.calm&&!offline&&authorized&&!setting&&<Notice priority={50} title={failure.title} details={failure.raw}
      actions={again&&<Button variant="secondary" onClick={()=>void again()}>Try again</Button>}>{plain.text}</Notice>}
  </>;
}
