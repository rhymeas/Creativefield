/* One run at a time on this computer's graphics card (moved out of execution.ts unchanged, 2026-12-07, to keep that file
   from growing past its line limit). The other local ComfyUIs unload before a new run takes the card, and a run whose
   model family differs from the last one on its ComfyUI unloads that family first, once the worker has drained. */
import type {Pool} from "pg";
import type {CapabilityBundle} from "../src/capabilities/types";
import {onThisComputer,usesGraphicsCard,laneDecision,localQueueState,modelFamily,familyChanged,isLightPack,GPU_BUSY_STATES,GPU_BUSY_STALE_MINUTES} from "./gpu-lane";
import {commitBook} from "./memory-guard";
import {faceRefineHolding,faceSearchOrigin} from "./face-refine-later";

/** What the lane needs from the executor: its database, catalogue, worker calls, run events and lane memory. */
export type GpuLaneState={
  pool:Pool;catalogue:CapabilityBundle[];
  fetch:(worker:any,path:string,init?:RequestInit)=>Promise<Response>;
  event:(workspaceId:string,id:string,state:string,detail?:Record<string,unknown>)=>Promise<unknown>;
  /** Model family each local ComfyUI ran last (see modelFamily in gpu-lane.ts). */gpuFamily:Map<string,string>;
  /** Runs that already said they wait for the graphics card. */gpuWaiting:Set<string>;
  /** The ComfyUI address that holds the card now. */gpuOwner:string|null;
};

const FREE={method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({unload_models:true,free_memory:true})};

/** Whether `run` may start on `worker` now; unloads what has to make room. Updates `lane.gpuOwner`.
 *  With `peek` it only says whether our own jobs leave the card to this run, before memory is looked at: nothing is
 *  unloaded or taken. */
export async function gpuLaneOpen(lane:GpuLaneState,run:any,worker:any,peek=false):Promise<boolean>{
  // The face touch-up after the previous still holds the card (face-refine-later.ts); the waiting run says so ( check: 58 s silent).
  if(faceRefineHolding()){
    if(!lane.gpuWaiting.has(`${run.id}:face`)){lane.gpuWaiting.add(`${run.id}:face`);await lane.event(run.workspace_id,run.id,"pending",{waiting:"gpu",detail:"Waiting for the graphics card: faces in the previous picture are being checked"}).catch(()=>{});}
    return false;
  }
  const local=(await lane.pool.query("SELECT * FROM workers WHERE enabled=true")).rows.filter(onThisComputer).filter(usesGraphicsCard);
  // Keyed by ComfyUI address: one ComfyUI can be a worker in several workspaces.
  const origins=[...new Set(local.map((w:any)=>w.origin as string))];
  const busyIds=new Set((await lane.pool.query("SELECT DISTINCT worker_id FROM runs WHERE state = ANY($1) AND updated_at > now() - make_interval(mins => $2)",[[...GPU_BUSY_STATES],GPU_BUSY_STALE_MINUTES])).rows.map((r:any)=>r.worker_id as string));
  const busy=[...new Set(local.filter((w:any)=>busyIds.has(w.id)).map((w:any)=>w.origin as string))];
  const bundle=lane.catalogue.find(b=>b.manifest.id===run.capability_id);
  const family=bundle&&!isLightPack(bundle.manifest)?modelFamily(bundle.manifest):undefined;
  const needUnload=family!==undefined&&familyChanged(lane.gpuFamily.get(worker.origin),family);
  const decision=laneDecision(worker.origin,origins,busy,lane.gpuOwner,!needUnload);
  if(peek&&decision.go)return true;
  // Other local clients may submit straight to ComfyUI without creating a run
  // in our database. Do not unload or compete with those queued/running jobs.
  // Fast next run (opt-in): a face search running on another ComfyUI neither makes this run wait nor gets unloaded mid-search.
  const search=faceSearchOrigin();
  const otherWorkers=origins.filter(origin=>origin!==worker.origin&&origin!==search).map(origin=>local.find((w:any)=>w.origin===origin));
  const [externalQueues,workerExternalBusy]=decision.go
    ?await Promise.all([
      Promise.all(otherWorkers.map(other=>localQueueState(()=>lane.fetch(other,"/queue")))),
      needUnload?localQueueState(()=>lane.fetch(worker,"/queue")).then(s=>s==="busy"):Promise.resolve(false),
    ])
    :[[],false];
  if(!decision.go||externalQueues.includes('busy')||workerExternalBusy){
    if(!lane.gpuWaiting.has(run.id)){lane.gpuWaiting.add(run.id);await lane.event(run.workspace_id,run.id,"pending",{waiting:"gpu",detail:"Waiting for the graphics card: another job is running on this computer"}).catch(()=>{});}
    return false;
  }
  for(const origin of decision.free.filter(origin=>origin!==search)){
    const other=local.find((w:any)=>w.origin===origin);
    try{await lane.fetch(other,"/free",FREE);}catch{/* offline: holds nothing */}
    if(other)commitBook.unloaded(other.id);
    lane.gpuFamily.delete(origin);
  }
  // Engine/model-family loader: once the worker has drained, unload the prior engine/family before starting the next.
  if(needUnload&&!decision.free.includes(worker.origin)){
    try{await lane.fetch(worker,"/free",FREE);}catch{/* offline: holds nothing */}
    commitBook.unloaded(worker.id);
  }
  if(family!==undefined)lane.gpuFamily.set(worker.origin,family);
  lane.gpuWaiting.delete(run.id);lane.gpuWaiting.delete(`${run.id}:face`);lane.gpuOwner=worker.origin;
  return true;
}
