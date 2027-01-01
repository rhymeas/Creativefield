/* An exact colour on one named object needs no AI edit: the word search finds the object and the app's own recolour
   (src/image/oklab.ts) paints it, saved as a finished run without a worker. Whatever is unclear returns nothing and
   the normal edit runs. Also the run details of the routes that have no workflow. */
import {readFile} from "node:fs/promises";
import {Readable} from "node:stream";
import {Worker} from "node:worker_threads";
import sharp from "sharp";
import type {Pool} from "pg";
import type {CapabilityBundle} from "../src/capabilities/types";
import {EXACT_COLOUR_CAPABILITY as ID,EXACT_COLOUR_TITLE,exactColourRequest,type ExactColour} from "../src/workflow/exact-colour";
import {transaction} from "./db";
import {newId} from "./crypto";
import {DREAMINA_IMAGE_MODELS} from "./dreamina-native";
import type {Painted,PaintJob} from "./exact-recolour-paint";
import {findWeight,searchPictureWords} from "./picture-concepts";
import type {admissionSchema} from "./providers/submission";
import {publicColumns} from "./run-submission";
import type {DiskStore} from "./storage";
import {linkThread} from "./threads";

const PICTURES=["image/png","image/jpeg","image/webp"],MAX_PIXELS=12_500_000;
/* Search (14 s for the first one after a worker start), painting and, if both fail, the normal edit's own wait have to
   fit into the 60 s the screens wait for a run to start (src/team/api.ts). */
const SEARCH_LIMIT_MS=22_000,PAINT_LIMIT_MS=12_000;
const VERSION="1.0.0";

type Admission=Omit<ReturnType<typeof admissionSchema.parse>,"threadId">;
export type ExactRecolour={pool:Pool;store:DiskStore;catalogue:CapabilityBundle[];workspaceId:string;userId:string;body:Admission;threadId?:string;requestHash:string;searchLimitMs?:number;log?:(error:unknown)=>void};

/** One object for "the vase" (the most prominent find), every find for "the chairs". */
const plural=(target:string)=>/(?:[^sui]s|\b(?:people|men|women|children))$/.test(target);

/** One picture at a time: a large one takes seconds of computing and up to a gigabyte. */
let painting:Promise<unknown>=Promise.resolve();
function paintInThread(job:PaintJob,limitMs:number):Promise<Painted>{
  const until=Date.now()+limitMs;
  const mine=painting.then(()=>new Promise<Painted>((resolve,reject)=>{
    const left=until-Date.now();
    if(left<=0)return reject(new Error("Recolouring had to wait too long"));
    const thread=new Worker(new URL("./exact-recolour-thread.mjs",import.meta.url),{workerData:job,execArgv:[]});
    const timer=setTimeout(()=>done(()=>reject(new Error("Recolouring took too long"))),left);
    const done=(answer:()=>void)=>{clearTimeout(timer);void thread.terminate();answer();};
    thread.once("message",result=>done(()=>resolve(result)));
    thread.once("error",error=>done(()=>reject(error)));
    thread.once("exit",code=>done(()=>reject(new Error(`Recolouring stopped (${code})`))));
  }));
  painting=mine.catch(()=>{});
  return mine;
}

/** The recoloured picture as PNG, or nothing when the object is not found or cannot reach the colour this way. */
async function paint(input:ExactRecolour,read:ExactColour,source:Buffer,megapixels?:number){
  const {orientation=1,width=0,height=0}=await sharp(source).metadata();
  if(!width||width*height>MAX_PIXELS)return undefined;
  /* A size chosen clearly above the source is a wish for a larger picture. */
  if(megapixels&&megapixels*1e6>width*height*1.3)return undefined;
  /* The word search reads stored pixels as they lie, so a turned photo is sent upright. */
  const searched=orientation>1?await sharp(source).rotate().jpeg({quality:95}).toBuffer():source;
  const limit=input.searchLimitMs??SEARCH_LIMIT_MS;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const {rows}=await Promise.race([
    searchPictureWords(input.pool,input.workspaceId,{workerId:input.body.workerId,picture:async()=>searched,prompts:[read.target],signal:AbortSignal.timeout(limit)}),
    new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error("The word search took too long")),limit);}),
  ]).finally(()=>clearTimeout(timer));
  const found=rows.flatMap(row=>row.found).sort((a,b)=>findWeight(b)-findWeight(a));
  if(!found.length)return undefined;
  const masks=(plural(read.target)?found:found.slice(0,1)).map(one=>one.mask);
  const {png,width:wide,height:high}=await paintInThread({source,masks,hex:read.hex},PAINT_LIMIT_MS);
  return png?{png:Buffer.from(png),width:wide!,height:high!}:undefined;
}

/** A finished run for "make the armchair #1F6F8B", or undefined: then the caller's normal path answers. */
export async function tryExactRecolour(input:ExactRecolour){
  const {pool,store,workspaceId,userId,body,requestHash}=input;
  const bundle=input.catalogue.find(b=>b.manifest.id===body.capabilityId);
  const asked=body.tracking||body.finish?undefined:exactColourRequest(bundle?.manifest,body.inputs,body.elementInputs,body.controls);
  if(!asked)return undefined;
  const {picture:sourceId,megapixels,...read}=asked;
  const existing="SELECT 1 FROM runs WHERE workspace_id=$1 AND idempotency_key=$2",key=[workspaceId,body.idempotencyKey];
  const started=Date.now();
  let stored:string|undefined,kept=false;
  try{
    if((await pool.query(existing,key)).rowCount)return undefined;
    /* The same wish on the same picture again: another version is wanted, and only the AI edit gives another one. This
       also serves "3 images": the first is exact, the others are the AI's. */
    if((await pool.query("SELECT 1 FROM runs WHERE workspace_id=$1 AND project_id=$2 AND capability_id=$3 AND invocation->'inputs'->>'source_image'=$4 AND invocation->'controls'->>'prompt'=$5 LIMIT 1",[workspaceId,body.projectId,ID,sourceId,body.controls.prompt])).rowCount)return undefined;
    const asset=(await pool.query("SELECT storage_key,content_type FROM assets WHERE workspace_id=$1 AND project_id=$2 AND id=$3 AND media_type='image'",[workspaceId,body.projectId,sourceId])).rows[0];
    if(!asset||!PICTURES.includes(asset.content_type))return undefined;
    const result=await paint(input,read,await readFile(await store.file(workspaceId,asset.storage_key)),megapixels);
    if(!result)return undefined;
    const id=newId(),runId=newId(),saved=await store.put(workspaceId,Readable.from(result.png),id);
    stored=saved.key;
    const invocation={capabilityId:ID,version:VERSION,routeId:ID,inputs:{source_image:sourceId},controls:{prompt:body.controls.prompt},audioPolicy:"mute"};
    const run=await transaction(pool,async client=>{
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${workspaceId}/${body.idempotencyKey}`]);
      if((await client.query(existing,key)).rowCount)return undefined;
      const metadata={width:result.width,height:result.height,sourceAssetIds:[sourceId],exactRecolour:read};
      await client.query("INSERT INTO assets(id,workspace_id,project_id,parent_id,name,media_type,content_type,storage_key,sha256,bytes,created_by,metadata) VALUES($1,$2,$3,$4,$5,'image','image/png',$6,$7,$8,$9,$10)",[id,workspaceId,body.projectId,sourceId,EXACT_COLOUR_TITLE,saved.key,saved.sha256,saved.bytes,userId,JSON.stringify(metadata)]);
      const row=(await client.query(`INSERT INTO runs(id,workspace_id,project_id,created_by,capability_id,capability_version,route_id,state,invocation,request_hash,idempotency_key,output_ids,created_at) VALUES($1,$2,$3,$4,$5,$6,$5,'succeeded',$7,$8,$9,$10,now()-$11*interval '1 millisecond') RETURNING ${publicColumns}`,[runId,workspaceId,body.projectId,userId,ID,VERSION,JSON.stringify(invocation),requestHash,body.idempotencyKey,JSON.stringify([id]),Date.now()-started])).rows[0];
      await client.query("INSERT INTO run_inputs(workspace_id,run_id,asset_id,role) VALUES($1,$2,$3,'source_image')",[workspaceId,runId,sourceId]);
      await client.query("INSERT INTO run_events(workspace_id,run_id,state) VALUES($1,$2,'succeeded')",[workspaceId,runId]);
      return linkThread(client,workspaceId,input.threadId,row);
    });
    kept=!!run;
    return run;
  }catch(error){input.log?.(error);return undefined;}
  /* A lost confirmation can hide a saved run: only a file no asset uses is removed. */
  finally{if(stored&&!kept){const used=await pool.query("SELECT 1 FROM assets WHERE workspace_id=$1 AND storage_key=$2",[workspaceId,stored]).catch(()=>null);if(used?.rowCount===0)await store.remove(workspaceId,stored).catch(()=>{});}}
}

/** Runs of routes without a catalogue entry name what they ran on (run details). */
export function nativeRunFacts(row:{route_id:string;invocation?:any}){
  if(row.route_id===ID)return {modelTitle:EXACT_COLOUR_TITLE};
  if(row.route_id!=="dreamina-native")return {};
  const model=row.invocation?.native?.model;
  return {provider:"dreamina",model,modelTitle:DREAMINA_IMAGE_MODELS[model as keyof typeof DREAMINA_IMAGE_MODELS]?.title};
}
/** Provenance of those routes; undefined for a workflow or provider run. */
export function nativeProvenance(run:{route_id:string;invocation:any}){
  if(run.route_id==="chatgpt-native")return {execution:"native_codex",provider:"chatgpt",model:run.invocation.native.model};
  if(run.route_id==="dreamina-native")return {execution:"native_cli",...nativeRunFacts(run)};
  if(run.route_id===ID)return {execution:"app_server",modelTitle:EXACT_COLOUR_TITLE};
  return undefined;
}
