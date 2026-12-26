/** The opt-in performance view (DS rule 85, LATER-2988): "Show performance" in the account menu, kept per browser and
 *  person; while it is on, the top bar's UsageMeter asks the server every few seconds what each local worker holds and
 *  what each workflow used when it ran here (server/usage.ts). Nothing polls while it is off. */
import {Component,useEffect,useState,useSyncExternalStore,type ReactNode} from "react";
import {createPortal} from "react-dom";
import {UsageMeter,type UsageSection} from "../ds";
import {workspacePath} from "./api";

export type LiveWorker={workerId:string;name:string;host?:string;offline?:boolean;gpu?:string;vramTotal?:number|null;vramUsed?:number|null;processVram?:number|null;ramTotal?:number|null;ramUsed?:number|null};
export type WorkflowUsage={capabilityId:string;title?:string;runs:number;gpu:string|null;processVram:number|null;processVramMax:number|null;cardVram:number|null;vramTotal:number|null;ram:number|null;ramTotal:number|null;seconds:number|null};
export type Usage={live:LiveWorker[];workflows:WorkflowUsage[]};

const POLL_MS=3000;
const key=(userId:string)=>`creativefield.performance:${userId}`,EVENT="creativefield:performance";
/** Whether this person shows the performance view in this browser (off until they turn it on). The menu and the meter
 *  each hold it; a change is announced once and every holder only follows it (following never announces again). */
export function usePerformanceSetting(userId:string):[boolean,(on:boolean)=>void]{
  const [on,setOn]=useState(()=>{try{return localStorage.getItem(key(userId))==="on";}catch{return false;}});
  useEffect(()=>{const follow=(event:Event)=>setOn((event as CustomEvent<boolean>).detail);window.addEventListener(EVENT,follow);return()=>window.removeEventListener(EVENT,follow);},[]);
  return [on,next=>{setOn(next);try{if(next)localStorage.setItem(key(userId),"on");else localStorage.removeItem(key(userId));}catch{/* private mode */}
    window.dispatchEvent(new CustomEvent(EVENT,{detail:next}));}];
}

/** Bytes as the GB people know a card by (binary: a 24 GB card reports 24.0). */
export const gb=(bytes:number|null|undefined,digits=1)=>bytes==null?"?":(bytes/2**30).toFixed(bytes/2**30>=20&&digits>0?0:digits);
const seconds=(value:number|null)=>value==null?"":value<90?`${Math.round(value)} s`:`${(value/60).toFixed(1)} min`;

/** The meter's line and panel from one answer. */
export function usageView(usage:Usage|null):{summary:string;warn:boolean;sections:UsageSection[]}{
  if(!usage)return {summary:"Reading…",warn:false,sections:[{title:"This computer",rows:[],empty:"Reading the workers…"}]};
  const live=usage.live.filter(worker=>!worker.offline),main=live.find(worker=>worker.vramTotal)??live[0];
  /* One entry per computer: its workers share the card and the RAM. */
  const machines=[...usage.live.reduce((map,worker)=>map.set(worker.host??worker.workerId,[...map.get(worker.host??worker.workerId)??[],worker]),new Map<string,LiveWorker[]>())];
  const low=(used?:number|null,total?:number|null)=>!!used&&!!total&&(total-used)/total<1/6;
  const summary=main?`GPU ${gb(main.vramUsed)}/${gb(main.vramTotal,0)} · RAM ${gb(main.ramUsed,0)}/${gb(main.ramTotal,0)} GB`:"No local worker";
  return {summary,warn:!!main&&(low(main.vramUsed,main.vramTotal)||low(main.ramUsed,main.ramTotal)),
    sections:[
      {title:machines.length>1?"Computers":"This computer",empty:"No local worker answers",rows:machines.flatMap(([host,workers])=>{
        const answering=workers.filter(worker=>!worker.offline),card=answering.find(worker=>worker.vramTotal)??answering[0],off=workers.filter(worker=>worker.offline);
        const holds=answering.reduce((sum,worker)=>sum+(worker.processVram??0),0),where=machines.length>1?`${host} · `:"";
        return [...card?[
          {id:`${host}-gpu`,name:card.gpu||"Graphics card",detail:`${where}${answering.map(worker=>worker.name).join(", ")} · ComfyUI holds ${gb(holds)} GB`,value:`${gb(card.vramUsed)} of ${gb(card.vramTotal,0)} GB`},
          {id:`${host}-ram`,name:"System RAM",value:`${gb(card.ramUsed)} of ${gb(card.ramTotal,0)} GB`}]:[],
          ...off.length?[{id:`${host}-off`,name:"Not answering",detail:`${where}${off.map(worker=>worker.name).join(", ")}`,value:`${off.length} worker${off.length===1?"":"s"}`}]:[]];
      })},
      {title:"What workflows used here",empty:"Shown after a workflow's first run with this view on or off",rows:usage.workflows.map(flow=>({id:flow.capabilityId,name:flow.title??flow.capabilityId,
        /* The card's peak leads: ComfyUI's own figure (torch's reserve) misses memory its async allocator holds. */
        detail:[`${flow.runs} run${flow.runs===1?"":"s"}`,flow.seconds!=null?`median ${seconds(flow.seconds)}`:"",flow.processVram!=null?`ComfyUI's own ${gb(flow.processVram)} GB`:"",flow.gpu??""].filter(Boolean).join(" · "),
        value:`GPU ${gb(flow.cardVram)} of ${gb(flow.vramTotal,0)} · RAM ${gb(flow.ram,0)} GB`}))},
    ]};
}

/* Where the meter stands: a screen that has a bottom-right corner offers a slot (the canvas, beside its "?"); without
   one the meter docks at the window's bottom right. One meter, one place on every screen. */
let slot:HTMLElement|null=null;const slotListeners=new Set<()=>void>();
const setSlot=(element:HTMLElement|null)=>{if(slot===element)return;slot=element;slotListeners.forEach(listener=>listener());};
const subscribeSlot=(listener:()=>void)=>{slotListeners.add(listener);return()=>{slotListeners.delete(listener);};};
/** Put this where the meter should stand on a screen (it takes no room of its own). */
export function PerformanceSlot(){return <span className="ds-usage-slot" ref={setSlot}/>;}

/** A meter that breaks leaves, switches its own setting off and never takes the page with it. */
class MeterGuard extends Component<{onBreak:()=>void;children:ReactNode},{broken:boolean}>{
  state={broken:false};
  static getDerivedStateFromError(){return {broken:true};}
  componentDidCatch(){this.props.onBreak();}
  render(){return this.state.broken?null:this.props.children;}
}

/** The meter, shown only while the setting is on: in a screen's slot, else docked at the bottom right. The switch and
 *  the meter are two components, so turning it on never changes how many hooks one of them runs: that ended in a
 *  black page until a reload (GitHub issue #2). */
export function PerformanceMeter({workspaceId,userId}:{workspaceId:string;userId:string}){
  const [on,setOn]=usePerformanceSetting(userId);
  return on?<MeterGuard onBreak={()=>setOn(false)}><LiveMeter workspaceId={workspaceId}/></MeterGuard>:null;
}
function LiveMeter({workspaceId}:{workspaceId:string}){
  const [usage,setUsage]=useState<Usage|null>(null),host=useSyncExternalStore(subscribeSlot,()=>slot,()=>null);
  useEffect(()=>{
    let alive=true,timer:ReturnType<typeof setTimeout>|undefined;
    const read=async()=>{
      if(document.visibilityState==="visible"){
        const answer=await fetch(`/api/v1${workspacePath(workspaceId,"usage")}`,{credentials:"same-origin"}).then(r=>r.ok?r.json() as Promise<Usage>:null).catch(()=>null);
        if(alive&&answer)setUsage(answer);
      }
      if(alive)timer=setTimeout(()=>void read(),POLL_MS);
    };
    void read();
    return()=>{alive=false;clearTimeout(timer);};
  },[workspaceId]);
  const view=usageView(usage);
  const meter=<UsageMeter summary={view.summary} warn={view.warn} sections={view.sections}
    note="Peaks of the whole computer while each workflow ran here, other programs included."/>;
  return createPortal(host?meter:<div className="ds-usage-dock">{meter}</div>,host??document.body);
}
