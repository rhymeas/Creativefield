import {COUNTED,isCounted,type CountedEvent} from "../telemetry-events";
import {activityArea} from "./hosted-profile";

/* Anonymous totals (src/telemetry-events.ts). Reports go to the server this page came from and nowhere else: the hosted
   site adds them up, an installed app drops them unless "Help improve CreativeField" is on (server/telemetry.ts). */
type Report={event:CountedEvent;detail?:string};
let waiting:Report[]=[],timer:ReturnType<typeof setTimeout>|undefined;

/** The browser asks not to be tracked: then nothing is reported at all. */
export function askedNotToTrack(nav:Navigator=navigator){
  return nav.doNotTrack==="1"||(nav as Navigator&{globalPrivacyControl?:boolean}).globalPrivacyControl===true;
}

/** Adds one to today's total for an event from the fixed list; anything else is ignored. Never throws, never waits. */
export function countEvent(name:CountedEvent,detail?:string):void{
  if(typeof window==="undefined"||askedNotToTrack()||!isCounted(name,detail)||!(COUNTED[name].from as readonly string[]).includes("browser")||waiting.length>=20)return;
  waiting.push({event:name,...(detail&&{detail})});
  timer??=setTimeout(flush,1500);
}
function flush(){
  clearTimeout(timer);timer=undefined;
  const events=waiting;waiting=[];
  /* keepalive: a click on a download may leave the page. No cookie goes along, so a report belongs to nobody. */
  if(events.length)void fetch("/api/v1/telemetry",{method:"POST",credentials:"omit",keepalive:true,headers:{"content-type":"application/json"},body:JSON.stringify({events})}).catch(()=>{});
}
if(typeof window!=="undefined")window.addEventListener("pagehide",flush);

/** Counts the studio once per page and each area once per page. Call it when the studio opens. */
export function countStudio():()=>void{
  const seen=new Set<string>();
  const visit=()=>{const area=activityArea(location.hash);if(seen.has(area)||location.hash==="#home")return;seen.add(area);countEvent("area_opened",area);};
  countEvent("studio_opened");visit();
  window.addEventListener("hashchange",visit);
  return ()=>window.removeEventListener("hashchange",visit);
}
