/** Live develop state of a run: the polled `/develop` answer and its pushed `/develop/stream` (develop-stream.ts).
 *  One payload builder serves both, so a poll and a pushed frame always say the same thing. Split from execution.ts. */
import type {Pool} from "pg";
import type {FastifyInstance} from "fastify";
import {z} from "zod";
import {member, HttpError} from "./auth";
import {stageForNode} from "./develop";
import {scailChunkParts} from "../src/capabilities/replace";
import {chainKeyPrefix, chainPart, type JobPart} from "./progress";
import {DevelopStreamHub} from "./develop-stream";
import type {ExecutionService} from "./execution";

const base="/api/v1/workspaces/:workspaceId";
const item=z.object({workspaceId:z.uuid(),id:z.uuid()});
const ACTIVE=["pending","submitting","submission_unknown","queued","running","cancel_requested"];

/** The steps of one request share the start of their idempotency key; each step is the next part, so a
 *  second run of the same request reads as part 2 instead of a restart. */
async function chainPartOf(pool:Pool,workspaceId:string,key:string|undefined|null):Promise<JobPart|undefined>{
  const prefix=chainKeyPrefix(key);
  if(!prefix||!key)return undefined;
  const keys=(await pool.query("SELECT idempotency_key FROM runs WHERE workspace_id=$1 AND left(idempotency_key,length($2))=$2 ORDER BY created_at,id",[workspaceId,prefix])).rows.map((row:any)=>row.idempotency_key as string);
  return chainPart(keys,key);
}

/** Registers both develop routes and returns the stream hub, which the cancel route closes or nudges. */
export function developRoutes(app:FastifyInstance,pool:Pool,service:ExecutionService):DevelopStreamHub{
  const buildDevelopPayload=async(workspaceId:string,id:string)=>{
    const run=(await pool.query("SELECT state,graph,idempotency_key FROM runs WHERE workspace_id=$1 AND id=$2",[workspaceId,id])).rows[0];
    if(!run)return null;
    const frame=service.developFrame(id);
    // What the job is doing now, and which part of it this is: a window of a chained replace, or the
    // next run of a request that takes several. Both name the part, so a second run of one request
    // reads as the next part instead of starting over.
    const stage=stageForNode(run.graph,frame?.node);
    const part=scailChunkParts(run.graph,frame?.node)??await chainPartOf(pool,workspaceId,run.idempotency_key);
    return {
      active:ACTIVE.includes(run.state),
      ...(run.state==="pending"&&service.waitingForMemory(id)?{waiting:"memory" as const,...(service.memoryNote(id)?{waitingNote:service.memoryNote(id)}:{})}:{}),
      preview:!!frame?.preview.length,value:frame?.value??null,max:frame?.max??null,node:frame?.node??null,
      ...(stage?{stage}:{}),...(part?{part:part.part,parts:part.parts}:{}),
      seq:frame?.seq??0,updatedAt:frame?new Date(frame.updatedAt).toISOString():null,
    };
  };
  const developHub=new DevelopStreamHub(buildDevelopPayload);
  service.setDevelopHooks({onUpdate:id=>developHub.notify(id),onClose:id=>developHub.closeRun(id)});
  app.addHook("preClose",async()=>developHub.close());
  app.get(`${base}/runs/:id/develop`,async request=>{
    const {workspaceId,id}=item.parse(request.params);await member(pool,request,workspaceId);
    const payload=await buildDevelopPayload(workspaceId,id);
    if(!payload)throw new HttpError(404,"Run not found");
    return payload;
  });
  app.get(`${base}/runs/:id/develop/stream`,async(request,reply)=>{
    const {workspaceId,id}=item.parse(request.params);await member(pool,request,workspaceId);
    // The hub is keyed by run id, so the run must belong to this workspace before anyone subscribes to it.
    if(!(await pool.query("SELECT 1 FROM runs WHERE workspace_id=$1 AND id=$2",[workspaceId,id])).rowCount)throw new HttpError(404,"Run not found");
    let unsubscribe:()=>void=()=>{};
    unsubscribe=developHub.subscribe(id,{workspaceId,authorize:()=>member(pool,request,workspaceId),write:chunk=>!reply.raw.destroyed&&reply.raw.write(chunk),close:()=>reply.raw.end()});
    reply.raw.once("close",()=>unsubscribe());
    reply.hijack();
    reply.raw.writeHead(200,{"Content-Type":"text/event-stream; charset=utf-8","Cache-Control":"no-store","X-Accel-Buffering":"no","X-Content-Type-Options":"nosniff"});
    reply.raw.flushHeaders();
  });
  return developHub;
}
