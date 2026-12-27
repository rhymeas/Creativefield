/* The one "ask again until it answers" loop (rule 36): the next ask is planned only after the answer, 4 s growing to
   60 s with jitter, nothing while the tab is hidden and at once when it is looked at again. After stop, an answer that
   is still on the way plans nothing. */
import {useEffect,useRef} from "react";

export const RETRY_FIRST_MS=4_000,RETRY_MAX_MS=60_000;
export const retryDelay=(attempt:number,random=Math.random)=>Math.min(RETRY_MAX_MS,RETRY_FIRST_MS*2**attempt)*(1-0.2*random());

export function startRetryLoop(ask:()=>unknown,{now=false}={}){
  let stopped=false,busy=false,attempt=0,timer:ReturnType<typeof setTimeout>|undefined;
  const page=typeof document==="undefined"?undefined:document;
  const hidden=()=>page?.visibilityState==="hidden";
  const plan=()=>{clearTimeout(timer);if(!stopped&&!hidden())timer=setTimeout(run,retryDelay(attempt++));};
  const run=()=>{
    if(stopped||busy)return;
    clearTimeout(timer);busy=true;
    void Promise.resolve().then(ask).catch(()=>{/* not yet: asked again */}).finally(()=>{busy=false;plan();});
  };
  const seen=()=>{if(hidden())clearTimeout(timer);else run();};
  page?.addEventListener("visibilitychange",seen);
  if(now&&!hidden())run();else plan();
  return()=>{stopped=true;clearTimeout(timer);page?.removeEventListener("visibilitychange",seen);};
}

export function useRetryLoop(ask:()=>unknown,active:boolean,now=false){
  const latest=useRef(ask);latest.current=ask;
  useEffect(()=>active?startRetryLoop(()=>latest.current(),{now}):undefined,[active,now]);
}

/** While one ask is on the way, a second caller gets the same answer, so two never overlap. */
export function singleFlight(ask:()=>Promise<void>):()=>Promise<void>{
  let flight:Promise<void>|null=null;
  return()=>flight??=ask().finally(()=>{flight=null;});
}
