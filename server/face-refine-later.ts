/** The small-face refine (face-eye-refine.ts) after a still is published, not before.
 *
 *  Before, the refine ran inside the run's import: a SAM face search plus an H3 redraw on another local worker held
 *  the finished still back for 35 to 45 s (runs 2f2e4b25, 7f1945db: ComfyUI done, then 31.6 s and 39.7 s of redraw,
 *  both redraws rejected by the guard), and it held every other run's reconcile pass with it. Now the still is
 *  published the moment ComfyUI finishes; the refine follows in the background, one at a time.
 *
 *  - No redraw kept (most stills): only the original asset's `faceEyeRefine` record is filled in.
 *  - Redraw kept: the refined still becomes a new asset (parent = the published still; served bytes are immutable)
 *    and goes in front of the run's outputs, as a chained upscale does. The original stays.
 *  - While a refine runs it holds the graphics-card lane on this computer (`faceRefineHolding`), as the old inline
 *    refine did by blocking the pass; the hold ends by itself after FACE_REFINE_HOLD_MS so it can never stick. */
import type {FaceRefineMode} from "../src/capabilities/types";
import {createReadStream} from "node:fs";
import type {Pool} from "pg";
import {transaction} from "./db";
import {newId} from "./crypto";
import {withRefinedFaces,type FaceEyeRefineRecord} from "./face-eye-refine";
import type {ImageMetadata} from "./image-media";
import type {DiskStore} from "./storage";
import {GPU_BUSY_STATES} from "./gpu-lane";

export const FACE_REFINE_PENDING:FaceEyeRefineRecord={applied:false,reason:"after_publish"};
/** Longest a background refine holds the card lane (its own budget is 120 s plus request timeouts). */
export const FACE_REFINE_HOLD_MS=4*60_000;

export type RefineRun={id:string;workspace_id:string;project_id:string;created_by:string;worker_id?:string|null;capability_id:string;invocation?:{controls?:Record<string,unknown>}|null;faceRefine?:FaceRefineMode;/** Parent run whose Canvas card receives the refined output when refining a chained Stage 2 result. */parentRunId?:string};
export type PublishedStill={id:string;key:string;name:string;contentType?:string;metadata?:unknown};
export type RefineDeps={pool:Pool;store:DiskStore;refine?:typeof withRefinedFaces;now?:()=>number};

let queue:Promise<void>=Promise.resolve();
const active=new Map<number,number>();
let nextJob=0;
/** Fast next run (opt-in per person, users.fast_next_run, user 2026-12-17): the face search does not hold the card, so
 *  the next picture starts at once; only a head redraw holds it. While the search runs, its ComfyUI is named here so the
 *  lane neither waits for nor unloads it (gpu-lane-open.ts). Off: the whole refine holds the card, as before. */
let searching:{origin:string;since:number}|undefined;
export const faceSearchOrigin=(now=Date.now()):string|undefined=>searching&&now-searching.since<FACE_REFINE_HOLD_MS?searching.origin:undefined;
const fastNextRun=async(pool:Pool,userId:string)=>((await pool.query("SELECT fast_next_run FROM users WHERE id=$1",[userId]).catch(()=>({rows:[]}))).rows[0] as {fast_next_run?:boolean}|undefined)?.fast_next_run===true;
/** A redraw in fast mode may start only while no run of another ComfyUI holds the card (two models on one card). */
const cardFreeFor=async(pool:Pool,workerId:string|null|undefined)=>!(await pool.query("SELECT 1 FROM runs WHERE state = ANY($1) AND worker_id IS DISTINCT FROM $2 LIMIT 1",[[...GPU_BUSY_STATES],workerId??null]).catch(()=>({rows:[{}]}))).rows.length;

/** The face refine a run gets: the model's manifest field, unless the run asked for none (control `refine_faces`
 *  false: a Quick upscale or menu upscale tile, whose detail the app transfers itself; refining it too overdrew the
 *  eyes and lips, user 2026-12-10).
 *  H3 Image Lite intentionally omits faceRefine. The eye pass in face-eye-refine.ts can load the 32B text
 *  encoder and a second H3 picture model after publication. Keep this opt-in until a Lite pass can reuse
 *  its small reader and picture weights within the same VRAM budget. */
export const faceRefineFor=(manifest:FaceRefineMode|undefined,controls:Record<string,unknown>|undefined):FaceRefineMode|undefined=>controls?.refine_faces===false?false:manifest;

/** Whether a background refine still holds this computer's graphics card (for the gpu lane). */
export function faceRefineHolding(now=Date.now()):boolean{
  for(const [job,since] of active){if(now-since<FACE_REFINE_HOLD_MS)return true;active.delete(job);}
  return false;
}

/** Queue the refine of a run's published stills. Never throws; the returned promise is for tests. */
export function refineFacesAfterPublish(deps:RefineDeps,run:RefineRun,stills:PublishedStill[]):Promise<void>{
  const job=nextJob++,now=deps.now??Date.now;
  active.set(job,now());  // held from the start; the fast next run lets go once the person's setting is read
  const prev=queue;
  const work=fastNextRun(deps.pool,run.created_by).then(async on=>{
    if(on)active.delete(job);
    await prev;
    const hooks:RefineHooks=on?{fastNextRun:true,onSearch:origin=>{searching={origin,since:now()};},
      beforeRedraw:async()=>{searching=undefined;if(!(await cardFreeFor(deps.pool,run.worker_id)))return false;active.set(job,now());return true;}}:{};
    if(!on)active.set(job,now());  // the hold counts from the start of this job, not from when it was queued
    for(const still of stills)await refineOne(deps,run,still,hooks);
  }).catch(error=>{console.warn(`[eye-refine] ${run.id}: after-publish refine failed: ${(error as Error)?.message??error}`);})
    .finally(()=>{active.delete(job);searching=undefined;});
  queue=work;
  return work;
}

type RefineHooks={fastNextRun?:boolean;onSearch?:(origin:string)=>void;beforeRedraw?:()=>Promise<boolean>};
async function refineOne(deps:RefineDeps,run:RefineRun,still:PublishedStill,hooks:RefineHooks):Promise<void>{
  const meta=(still.metadata??{}) as Partial<ImageMetadata>&Record<string,unknown>;
  const filename=await deps.store.file(run.workspace_id,still.key);
  const seed=Number(run.invocation?.controls?.seed);
  const refined=await (deps.refine??withRefinedFaces)({pool:deps.pool,workspaceId:run.workspace_id,preferredWorkerId:run.worker_id,...hooks},filename,(still.contentType??"image/png") as ImageMetadata["contentType"],
    {capabilityId:run.capability_id,width:Number(meta.width),height:Number(meta.height),hasAlpha:Boolean(meta.hasAlpha),seed,faceRefine:run.faceRefine},
    output=>deps.store.put(run.workspace_id,createReadStream(output)));
  const record=refined.faceEyeRefine;
  const note=(id:string,value:unknown)=>({sql:"UPDATE assets SET metadata=jsonb_set(COALESCE(metadata,'{}'::jsonb),'{faceEyeRefine}',$3::jsonb) WHERE workspace_id=$1 AND id=$2",args:[run.workspace_id,id,JSON.stringify(value)]});
  if(!refined.result){const n=note(still.id,record);await deps.pool.query(n.sql,n.args);return;}
  const put=refined.result,id=newId();
  const published=await transaction(deps.pool,async client=>{
    const row=(await client.query("SELECT state,output_ids,deleted_at FROM runs WHERE workspace_id=$1 AND id=$2 FOR UPDATE",[run.workspace_id,run.id])).rows[0];
    if(!row||row.state!=="succeeded"||row.deleted_at||!(Array.isArray(row.output_ids)&&row.output_ids.includes(still.id)))return false;  // the run went away or changed: keep it as it is
    await client.query("INSERT INTO assets(id,workspace_id,project_id,name,media_type,content_type,storage_key,sha256,bytes,created_by,parent_id,metadata) VALUES($1,$2,$3,$4,'image',$5,$6,$7,$8,$9,$10,$11)",
      [id,run.workspace_id,run.project_id,still.name,still.contentType??"image/png",put.key,put.sha256,put.bytes,run.created_by,still.id,JSON.stringify({...meta,faceEyeRefine:record,refinedFrom:still.id})]);
    await client.query("UPDATE runs SET output_ids=$1::jsonb||output_ids,updated_at=now() WHERE workspace_id=$2 AND id=$3",[JSON.stringify([id]),run.workspace_id,run.id]);
    if(run.parentRunId&&run.parentRunId!==run.id){
      await client.query("UPDATE runs SET output_ids=$1::jsonb||output_ids,updated_at=now() WHERE workspace_id=$2 AND id=$3 AND state='succeeded'",[JSON.stringify([id]),run.workspace_id,run.parentRunId]);
    }
    const n=note(still.id,{...record,refinedAs:id});await client.query(n.sql,n.args);
    return true;
  });
  if(!published)await deps.store.remove(run.workspace_id,put.key).catch(()=>{});
}
