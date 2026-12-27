/* CreativeField itself is not there when the studio starts (rule 36): one page card that also keeps asking, so nobody
   sees a sign-in form for a server that only has to be started. A 401 is the server answering: the form is for that. */
import {useCallback,useEffect,useMemo,useState} from "react";
import {ProblemCard} from "../ds/problem-card";
import {ApiError} from "./api";
import {singleFlight,useRetryLoop} from "./retry-loop";

/** `away`: nothing answers. `broken`: it answered, but could not finish. "": it answered and wants a sign-in. */
export type ServerState=""|"away"|"broken";
export function serverState(cause:unknown):ServerState{
  if(!(cause instanceof ApiError))return "broken";
  if(cause.status===401)return "";
  return cause.status===0||(cause.status>=502&&cause.status<=504)?"away":"broken";
}

/** Signs in once, then asks again while the server is not there. `answered` runs after the first answer either way. */
export function useServerGone(signIn:()=>Promise<void>,active:boolean,answered:()=>void){
  const [gone,setGone]=useState<ServerState>("");
  const retry=useMemo(()=>singleFlight(async()=>{
    try{await signIn();setGone("");}
    catch(cause){setGone(serverState(cause));throw cause;}
    finally{answered();}
  }),[signIn,answered]);
  const ask=useCallback(()=>retry().catch(()=>{/* the card says it; asked again */}),[retry]);
  useEffect(()=>{if(active)void ask();},[active,ask]);
  useRetryLoop(ask,!!gone);
  return {gone,retry};
}

export function ServerGone({state,hosted,onRetry}:{state:ServerState;hosted:boolean;onRetry:()=>Promise<void>}){
  const card=state==="away"?{tone:"needs" as const,failed:"Still no answer.",
      title:hosted?"CreativeField is not answering":"CreativeField is not running",
      text:hosted?"This page keeps trying and continues by itself.":"Start CreativeField on this computer. This page continues by itself."}
    :state==="broken"?{tone:"failed" as const,failed:"It still could not finish.",title:"CreativeField could not finish",
      text:hosted?"This page keeps trying and continues by itself.":"This page keeps trying. If it stays, restart CreativeField."}
    :{tone:"needs" as const,failed:"Still not opening. Check that cookies are allowed.",title:"Your studio did not open",text:"Allow cookies for this site, then try again."};
  return <div className="cf-auth"><ProblemCard size="page" tone={card.tone} title={card.title} text={card.text}
    action={{label:"Try again",onClick:onRetry,failed:card.failed}}/></div>;
}
