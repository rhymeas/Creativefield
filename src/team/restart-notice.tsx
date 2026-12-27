/** Restart warning (user 2026-12-04): when Windows itself holds memory no program owns and renders would fail for it,
 *  the app-wide problems say so (server/windows-leak.ts writes the sentence). Always on, unlike the performance meter:
 *  the person needs it most when they are not looking at numbers. "Restart soon" can wait a day; "now" cannot. */
import {useEffect,useState} from "react";
import {Button,Notice} from "../ds";
import {workspacePath} from "./api";
import {useSetupTimeline} from "./use-setup-running";

export type RestartWarning={level:"now"|"soon";title:string;text:string;details?:string;heldGb:number;perDayGb:number;days?:number};
const READ_MS=60_000,LATER_MS=24*3_600_000,KEY="creativefield.restart-later";

const later=()=>{try{return Number(localStorage.getItem(KEY))||0;}catch{return 0;}};

/** Whether a warning is shown now: "now" always, "soon" unless the person asked for tomorrow. */
export function restartShown(warning:RestartWarning|null,laterUntil:number,now=Date.now()):boolean{
  return !!warning&&(warning.level==="now"||now>=laterUntil);
}

/** Only a restart that is due today opens the card; one that can wait days is listed in Jobs. */
export const restartQuiet=(warning:RestartWarning)=>warning.level==="soon"&&(warning.days??1)>=1;

export function RestartNotice({workspaceId}:{workspaceId:string}){
  const [warning,setWarning]=useState<RestartWarning|null>(null),[until,setUntil]=useState(later);
  useEffect(()=>{
    let alive=true,timer:ReturnType<typeof setTimeout>|undefined;
    const read=async()=>{
      if(document.visibilityState==="visible"){
        const answer=await fetch(`/api/v1${workspacePath(workspaceId,"system-health")}`,{credentials:"same-origin"})
          .then(r=>r.ok?r.json() as Promise<{restart:RestartWarning|null}>:null).catch(()=>null);
        if(alive&&answer)setWarning(answer.restart);
      }
      if(alive)timer=setTimeout(()=>void read(),READ_MS);
    };
    void read();
    return()=>{alive=false;clearTimeout(timer);};
  },[workspaceId]);
  const setting=!!useSetupTimeline()?.active;
  if(setting||!warning||!restartShown(warning,until))return null;
  const wait=()=>{const next=Date.now()+LATER_MS;try{localStorage.setItem(KEY,String(next));}catch{/* private mode */}setUntil(next);};
  return <Notice title={warning.title} priority={warning.level==="now"?6:1} quiet={restartQuiet(warning)} details={warning.details}
    actions={warning.level==="soon"?<Button variant="ghost" onClick={wait}>Remind me tomorrow</Button>:undefined}>
    {warning.text}
  </Notice>;
}
