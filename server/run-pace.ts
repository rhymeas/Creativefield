/* Crawl detection (user 2026-12-04, after a part-grid job crawled for 8.8 hours under memory pressure): a job that still
   reports progress, but far slower than it usually does on this computer, is stopped within minutes instead of hours.
   run-watch.ts's silence and 3-hour rules cannot see it: every slow step is still a sign of life.

   Model, per running job:
     signal    seconds per progress step of the node that is running (ComfyUI "progress" messages, run-watch.ts)
     expected  learned: median, over this workflow's last successful runs on this worker, of seconds per step per work
               unit (megapixels x frames), times this run's work; or, with no history, this run's own first healthy steps
     evidence  a one-sided log-CUSUM (Page's test): S = max(0, S + ln(step/expected) - ln(K)), K the tolerated slowdown;
               the step still in progress counts as evidence too, so a step that never ends alarms
     verdict   crawling when S >= ln(EVIDENCE) AND the projected time lost is at least MIN_LOSS; noise and short jobs pass
     reason    with free RAM below the start threshold (memory-guard.ts) the reason says "not enough memory", which offers
               the existing smaller retry (src/capabilities/memory-rescue.ts); otherwise "slower than usual"
   States: watching -> (evidence >= limit and loss >= limit) -> crawling -> stopped by the executor (cancel that one job,
   unload the worker, fail the run with the reason). Learned pace is recorded per finished run in run_usage (usage.ts).
   Limits: CREATIVEFIELD_PACE_TOLERANCE (3), CREATIVEFIELD_PACE_EVIDENCE (100), CREATIVEFIELD_PACE_MIN_LOSS_MINUTES (5);
   a tolerance of 0 turns the rule off. */
import type {Pool} from "pg";
import {MIN_FREE_RAM_SHARE} from "./memory-guard";

export type PaceLimits={tolerance:number;evidence:number;minLossMs:number;minObservedMs:number};
export function paceLimits(env:NodeJS.ProcessEnv=process.env):PaceLimits{
  const read=(name:string,fallback:number)=>{const v=Number(env[name]??fallback);return Number.isFinite(v)&&v>=0?v:fallback;};
  return {tolerance:read("CREATIVEFIELD_PACE_TOLERANCE",3),evidence:Math.max(2,read("CREATIVEFIELD_PACE_EVIDENCE",100)),minLossMs:read("CREATIVEFIELD_PACE_MIN_LOSS_MINUTES",5)*60_000,minObservedMs:read("CREATIVEFIELD_PACE_MIN_OBSERVED_SECONDS",60)*1000};
}

/** How much work a run's settings ask for, in megapixel-frames: the size of every step's latent, roughly. */
export function workUnits(controls:Record<string,unknown>|undefined):number{
  const c=controls??{},n=(v:unknown)=>{const x=Number(v);return Number.isFinite(x)&&x>0?x:undefined;};
  let px=n(c.width)&&n(c.height)?n(c.width)!*n(c.height)!:n(c.megapixels)?n(c.megapixels)!*1e6:undefined;
  if(!px)for(const [k,v] of Object.entries(c)){const m=/resolution|size/i.test(k)&&typeof v==="string"?/(\d+)\s*[x×]\s*(\d+)/i.exec(v):null;if(m){px=Number(m[1])*Number(m[2]);break;}}
  const seconds=n(c.source_seconds)??n(c.length);
  const frames=n(c.frames)??(seconds&&seconds<=120?seconds*24:1);
  return Math.max(1e-3,(px??1e6)*frames/1e6);
}

const median=(xs:number[])=>{if(!xs.length)return NaN;const s=[...xs].sort((a,b)=>a-b),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2;};

/** Page's one-sided CUSUM on log pace ratios; `open` is the step still in progress (seconds so far), counted only when slow. */
export function cusum(steps:readonly number[],expected:number,tolerance:number,open=0):number{
  const k=Math.log(tolerance);let s=0;
  for(const step of steps)s=Math.max(0,s+Math.log(Math.max(step,1e-6)/expected)-k);
  return open>0?s+Math.max(0,Math.log(open/expected)-k):s;
}

type NodeTrack={max:number;value:number;at:number;steps:number[]};
type RunTrack={nodes:Map<string,NodeTrack>;active?:string;seen:number;work?:number;baseline?:Record<string,number>|null;workerId?:string};
export type PaceSummary={work:number;nodes:Record<string,{s:number;n:number}>};
export type BaselineLoader=(run:{capability_id:string;worker_id:string;workspace_id:string})=>Promise<Record<string,number>|null>;
const SELF=3; // healthy steps that stand in for history
const KEEP_MS=6*3_600_000;

/** Per-run step times and learned baselines, shared by the socket watcher, the executor's check and the usage sampler. */
export class PaceBook{
  private readonly runs=new Map<string,RunTrack>();
  private readonly free=new Map<string,{share:number;at:number}>();
  loader?:BaselineLoader;
  constructor(readonly limits:PaceLimits=paceLimits(),private readonly clock:()=>number=Date.now){}
  private track(runId:string){let t=this.runs.get(runId);if(!t){t={nodes:new Map(),seen:this.clock()};this.runs.set(runId,t);}return t;}

  /** A ComfyUI progress message. The first interval of each node (and of each new pass) is load time and is not a step. */
  tick(runId:string,node:string|null,value:number|null,max:number|null,at=this.clock()){
    if(!node||value===null||max===null||!(max>0))return;
    const t=this.track(runId),n=t.nodes.get(node);t.active=node;
    if(!n||value<=n.value||max!==n.max){t.nodes.set(node,{max,value,at,steps:n&&max===n.max?n.steps:[]});return;}
    const per=(at-n.at)/1000/(value-n.value);
    if(n.value>0)n.steps.push(per);  // value 0 -> first tick: model loading and warm-up, not a step
    n.value=value;n.at=at;
  }
  /** Moving to another node (or end of graph) clears the prior node so inter-node loads cannot count as an open step. */
  executing(runId:string,node:string|null){
    const t=this.runs.get(runId);
    if(t?.active&&t.active!==node)t.active=undefined;
  }
  /** Finishing a node clears `active` even when the node ends early (e.g. EOS on a text/VLM node) without reaching max ticks. */
  executed(runId:string,node:string|null){
    const t=this.runs.get(runId);
    if(t?.active&&(!node||t.active===node))t.active=undefined;
  }
  /** Free RAM share of a worker's computer, from the usage sampler. */
  pressure(workerId:string,ramTotal:number|null,ramUsed:number|null,at=this.clock()){
    if(ramTotal&&ramUsed!==null)this.free.set(workerId,{share:Math.max(0,(ramTotal-ramUsed)/ramTotal),at});
  }
  /** Ties a run to its work and starts loading its baseline (once). */
  attach(run:{id:string;capability_id?:string;worker_id?:string;workspace_id?:string;invocation?:{controls?:Record<string,unknown>}}){
    const t=this.track(run.id);
    if(t.work===undefined)t.work=workUnits(run.invocation?.controls);
    t.workerId??=run.worker_id;
    if(t.baseline===undefined&&this.loader&&run.capability_id&&run.worker_id&&run.workspace_id){
      t.baseline=null;
      this.loader({capability_id:run.capability_id,worker_id:run.worker_id,workspace_id:run.workspace_id}).then(b=>{t.baseline=b;},()=>undefined);
    }
  }
  summary(runId:string):PaceSummary|null{
    const t=this.runs.get(runId);if(!t)return null;
    const nodes:PaceSummary["nodes"]={};
    for(const [id,n] of t.nodes)if(n.steps.length)nodes[id]={s:median(n.steps),n:n.steps.length};
    return Object.keys(nodes).length?{work:t.work??1,nodes}:null;
  }
  forget(runId:string){this.runs.delete(runId);}

  /** The stop reason for a crawling run, or null. */
  verdict(runId:string,now=this.clock()):string|null{
    for(const [id,t] of this.runs)if(now-t.seen>KEEP_MS)this.runs.delete(id);
    const {tolerance,evidence,minLossMs}=this.limits,t=this.runs.get(runId);
    if(!(tolerance>1)||!t?.active)return null;
    const n=t.nodes.get(t.active)!;
    const learned=t.baseline?.[t.active];
    const history=learned&&learned>0?learned*(t.work??1):undefined;
    const own=n.steps.length>SELF?median(n.steps.slice(0,SELF)):undefined;
    const expected=history??own;
    if(!expected)return null;
    const counted=history?n.steps:n.steps.slice(SELF);
    const open=n.value>0&&n.value<n.max?(now-n.at)/1000:0;
    if(cusum(counted,expected,tolerance,open)<Math.log(evidence))return null;
    const observedSlowMs=(counted.reduce((a,b)=>a+Math.max(0,b-expected),0)+Math.max(0,open-expected))*1000;
    if(observedSlowMs<this.limits.minObservedMs)return null;
    const med=median(counted.slice(-3));
    const recent=Math.max(Number.isFinite(med)?med:0,open||0)||expected;
    const remaining=Math.max(0,n.max-n.value);
    const lost=(counted.reduce((a,b)=>a+b,0)-counted.length*expected+Math.max(0,open-expected)+remaining*Math.max(0,recent-expected))*1000;
    if(lost<minLossMs)return null;
    const ratio=Math.round(recent/expected),left=Math.max(1,Math.round(remaining*recent/60)),usual=Math.max(1,Math.round(remaining*expected/60));
    const free=t.workerId?this.free.get(t.workerId):undefined;
    if(free&&now-free.at<120_000&&free.share<MIN_FREE_RAM_SHARE)
      return `Stopped because this computer had not enough memory free (${Math.round(free.share*100)} % of RAM), so the job slowed to ${ratio}× its usual pace: about ${left} min still to go instead of ${usual}. Close other programs or try smaller settings.`;
    return `Stopped because the job ran ${ratio}× slower than it usually does on this computer: about ${left} min still to go instead of ${usual}. The worker was freed so other jobs can run; run it again.`;
  }
}

/** The one book the socket watcher, the executor and the usage sampler share. */
export const pace=new PaceBook();

/** Learned seconds per step per work unit, per node: median over this workflow's last 20 successful runs on this worker. */
export function paceBaselineLoader(pool:Pick<Pool,"query">):BaselineLoader{
  return async run=>{
    const rows=(await pool.query(`SELECT u.pace FROM run_usage u JOIN runs r ON r.workspace_id=u.workspace_id AND r.id=u.run_id
      WHERE u.workspace_id=$1 AND u.worker_id=$2 AND r.capability_id=$3 AND r.state='succeeded' AND u.pace IS NOT NULL
      ORDER BY u.created_at DESC LIMIT 20`,[run.workspace_id,run.worker_id,run.capability_id])).rows as Array<{pace:PaceSummary}>;
    return learnedBaseline(rows.map(r=>r.pace));
  };
}
/** Needs three runs that ran a node before that node has a learned pace. */
export function learnedBaseline(paces:readonly (PaceSummary|null|undefined)[]):Record<string,number>|null{
  const per=new Map<string,number[]>();
  for(const p of paces)if(p&&p.work>0)for(const [id,{s}] of Object.entries(p.nodes??{}))if(s>0)(per.get(id)??per.set(id,[]).get(id)!).push(s/p.work);
  const out:Record<string,number>={};
  for(const [id,xs] of per)if(xs.length>=3)out[id]=median(xs);
  return Object.keys(out).length?out:null;
}
