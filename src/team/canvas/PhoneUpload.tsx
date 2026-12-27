/** Upload from phone (canvas Insert menu, rule 81). usePhoneLink asks the studio for a phone link (server/phone-upload.ts)
 *  and hands every picture or clip that arrives to the board. The dialog shows the link as PhoneLink.
 *  States: closed -> opening -> waiting -> arrived (the dialog closes itself; the link stays open a short while so the
 *  rest of a batch from the phone still lands) -> ended. Closing before anything arrived ends the link at once. */
import {useEffect,useRef,useState} from "react";
import {Button,Dialog,PhoneLink,type PhoneLinkState} from "../../ds";
import {ProblemCard} from "../../ds/problem-card";
import {plainProblem} from "../problems";
import {assetUrl,workspacePath,type Call} from "../api";
import {pictureSrc} from "./viewport";

type Link={token:string;url:string;expiresAt:string};
export type PhoneReceived={id:string;mediaType:string};
/** After the dialog closed with files on the board, the link waits this long for the rest of the batch. */
export const PHONE_BATCH_GRACE_MS=20_000;
const ENDED="This link has ended.";
/** The dialog closes this long after the first file arrived, so the person sees it land. */
const CLOSE_AFTER_ARRIVAL_MS=900;

export function usePhoneLink({call,workspaceId,projectId,onArrived}:{call:Call;workspaceId:string;projectId:string;onArrived:(item:PhoneReceived)=>void}){
  const [session,setSession]=useState(0),sessions=useRef(0),[open,setOpen]=useState(false),[link,setLink]=useState<Link|null>(null);
  const [error,setError]=useState(""),[received,setReceived]=useState<PhoneReceived[]>([]);
  const seen=useRef(new Set<string>()),arrived=useRef(onArrived),lastArrival=useRef(0),closedAt=useRef(0);arrived.current=onArrived;
  useEffect(()=>{
    if(!session)return;
    let token="",stopped=false,timer:ReturnType<typeof setTimeout>|undefined;
    const end=()=>{stopped=true;if(timer)clearTimeout(timer);if(token)void call(workspacePath(workspaceId,`phone-upload/${token}`),"DELETE").catch(()=>{});setSession(s=>s===session?0:s);};
    const poll=async()=>{
      if(stopped||!token)return;
      try{
        const state=await call<{received:PhoneReceived[];ended:boolean}>(workspacePath(workspaceId,`phone-upload/${token}`));
        const fresh=state.received.filter(item=>!seen.current.has(item.id));
        for(const item of fresh){seen.current.add(item.id);arrived.current(item);}
        if(fresh.length){lastArrival.current=Date.now();setReceived(old=>[...old,...fresh]);}
        if(state.ended){setError(ENDED);end();return;}
      }catch(e){setError((e as Error).message);end();return;}
      /* Dialog closed: keep listening only while a batch may still be coming. */
      if(closedAt.current&&Date.now()-Math.max(closedAt.current,lastArrival.current)>PHONE_BATCH_GRACE_MS){end();return;}
      timer=setTimeout(()=>void poll(),1500);
    };
    void call<Link>(workspacePath(workspaceId,"phone-upload"),"POST",{projectId})
      .then(made=>{if(stopped)return void call(workspacePath(workspaceId,`phone-upload/${made.token}`),"DELETE").catch(()=>{});token=made.token;setLink(made);void poll();})
      .catch(e=>setError((e as Error).message));
    return end;
  },[session,call,workspaceId,projectId]);
  /* The dialog closes itself shortly after the first file lands; the board shows it popping in. */
  useEffect(()=>{if(!open||!received.length)return;const t=setTimeout(()=>close(),CLOSE_AFTER_ARRIVAL_MS);return()=>clearTimeout(t);},[open,received.length]); // eslint-disable-line react-hooks/exhaustive-deps
  function start(){seen.current=new Set();lastArrival.current=0;closedAt.current=0;setReceived([]);setError("");setLink(null);setOpen(true);setSession(++sessions.current);}
  /** Close the dialog: with nothing received the link ends now, otherwise it lingers for the batch. */
  function close(){setOpen(false);closedAt.current=Date.now();if(!seen.current.size)setSession(0);}
  const state:PhoneLinkState=error?"ended":received.length?"arrived":link?"waiting":"opening";
  return {open,start,close,dialog:open?<PhoneUploadDialog url={link?.url??""} state={state} error={error} count={received.length}
    previews={received.filter(item=>item.mediaType==="image").map(item=>pictureSrc(assetUrl(workspaceId,item.id),44,2))} onClose={close} onRetry={start}/>:null};
}

function PhoneUploadDialog({url,state,error,count,previews,onClose,onRetry}:{url:string;state:PhoneLinkState;error:string;count:number;previews:string[];onClose:()=>void;onRetry:()=>void}){
  return <Dialog open title="Upload from phone" className="ds-dialog--compact" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
    {error?<PhoneProblem error={error} onRetry={onRetry}/>
      :<PhoneLink url={url} state={state} count={count} previews={previews} note="The link works for 15 minutes and closes with this window."/>}
  </Dialog>;
}
/** A link that ran out is not a failure; one that did not open is, with the words kept for support. */
function PhoneProblem({error,onRetry}:{error:string;onRetry:()=>void}){
  if(error===ENDED)return <ProblemCard tone="needs" title={ENDED.slice(0,-1)} text="Make a new one and scan it with your phone." action={{label:"New link",onClick:onRetry}}/>;
  const why=plainProblem(error);
  return <ProblemCard title="The phone link did not work" text={why.text} details={why.details} action={{label:"Try again",onClick:onRetry}}/>;
}
