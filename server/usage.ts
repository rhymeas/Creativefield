/* Performance view (LATER-2988, user 2026-12-02): what a computer has free right now, and what each workflow used when
   it ran here, so a person can tell whether a workflow fits their machine. Opt-in in the app; the sampler itself only
   reads /system_stats of local workers while one of their runs is running (Comfy Cloud is never asked).

   Per run: not seen -> sampling (the sampler finds it running) -> recorded (it stopped running: one run_usage row).
   A tick a worker does not answer is skipped; a run never measured records nothing. */
import type {FastifyInstance} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {member} from "./auth";
import {pace,paceBaselineLoader,type PaceBook} from "./run-pace";
import {commitState} from "./commit-charge";
import {commitBook,type CommitBook} from "./commit-need";
import {onThisComputer} from "./gpu-lane";
import {systemStats} from "../scripts/comfy-system-stats.mjs";

export type Stats={gpu:string;vramTotal:number|null;vramUsed:number|null;processVram:number|null;ramTotal:number|null;ramUsed:number|null};
const num=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)&&v>=0?v:null;
const used=(total:number|null,free:number|null)=>total!==null&&free!==null&&free<=total?total-free:null;
/** A /system_stats answer: the first graphics card (the one ComfyUI renders on) and system RAM. */
export function readStats(raw:unknown):Stats{
  const value=(raw&&typeof raw==="object"?raw:{}) as {system?:Record<string,unknown>;devices?:Array<Record<string,unknown>>};
  const card=Array.isArray(value.devices)?value.devices.find(d=>d?.type!=="cpu")??value.devices[0]:undefined;
  const vramTotal=num(card?.vram_total),ramTotal=num(value.system?.ram_total);
  return {gpu:typeof card?.name==="string"?card.name.replace(/^cuda:\d+\s*/,"").replace(/\s*:\s*\w+$/,"").slice(0,120):"",
    vramTotal,vramUsed:used(vramTotal,num(card?.vram_free)),processVram:num(card?.torch_vram_total),ramTotal,ramUsed:used(ramTotal,num(value.system?.ram_free))};
}
const max=(a:number|null,b:number|null)=>a===null?b:b===null?a:Math.max(a,b);
export type Peak={workspaceId:string;workerId:string;gpu:string;vramTotal:number|null;vramPeak:number|null;processVramPeak:number|null;ramTotal:number|null;ramPeak:number|null;samples:number};
/** One more sample into a run's peaks. */
export function addSample(peak:Peak|undefined,base:{workspaceId:string;workerId:string},stats:Stats):Peak{
  return {...base,gpu:stats.gpu||peak?.gpu||"",vramTotal:stats.vramTotal??peak?.vramTotal??null,ramTotal:stats.ramTotal??peak?.ramTotal??null,
    vramPeak:max(peak?.vramPeak??null,stats.vramUsed),processVramPeak:max(peak?.processVramPeak??null,stats.processVram),ramPeak:max(peak?.ramPeak??null,stats.ramUsed),samples:(peak?.samples??0)+1};
}

type WorkerRow={id:string;workspace_id:string;origin:string;api_prefix:string};
const statsOf=async(worker:WorkerRow,timeoutMs=1500)=>{
  const response=await systemStats(`${worker.origin}${worker.api_prefix}`,url=>fetch(url,{redirect:"error",signal:AbortSignal.timeout(timeoutMs)}));
  if(!response.ok)throw new Error(`system_stats ${response.status}`);
  return readStats(await response.json());
};

/** Samples every running local run's worker every `everyMs` and records each run's peaks when it stops running. */
/** Also feeds crawl detection (run-pace.ts): the learned pace per workflow comes from run_usage, the live free RAM
 *  from these samples, and each finished run's seconds per step are recorded with its peaks. */
/** And it reads this computer's commit charge (RAM + page file reserved) and RAM in use while a run of a worker here
 *  runs: the growth over the run is how much memory its workflow needs (commit-need.ts,). */
export function startUsageSampler(pool:Pool,everyMs=2000,book:PaceBook=pace,commits:CommitBook=commitBook){
  /* Hosted try-outs have no local ComfyUI workers to sample; skip the 2 s polling loop entirely. */
  if(process.env.GUEST_PER_BROWSER==="1")return {tick:async()=>{},close:()=>{}};
  const peaks=new Map<string,Peak>(),owners=new Map<string,{workerId:string;capabilityId:string}>();let busy=false;
  book.loader??=paceBaselineLoader(pool);
  const tick=async()=>{
    if(busy)return;busy=true;
    try{
      const running=(await pool.query(`SELECT r.id,r.workspace_id,r.capability_id,w.id AS worker_id,w.kind,w.origin,w.api_prefix FROM runs r JOIN workers w ON w.workspace_id=r.workspace_id AND w.id=r.worker_id
        WHERE r.state='running' AND w.kind<>'cloud' AND w.enabled`)).rows as Array<WorkerRow&{worker_id:string;capability_id:string;kind:string}>;
      const here=running.filter(run=>onThisComputer(run)),commit=here.length?await commitState():null;
      for(const run of here){if(commit)commits.sample(run.id,commit.limit-commit.free);owners.set(run.id,{workerId:run.worker_id,capabilityId:run.capability_id});}
      const byWorker=new Map<string,Promise<Stats|null>>();
      for(const run of running){
        let stats=byWorker.get(run.worker_id);
        if(!stats){stats=statsOf({...run,id:run.worker_id}).catch(()=>null);byWorker.set(run.worker_id,stats);}
        const got=await stats;if(got)book.pressure(run.worker_id,got.ramTotal,got.ramUsed);
        if(got&&got.ramUsed!==null&&here.includes(run))commits.sampleRam(run.id,got.ramUsed);
        if(got)peaks.set(run.id,addSample(peaks.get(run.id),{workspaceId:run.workspace_id,workerId:run.worker_id},got));
      }
      const still=new Set(running.map(run=>run.id));
      for(const [runId,peak] of peaks)if(!still.has(runId)){
        peaks.delete(runId);
        const steps=book.summary(runId);book.forget(runId);
        const owner=owners.get(runId);owners.delete(runId);const growth=owner?commits.finished(runId,owner.workerId,owner.capabilityId):undefined,ram=commits.ramFinished(runId);
        await pool.query(`INSERT INTO run_usage(workspace_id,run_id,worker_id,gpu,vram_total,vram_peak,process_vram_peak,ram_total,ram_peak,samples,pace,commit_growth,ram_growth,cold)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT DO NOTHING`,[peak.workspaceId,runId,peak.workerId,peak.gpu,peak.vramTotal,peak.vramPeak,peak.processVramPeak,peak.ramTotal,peak.ramPeak,peak.samples,steps?JSON.stringify(steps):null,growth??null,ram?.growth??null,ram?.cold??null]).catch(()=>undefined);
      }
      /* A run whose worker never answered /system_stats has no peaks row, but its workflow is still loaded there now. */
      for(const [runId,owner] of owners)if(!still.has(runId)){owners.delete(runId);commits.finished(runId,owner.workerId,owner.capabilityId);commits.ramFinished(runId);}
    }catch{/* the database is starting or closing: the next tick tries again */}
    finally{busy=false;}
  };
  const timer=setInterval(()=>void tick(),everyMs);timer.unref();
  return {tick,close:()=>clearInterval(timer)};
}

/** GET usage: each local worker's live numbers, and per workflow what its finished runs used here (median and most). */
export async function usageRoutes(app:FastifyInstance,pool:Pool,title:(capabilityId:string)=>string|undefined=()=>undefined){
  const ws=z.object({workspaceId:z.uuid()}).strict();
  app.get("/api/v1/workspaces/:workspaceId/usage",async request=>{
    const {workspaceId}=ws.parse(request.params);await member(pool,request,workspaceId);
    const workers=(await pool.query("SELECT id,workspace_id,name,origin,api_prefix FROM workers WHERE workspace_id=$1 AND kind<>'cloud' AND enabled ORDER BY name",[workspaceId])).rows as Array<WorkerRow&{name:string}>;
    /* Workers on one computer share its card and RAM: the host lets the view say each computer once. */
    const host=(origin:string)=>{try{return new URL(origin).hostname;}catch{return origin;}};
    const live=await Promise.all(workers.map(async worker=>({workerId:worker.id,name:worker.name,host:host(worker.origin),...(await statsOf(worker).catch(()=>null)??{offline:true})})));
    const workflows=(await pool.query(`SELECT r.capability_id AS "capabilityId",count(*)::int AS runs,max(u.gpu) AS gpu,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY u.process_vram_peak) AS "processVram",max(u.process_vram_peak) AS "processVramMax",
        percentile_cont(0.5) WITHIN GROUP (ORDER BY u.vram_peak) AS "cardVram",max(u.vram_total) AS "vramTotal",
        percentile_cont(0.5) WITHIN GROUP (ORDER BY u.ram_peak) AS "ram",max(u.ram_total) AS "ramTotal",
        percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM r.updated_at-r.created_at)) AS seconds
      FROM run_usage u JOIN runs r ON r.workspace_id=u.workspace_id AND r.id=u.run_id
      WHERE u.workspace_id=$1 AND r.state='succeeded' GROUP BY r.capability_id ORDER BY max(u.created_at) DESC LIMIT 60`,[workspaceId])).rows
      .map(row=>({...Object.fromEntries(Object.entries(row).map(([k,v])=>[k,typeof v==="string"&&k!=="capabilityId"&&k!=="gpu"?Number(v):v])),title:title(row.capabilityId)}));
    return {live,workflows};
  });
}
