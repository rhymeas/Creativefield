/* Watching a running job on a local ComfyUI: its live preview frames (moved here from execution.ts) and whether it
   still shows signs of life. A job that stops showing them blocks the graphics card and everything queued behind it
   (2026-12-02: a part-grid job sat "running" for 8.7 hours and held the lane and memory). So the executor stops it.

   States of a running job, as the watcher sees them:
     running, signs of life  -> stays running
     running, silent >= SILENT limit while its socket listens -> stalled
     running longer than the MAX limit, signs or not          -> stalled
   A stalled job is cancelled on its worker (that one job, never a global interrupt), the worker unloads its models,
   and the run fails with a plain reason, so Try again works and the jobs queued behind it move on.
   Limits: CREATIVEFIELD_STALL_SILENT_MINUTES (default 20), CREATIVEFIELD_STALL_MAX_HOURS (default 3); 0 turns one off.
   After a server restart every running job gets a fresh grace period (signs are kept in memory only).
   A job that still shows signs of life but crawls far slower than usual is judged by run-pace.ts. */
import { WebSocket } from "ws";
import {pace as sharedPace,type PaceBook} from "./run-pace";

export type DevelopFrame={preview:Buffer;contentType:"image/jpeg"|"image/png";value:number|null;max:number|null;node:string|null;seq:number;updatedAt:number};
export const MAX_DEVELOP_PREVIEW_BYTES=4*1024*1024;

/** Follows one run's ComfyUI socket: previews and progress into `develop`, and every message as a sign of life. `done` hears
 *  ComfyUI's closing "executing, node null" (sent after the job's history is written), so the result is fetched at once
 *  instead of at the next 2 s round ( follow-up: about 1 s of every run). */
export function watchDevelopSocket(run:any,worker:any,develop:Map<string,DevelopFrame>,sockets:Map<string,WebSocket>,sign:(runId:string)=>void,onUpdate?:(runId:string)=>void,done?:(runId:string)=>void):void{
  // SDK jobs are submitted by the local proxy with its own client id; the app
  // cannot attach the native run preview socket reliably, so those runs keep
  // the honest skeleton/no-preview state instead of a guessed socket.
  if(run.transport==="sdk"||sockets.has(run.id)||["succeeded","failed","canceled"].includes(run.state))return;
  let url:string;
  try{
    const origin=new URL(worker.origin);
    origin.protocol=origin.protocol==="https:"?"wss:":"ws:";
    url=`${origin.origin}${worker.api_prefix}${origin.pathname.replace(/\/$/,"")}/ws?clientId=${encodeURIComponent(run.id)}`;
  }catch{return;}
  let socket:WebSocket;
  try{socket=new WebSocket(url);}catch{return;}
  sockets.set(run.id,socket);
  const current=()=>sockets.get(run.id)===socket;
  socket.on("message",(raw:any,isBinary:boolean)=>{
    if(!current())return;
    if(!isBinary){
      let message:any;
      try{message=JSON.parse(raw.toString());}catch{return;}
      const data=message?.data??{};
      if(typeof data.prompt_id==="string"&&run.remote_id&&data.prompt_id!==run.remote_id)return;
      /* Any message about this job (a node starting, progress, a node finishing) is a sign of life. */
      if(["executing","progress","executed","execution_cached","progress_state"].includes(message?.type))sign(run.id);
      if(message?.type==="executing"){sharedPace.executing(run.id,typeof data.node==="string"?data.node:null);if(data.node===null)done?.(run.id);}  // this socket is this run's own (clientId = run id)
      if(["execution_success","execution_error","execution_interrupted"].includes(message?.type))done?.(run.id);  // the job ended: pick it up now, not at the next timer pass
      if(message?.type==="executed")sharedPace.executed(run.id,typeof data.node==="string"?data.node:null);
      if(message?.type!=="progress")return;
      const value=typeof data.value==="number"?data.value:null,max=typeof data.max==="number"?data.max:null,node=typeof data.node==="string"?data.node:null;
      sharedPace.tick(run.id,node,value,max);  // pace per step, for crawl detection (run-pace.ts)
      const prior=develop.get(run.id);
      develop.set(run.id,prior?{...prior,value,max,node,updatedAt:Date.now()}:{preview:Buffer.alloc(0),contentType:"image/jpeg",value,max,node,seq:0,updatedAt:Date.now()});
      onUpdate?.(run.id);
      return;
    }
    const bytes=Buffer.isBuffer(raw)?raw:Buffer.from(raw as ArrayBuffer);
    if(bytes.length<8||bytes.length>MAX_DEVELOP_PREVIEW_BYTES)return;
    const event=bytes.readUInt32BE(0),format=bytes.readUInt32BE(4);
    if(event!==1||(format!==1&&format!==2))return;
    sign(run.id);
    const prior=develop.get(run.id);
    develop.set(run.id,{
      preview:Buffer.from(bytes.subarray(8)),
      contentType:format===2?"image/png":"image/jpeg",
      value:prior?.value??null,max:prior?.max??null,node:prior?.node??null,
      seq:(prior?.seq??0)+1,updatedAt:Date.now(),
    });
    onUpdate?.(run.id);
  });
  socket.on("close",()=>{if(current())sockets.delete(run.id);});
  socket.on("error",()=>{if(current())sockets.delete(run.id);});
}

export type StallLimits={silentMs:number;maxMs:number};
export function stallLimits(env:NodeJS.ProcessEnv=process.env):StallLimits{
  const minutes=Number(env.CREATIVEFIELD_STALL_SILENT_MINUTES??20),hours=Number(env.CREATIVEFIELD_STALL_MAX_HOURS??3);
  return {silentMs:Number.isFinite(minutes)&&minutes>0?minutes*60_000:0,maxMs:Number.isFinite(hours)&&hours>0?hours*3_600_000:0};
}

/** Whether a running job is stalled, and the sentence the person reads. `listening`: its socket is open, so silence means something. */
export function stallVerdict({now,runningSince,lastSign,listening,limits}:{now:number;runningSince:number;lastSign:number;listening:boolean;limits:StallLimits}):string|null{
  if(limits.maxMs&&now-runningSince>=limits.maxMs)return `Stopped after ${Math.round((now-runningSince)/3_600_000*10)/10} hours of running, far longer than any job should take. The worker was freed so other jobs can run; run it again.`;
  if(limits.silentMs&&listening&&now-lastSign>=limits.silentMs)return `Stopped because the worker showed no progress for ${Math.round((now-lastSign)/60_000)} minutes. It was freed so other jobs can run; run it again.`;
  return null;
}

/** Signs of life per run, kept in memory. The first look at a run starts its grace period. */
export class StallWatch{
  private readonly signs=new Map<string,number>();
  constructor(readonly limits:StallLimits=stallLimits(),private readonly clock:()=>number=Date.now,private readonly pace:PaceBook=sharedPace){}
  sign(runId:string){this.signs.set(runId,this.clock());}
  forget(runId:string){this.signs.delete(runId);}
  /** The verdict for a run the worker reports as running: silent, too long, or crawling (run-pace.ts). */
  check(run:{id:string;updated_at?:Date|string|null;capability_id?:string;worker_id?:string;workspace_id?:string;invocation?:{controls?:Record<string,unknown>}},listening:boolean):string|null{
    const now=this.clock();
    if(!this.signs.has(run.id))this.signs.set(run.id,now);
    const since=run.updated_at?new Date(run.updated_at).getTime():now;
    const stalled=stallVerdict({now,runningSince:Number.isFinite(since)?since:now,lastSign:this.signs.get(run.id)!,listening,limits:this.limits});
    if(stalled)return stalled;
    this.pace.attach(run);
    return this.pace.verdict(run.id,now);
  }
}

/** Stops one stalled job: cancel it on its worker, ask the worker to unload, fail the run with the reason. */
export async function stopStalled(reason:string,steps:{note:()=>Promise<unknown>;cancel:()=>Promise<unknown>;free:()=>Promise<unknown>;fail:(reason:string)=>Promise<unknown>}){
  await steps.note().catch(()=>undefined);
  await steps.cancel().catch(()=>undefined);
  await steps.free().catch(()=>undefined);
  await steps.fail(reason);
}

/** Stage 2: a stopped job that its worker keeps running (a hung node ignores ComfyUI's cancel) holds the card and the
 *  queue. After FROZEN_MS the worker is restarted (worker-restart.ts); a job that ended in the meantime is forgotten. */
export const FROZEN_MS=3*60_000;
export class FrozenJobs{
  private readonly jobs=new Map<string,{origin:string;worker:any;since:number}>();
  constructor(private readonly clock:()=>number=Date.now){}
  /** The first sighting starts the wait; seeing it again keeps that start. */
  add(worker:any,remoteId:string){if(remoteId&&!this.jobs.has(remoteId))this.jobs.set(remoteId,{origin:worker.origin,worker,since:this.clock()});}
  get size(){return this.jobs.size;}
  /** `queue` reads a worker's /queue; `restart` restarts it and says how. */
  async check(queue:(worker:any)=>Promise<{queue_running?:unknown[][]}>,restart:(origin:string,remoteId:string)=>Promise<string>,log:(line:string)=>void=console.warn){
    for(const [remoteId,job] of [...this.jobs]){
      let running:boolean;
      try{running=((await queue(job.worker)).queue_running??[]).some(item=>item?.[1]===remoteId);}catch{continue;}
      if(!running){this.jobs.delete(remoteId);continue;}
      if(this.clock()-job.since<FROZEN_MS)continue;
      this.jobs.delete(remoteId);
      log(`[runs] ComfyUI ${job.origin} kept running stopped job ${remoteId} after its cancel: ${await restart(job.origin,remoteId).catch(error=>`restart failed: ${(error as Error).message}`)}`);
    }
  }
}
