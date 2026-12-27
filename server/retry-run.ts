/* "Try again" for a failed run: the server repeats the stored record, so nothing is rebuilt from what a screen knows.
 *
 *  | the run pressed on                       | answer                                                       |
 *  |------------------------------------------|--------------------------------------------------------------|
 *  | already repeated, the repeat still counts | that same run (double press, two tabs, lost answer)          |
 *  | failed or cancelled, no such repeat       | a new run from the stored record; the old one is hidden      |
 *  | anything else                            | refused                                                      |
 *
 *  A paid run (direct provider, or a Comfy Cloud worker) is repeated only for its own maker and only with a new yes in
 *  the body; without it the answer is 428 with the sentence to confirm, and the transaction leaves nothing behind.
 *  While a repeat is still stopping nothing new is started (409): it could still be rendering, and costing.
 *  A result the screen still has to finish (pieces the app cut out and puts back, drop-resume.ts) is repeated only where
 *  the screen says it holds the recipe (`stitch`); otherwise it is refused (422).
 *  A repeat that itself failed or was cancelled no longer counts. What cannot be repeated exactly is refused with a
 *  sentence (422) and the screen opens the tool filled in instead; nothing else is ever run in its place.
 *  A new run keeps the invocation, pinned revision, inputs, graph edit, slate and thread of the old one, and is admitted
 *  with today's checks: workspace role, installed tool, a ready worker, cost consent. */
import type {FastifyInstance} from "fastify";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import type {CapabilityBundle,CapabilityManifestV2,Invocation,WorkerInventory} from "../src/capabilities/types";
import {capabilityReadiness} from "../src/capabilities/readiness";
import {inventoryWhileRestarting} from "../src/capabilities/worker-restart-wait";
import {OWN_KEY_NAMES} from "../src/team/own-keys";
import {isDropPiece,isEditorPiece} from "../src/team/screen-steps";
import {isWorkerStoppedOnPurpose} from "./app-shutdown";
import {member,HttpError,type Principal,type Role} from "./auth";
import {cloudAccountFor} from "./cloud-account";
import {openRouterKey,keepKeyCheck,checkKeys,takeKeyOwner} from "./cloud-keys";
import {cloudInventory,cloudReadiness} from "./cloud-readiness";
import {hashToken,newId} from "./crypto";
import {transaction} from "./db";
import {routeFinishSteps} from "./finish-chain";
import {exactImageArtifactSlotSpecs} from "./image-artifacts";
import {holdOnWorker} from "./kept-draft";
import {maskedEditReadiness} from "./media-tools";
import {admissionSchema,enqueueDirect} from "./providers/submission";
import {inProjectOrLibrary} from "./library-assets";
import type {DirectRegistry} from "./providers/registry";
import {SHARED_GPU_ORIGIN} from "./public-host";
import {canonical,consentSchema,enqueuePreparedRun,publicColumns} from "./run-submission";
import {sdkTransportConfigured} from "./sdk-client";
import {checkFreeRender} from "./shared-gpu";
import type {DiskStore} from "./storage";
import {linkThread} from "./threads";
import {startSoon,type TickGate} from "./tick-gate";
import {loadWorkspaceCatalogue} from "./workflow-imports";

const OPEN="Open its tool to run it again.";
const cannot=(why:string)=>new HttpError(422,`${why} ${OPEN}`);
const OVER=["failed","canceled"];

type Deps={pool:Pool;store:DiskStore;catalogue:CapabilityBundle[];registry:DirectRegistry};

export function retryRunRoutes(app:FastifyInstance,pool:Pool,store:DiskStore,catalogue:CapabilityBundle[],registry:DirectRegistry,ticks:TickGate){
  app.post("/api/v1/workspaces/:workspaceId/runs/:id/retry",async request=>{
    const {workspaceId,id}=z.object({workspaceId:z.uuid(),id:z.uuid()}).parse(request.params),user=await member(pool,request,workspaceId,"creator");
    const {consent,stitch}=z.object({consent:consentSchema.pick({cloudCredits:true}).optional(),stitch:z.boolean().optional()}).strict().parse(request.body??{});
    const scoped=await loadWorkspaceCatalogue(pool,catalogue,workspaceId);
    return startSoon(ticks,await transaction(pool,client=>repeat({pool,store,catalogue:scoped,registry},client,workspaceId,id,user,consent?.cloudCredits===true,stitch===true)));
  });
}

async function repeat(deps:Deps,client:PoolClient,workspaceId:string,id:string,user:Principal&{role:Role},paidYes:boolean,stitches:boolean){
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`retry/${workspaceId}`]);
  const source=(await client.query("SELECT * FROM runs WHERE workspace_id=$1 AND id=$2 FOR UPDATE",[workspaceId,id])).rows[0];
  if(!source)throw new HttpError(404,"Run not found");
  const later=(await client.query(`WITH RECURSIVE later AS (
      SELECT ${publicColumns},deleted_at,invocation->>'retryOf' AS retry_of,invocation->'retryOfAll' AS retry_of_all FROM runs WHERE workspace_id=$1 AND invocation->>'retryOf'=$2
      UNION ALL SELECT ${publicColumns.split(",").map(column=>`r.${column}`).join(",")},r.deleted_at,r.invocation->>'retryOf',r.invocation->'retryOfAll' FROM runs r JOIN later l ON r.workspace_id=$1 AND r.invocation->>'retryOf'=l.id::text
    ) SELECT * FROM later ORDER BY created_at DESC`,[workspaceId,id])).rows;
  const standing=later.find(run=>!run.deleted_at&&!OVER.includes(run.state)&&run.state!=="cancel_requested");
  if(standing){const {deleted_at,retry_of,retry_of_all,...run}=standing;return {...run,retryOf:retry_of,retryOfAll:retry_of_all};}
  if(later.some(run=>run.state==="cancel_requested"))throw new HttpError(409,"The last try is still stopping. Try again in a moment.");
  if(source.deleted_at&&!later.length)throw new HttpError(404,"Run not found");
  if(source.state==="cancel_requested")throw new HttpError(409,"It is still stopping. Try again in a moment.");
  if(!source.deleted_at&&!OVER.includes(source.state))throw new HttpError(409,"This one did not fail, so there is nothing to try again.");

  if((await client.query(`SELECT 1 FROM storyboard_render_shots WHERE workspace_id=$1 AND child_run_id=$2
      UNION ALL SELECT 1 FROM storyboard_still_takes WHERE workspace_id=$1 AND child_run_id=$2
      UNION ALL SELECT 1 FROM video_extension_stages WHERE workspace_id=$1 AND child_run_id=$2
      UNION ALL SELECT 1 FROM pose_previews WHERE workspace_id=$1 AND run_id=$2
      UNION ALL SELECT 1 FROM replace_anchor_reviews WHERE workspace_id=$1 AND run_id=$2 LIMIT 1`,[workspaceId,id])).rowCount
    ||/^(storyboard|storyboard-still|video-extension|pose-preview|replace-anchor):/.test(source.idempotency_key))
    throw cannot("This was one step of something bigger.");
  if(source.transport==="chatgpt"||source.transport==="dreamina")throw cannot("This picture was made with a personal account.");
  const stored=source.invocation as Invocation&Record<string,unknown>;
  const direct=(await client.query<{provider:string}>("SELECT binding->>'provider' AS provider FROM provider_run_bindings WHERE workspace_id=$1 AND run_id=$2",[workspaceId,id])).rows[0];
  const cloud=!direct&&!!(await client.query("SELECT 1 FROM workers WHERE workspace_id=$1 AND id=$2 AND kind='cloud'",[workspaceId,source.worker_id])).rowCount;
  const paid=!!direct||cloud;
  const own=source.created_by===user.id;
  /* A consent is the person's own yes: nobody's cost, camera or voice is agreed to by someone else's press. */
  if(!own&&(paid||Object.values(stored.consent??{}).some(Boolean)))throw cannot("This needs your own confirmation.");
  const bundle=deps.catalogue.find(b=>b.manifest.id===source.capability_id);
  if(!bundle)throw new HttpError(422,"The tool that made this is no longer installed.");
  await assertFilesStand(client,workspaceId,source.project_id,stored);
  await assertNoScreenStep(client,workspaceId,stored,stitches);
  const key=`retry:${id}:${later.filter(run=>run.retry_of===id).length}`,requestHash=hashToken(canonical({retryOf:id}));

  const run=direct?await repeatDirect(deps,client,workspaceId,user.id,source,bundle.manifest,paidYes,key,requestHash)
    :await repeatStored(deps,client,workspaceId,user,source,key,requestHash);
  const repeats={retryOf:id,retryOfAll:[id,...(Array.isArray(stored.retryOfAll)?stored.retryOfAll as string[]:[])]};
  await client.query("UPDATE runs SET invocation=invocation||$3::jsonb,turn_title=$4 WHERE workspace_id=$1 AND id=$2",[workspaceId,run.id,JSON.stringify(repeats),source.turn_title]);
  /* An archived chat takes no new turn: a refusal the screen answers with the tool, not an error it cannot act on. */
  const linked=await linkThread(client,workspaceId,source.thread_id??undefined,run).catch(error=>{throw error instanceof HttpError&&error.statusCode===400?cannot(error.message):error;});
  /* Hidden like DELETE hides it, and only now that the new one exists; someone else's stays unless the role allows. */
  if(user.role==="admin"||own)await client.query("UPDATE runs SET deleted_at=now() WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL AND state IN ('failed','canceled')",[workspaceId,id]);
  /* Asked last, so nothing that cannot be repeated is ever asked for. The throw rolls back: no run, nothing hidden. */
  if(paid&&!paidYes)throw new HttpError(428,direct?paidSentence(direct.provider):CLOUD_SENTENCE);
  const draftAgain=(run as {draftAgain?:boolean}).draftAgain;
  return {...linked,turn_title:source.turn_title,...repeats,...(draftAgain?{draftAgain}:{})};
}

/** The sentence the person agrees to, as the cloud screen words it (CloudRenderStudio). */
const paidSentence=(provider:string)=>provider==="comfy-router"
  ?"This sends the selected media to Comfy Router and its model provider, and spends your Comfy workspace credits. The cost estimate is unavailable. Only continue if you accept the current provider price."
  :`This sends the prompt and selected media to ${OWN_KEY_NAMES[provider]??provider} and spends credits on your own key there. The cost estimate is unavailable.`;

const CLOUD_SENTENCE="This renders on Comfy Cloud and spends credits from your Comfy account. The cost estimate is unavailable.";

/** The stored record alone would deliver a cut-out piece, not the picture the person asked for. */
async function assertNoScreenStep(client:PoolClient,workspaceId:string,invocation:Invocation&Record<string,any>,stitches:boolean){
  const ids=Object.values(invocation.inputs??{});
  if(!ids.length)return;
  const names=(await client.query<{name:string}>("SELECT name FROM assets WHERE workspace_id=$1 AND id=ANY($2::uuid[])",[workspaceId,ids])).rows.map(row=>row.name);
  /* A drop without a mask and without a crop gives the whole picture back: nothing to put back. */
  const drop=(typeof invocation.inputs?.edit_mask==="string"||invocation.cropEdit===true)&&names.some(isDropPiece);
  if(drop&&!stitches)throw new HttpError(422,"This result is put back into your picture by the screen that made it, and that screen no longer has it here. Drop the material on the picture again.");
  if(names.some(isEditorPiece))throw new HttpError(422,"This was one step of an edit that the picture editor finishes itself. Make the change again on the picture.");
}

/** Its start files are still usable as a normal submit would take them: this project's, a library picture, or an
 *  Element's file that belongs to no project. */
async function assertFilesStand(client:PoolClient,workspaceId:string,projectId:string,invocation:Invocation&Record<string,any>){
  const elements=new Set(Object.keys(invocation.elementInputSnapshots??{}));
  for(const [port,assetId] of Object.entries(invocation.inputs??{})){
    const where=elements.has(port)?"(a.project_id=$2 OR a.project_id IS NULL)":inProjectOrLibrary("$2");
    if(!(await client.query(`SELECT 1 FROM assets a WHERE a.workspace_id=$1 AND ${where} AND a.id=$3`,[workspaceId,projectId,assetId])).rowCount)
      throw cannot("A file it started from is no longer in this project.");
  }
}

async function repeatDirect(deps:Deps,client:PoolClient,workspaceId:string,userId:string,source:any,manifest:CapabilityManifestV2,paidYes:boolean,key:string,requestHash:string){
  if(manifest.version!==source.capability_version)throw cannot("Its model was updated since.");
  const invocation=source.invocation as Invocation,inputs={...invocation.inputs},elementInputs:Record<string,{elementId:string;assetId:string}>={};
  for(const [port,snapshot] of Object.entries(invocation.elementInputSnapshots??{})){
    elementInputs[port]={elementId:(snapshot as {elementId:string}).elementId,assetId:inputs[port]};delete inputs[port];
  }
  const guestKey=openRouterKey(workspaceId,userId),checked=guestKey?takeKeyOwner(workspaceId,userId):undefined;
  if(guestKey){const account=await cloudAccountFor(deps.pool,workspaceId,guestKey).catch(()=>undefined);if(typeof account?.credits==="number"&&account.credits<=0)throw new HttpError(402,"Your Comfy credits are used up. Add credits in your Comfy account, then try again.");}
  const body=admissionSchema.parse({projectId:source.project_id,idempotencyKey:`repeat-${newId()}`,capabilityId:source.capability_id,version:source.capability_version,routeId:source.route_id,
    inputs,elementInputs,controls:invocation.controls,audioPolicy:invocation.audioPolicy,...(invocation.consent||paidYes?{consent:{...invocation.consent,...(paidYes?{cloudCredits:true}:{})}}:{})});
  return enqueueDirect(client,deps.catalogue,deps.registry,workspaceId,userId,{...body,idempotencyKey:key},requestHash,storageKey=>deps.store.file(workspaceId,storageKey),undefined,checked);
}

type WorkerRow={id:string;origin:string;api_prefix:string|null;kind:string;enabled:boolean;inventory:WorkerInventory|null;checked_at:Date|null};

/** Why this worker cannot take the run now; nothing when it can. Judged as a normal submit judges it. */
function notReady(worker:WorkerRow,manifest:CapabilityManifestV2,routeId:string,presetId?:string):string|undefined{
  if(worker.kind==="cloud"){
    if(!sdkTransportConfigured(worker as never))return "Comfy Cloud is not connected.";
    const cloud=cloudReadiness(manifest,routeId,cloudInventory(worker as never));
    return cloud.state==="ready"?undefined:cloud.reasons.join(" ");
  }
  const inventory:WorkerInventory=structuredClone(worker.inventory??{online:false,nodes:[],models:[],credentials:[]});
  if(!worker.checked_at||Date.now()-new Date(worker.checked_at).getTime()>5*60*1000)inventory.online=false;
  const restarting=isWorkerStoppedOnPurpose(worker.origin)?undefined:inventoryWhileRestarting({...worker,inventory} as never,Date.now());
  if(restarting)Object.assign(inventory,restarting);
  const readiness=capabilityReadiness(manifest,routeId,inventory,presetId);
  return readiness.state==="ready"?undefined:readiness.reasons.join(" ");
}

async function repeatStored(deps:Deps,client:PoolClient,workspaceId:string,user:Principal,source:any,key:string,requestHash:string){
  const userId=user.id;
  const revision=(await client.query("SELECT manifest FROM workflow_revisions WHERE workspace_id=$1 AND id=$2",[workspaceId,source.workflow_revision_id])).rows[0];
  if(!revision)throw cannot("The exact workflow it used is gone.");
  const manifest=revision.manifest as CapabilityManifestV2;
  const invocation=structuredClone(source.invocation) as Invocation&Record<string,any>;
  /* Written while the run was being sent, not asked for: left in, the sheet step would be skipped. */
  delete invocation.sheetModify;
  if(manifest.mediaContract?.kind==="aligned_video_mask_v1"){
    const tools=await maskedEditReadiness();
    if(tools.state!=="ready")throw new HttpError(422,tools.instructions);
  }
  const workers=(await client.query<WorkerRow>("SELECT * FROM workers WHERE workspace_id=$1 ORDER BY (id=$2) DESC,id",[workspaceId,source.worker_id])).rows;
  const first=workers.find(row=>row.id===source.worker_id);
  /* Its own ComfyUI first; else another of the same kind (this computer never turns into a paid one, nor back). */
  const usable=workers.filter(row=>row.enabled&&(row.kind==="cloud")===(first?.kind==="cloud")&&(row.id===source.worker_id||row.origin!==SHARED_GPU_ORIGIN));
  const worker=usable.find(row=>!notReady(row,manifest,source.route_id,invocation.presetId));
  if(!worker)throw new HttpError(422,(first?.enabled&&notReady(first,manifest,source.route_id,invocation.presetId))||"The ComfyUI that made this is not available.");
  /* Signed out: work already going still finishes, but nothing new starts on that key (the same rule as a normal submit). */
  const keys=worker.kind==="cloud"?checkKeys(workspaceId):undefined;
  keys?.(userId);

  /* Refused here, with the free renders used up, before a run is written or the failed one hidden. */
  if(worker.origin===SHARED_GPU_ORIGIN)await checkFreeRender(user,client);
  let draftAgain=false;
  if(invocation.keptDraft){
    const {load,save}=invocation.keptDraft;
    const kept=load&&worker.id===source.worker_id&&await holdOnWorker(`${worker.origin}${worker.api_prefix??""}`,load);
    /* The draft is gone from the worker: it is sampled again with the same seed, and the answer says so. */
    draftAgain=!!load&&!kept;
    invocation.keptDraft={...(kept?{load}:{}),...(save?{save:newId()}:{})};
  }
  if(invocation.outputAssetId)invocation.outputAssetId=newId();
  /* Later finishing steps run where the tool is ready today, and with the same tools. */
  const local=[worker,...workers.filter(row=>row.enabled&&row.kind!=="cloud"&&row.id!==worker.id)];
  const readyOn=(step:CapabilityBundle)=>local.find(row=>step.manifest.routes.some(route=>route.execution==="local_comfy"&&!notReady(row,step.manifest,route.id)))?.id;
  const reroute=(steps:NonNullable<Invocation["finishAfter"]>)=>{
    const routed=routeFinishSteps(steps,deps.catalogue,readyOn);
    if(routed.some((step,index)=>step.capabilityId!==steps[index].capabilityId))throw cannot("One of its finishing steps is not available now.");
    return routed.map((step,index)=>({...steps[index],workerId:step.workerId}));
  };
  if(invocation.finishAfter?.length)invocation.finishAfter=reroute(invocation.finishAfter);
  if(invocation.finishChain?.rest.length)invocation.finishChain={...invocation.finishChain,rest:reroute(invocation.finishChain.rest)};

  const prepared={projectId:source.project_id,workerId:worker.id,revisionId:source.workflow_revision_id,invocation,
    ...(manifest.imageArtifacts?{imageArtifactSpecs:exactImageArtifactSlotSpecs(manifest.imageArtifacts)}:{})};
  if(keys)keepKeyCheck(prepared,keys);
  const run=await enqueuePreparedRun(client,workspaceId,userId,prepared,key,requestHash,{scene:source.scene??1,shot:source.shot??1});
  await client.query(`INSERT INTO run_graph_edits(workspace_id,run_id,source_run_id,original_graph,edited_graph)
    SELECT workspace_id,$3,source_run_id,original_graph,edited_graph FROM run_graph_edits WHERE workspace_id=$1 AND run_id=$2`,[workspaceId,source.id,run.id]);
  /* Its picture shows again after a failed sheet step; while this one draws the sheet, it is hidden again. */
  if(invocation.sheetRebuild)await client.query(`UPDATE assets SET metadata=metadata||'{"libraryHidden":true,"sheetRebuildPending":true}'::jsonb WHERE workspace_id=$1 AND id=$2`,[workspaceId,invocation.sheetRebuild.anchorAssetId]);
  return draftAgain?{...run,draftAgain}:run;
}
