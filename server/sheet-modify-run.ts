import {directSheetPrompt} from "../src/capabilities/character-sheet";
import { readFile } from "node:fs/promises";
import type {Pool,PoolClient} from "pg";
import type {CapabilityBundle,CapabilityManifestV2,Invocation} from "../src/capabilities/types";
import {anchorControlsForSheetModify,buildSheetModifySnapshot,detectAndCropSheetAnchor,isSheetModifyCandidate,pickSheetRebuildTarget,sheetModifyMode} from "./sheet-modify";
import {watchRunCancel} from "./run-cancel-watch";
import type {DiskStore} from "./storage";


type SheetRebuildTarget=NonNullable<Awaited<ReturnType<typeof pickSheetRebuildTarget>>>;
type SavedOutput={id:string;metadata?:unknown};

/** Direct edits upload the original. Only scene placement replaces the source bytes. */
export async function prepareSheetModifyRun(deps:{pool:Pool;store:DiskStore},run:any,worker:any,bundle:CapabilityBundle,assets:any[]):Promise<{invocation:Invocation;overrides:Map<string,{bytes:Buffer;mediaType:string}>}|undefined>{
  if(worker.kind==="cloud")return undefined;
  const sourceAsset=assets.find((asset:any)=>asset.role==="source_image");
  if(!sourceAsset?.storage_key||!sourceAsset.content_type?.startsWith("image/"))return undefined;
  if(!isSheetModifyCandidate(bundle.manifest,run.invocation,(sourceAsset.metadata??null) as Record<string,unknown>|null))return undefined;
  const originalPrompt=String(run.invocation.controls.prompt);
  const mode=sheetModifyMode(originalPrompt)==="scene"?"scene":"direct";
  let bytes:Buffer;
  try{bytes=await readFile(await deps.store.file(run.workspace_id,sourceAsset.storage_key));}catch{return undefined;}
  const watch=watchRunCancel(deps.pool,run);
  let detected:Awaited<ReturnType<typeof detectAndCropSheetAnchor>>;
  try{
    detected=await detectAndCropSheetAnchor({
      pool:deps.pool,
      workspaceId:run.workspace_id,
      assetId:sourceAsset.id,
      sha256:String(sourceAsset.sha256??""),
      metadata:(sourceAsset.metadata??null) as Record<string,unknown>|null,
      runWorker:{id:worker.id,origin:worker.origin,api_prefix:worker.api_prefix},
      bytes, wholeSheet:mode==="direct",
      signal:watch.signal,
    });
  }finally{watch.stop();}
  if(detected.kind!=="sheet")return undefined;
  const snapshot=buildSheetModifySnapshot(mode,originalPrompt,sourceAsset.id,detected.box,run.invocation?.controls?.megapixels);
  const controls={...run.invocation.controls,prompt:directSheetPrompt(originalPrompt)};
  for(const c of bundle.manifest.controls){
    if(c.id==="refine_faces")controls.refine_faces=false;
    if(c.id==="keep_unchanged")controls.keep_unchanged=0;
  }
  const stage1Invocation:Invocation={
    ...run.invocation,
    controls:mode==="direct"?controls:anchorControlsForSheetModify(bundle.manifest,run.invocation?.controls??{},mode),
    sourceSize:{width:detected.width,height:detected.height},
    sheetModify:snapshot,
  };
  await deps.pool.query("UPDATE runs SET invocation=invocation||jsonb_build_object('sheetModify',$3::jsonb),updated_at=now() WHERE workspace_id=$1 AND id=$2",[run.workspace_id,run.id,JSON.stringify(snapshot)]);
  run.invocation={...run.invocation,sheetModify:snapshot};
  if(mode==="direct")return {invocation:stage1Invocation,overrides:new Map()};
  const overrides=new Map<string,{bytes:Buffer;mediaType:string}>([[sourceAsset.id,{bytes:detected.bytes,mediaType:detected.mediaType}]]);
  console.info(`[sheet-modify] ${run.id}: detected character sheet (mode=${mode}, box=${detected.box.join(",")}), cropping front anchor ${detected.width}x${detected.height}`);
  return {invocation:stage1Invocation,overrides};
}

/** At publication: Stage 1's anchor is hidden until Stage 2 has drawn the sheet from it; Stage 2's sheet says where it came from. */
export async function markSheetOutputs(pool:Pool,catalogue:CapabilityBundle[],run:any,manifest:CapabilityManifestV2,declaredMedia:string,saved:SavedOutput[]){
  const sheetRebuild=run.invocation?.sheetRebuild as Invocation["sheetRebuild"];
  const sheetRebuildTarget=declaredMedia==="image"&&run.invocation?.sheetModify?.mode==="rebuild"&&saved.length>0
    ?await pickSheetRebuildTarget(pool,catalogue,run,manifest,saved[0].id)
    :undefined;
  if(run.invocation?.sheetModify?.mode==="direct"&&declaredMedia==="image"){
    for(const output of saved)output.metadata={...(output.metadata as Record<string,unknown>),characterSheet:true,sheetFrom:run.invocation.sheetModify.sourceAssetId};
  }
  if(sheetRebuildTarget&&saved.length>0){
    saved[0].metadata={...(saved[0].metadata as Record<string,unknown>),libraryHidden:true,sheetAnchor:true,sheetRebuildPending:true};
  }
  if(sheetRebuild&&declaredMedia==="image"&&saved.length>0){
    saved[0].metadata={...(saved[0].metadata as Record<string,unknown>),characterSheet:true,sheetFrom:sheetRebuild.anchorAssetId};
  }
  return {sheetRebuild,sheetRebuildTarget};
}

/** Inside the publication: Stage 2's sheet goes in front of the run that asked for it, and its anchor stops waiting. */
export async function publishSheetRebuild(client:PoolClient,run:any,saved:SavedOutput[],sheetRebuild:Invocation["sheetRebuild"]){
  if(!sheetRebuild||!saved.length)return;
  await client.query("UPDATE runs SET output_ids=$1::jsonb||output_ids,updated_at=now() WHERE workspace_id=$2 AND id=$3 AND state='succeeded'",[JSON.stringify([saved[0].id]),run.workspace_id,sheetRebuild.parentRunId]);
  await client.query("UPDATE assets SET metadata=metadata-'sheetRebuildPending' WHERE workspace_id=$1 AND id=$2",[run.workspace_id,sheetRebuild.anchorAssetId]);
}

/** After publication: queue Stage 2 on its worker; if that cannot be queued, Stage 1's anchor is shown instead. */
export async function queueSheetRebuild(pool:Pool,run:any,target:SheetRebuildTarget,anchorAssetId:string,queue:(run:any,key:string,stamp:(invocation:Invocation)=>void)=>Promise<void>){
  try{
    await queue({...run,worker_id:target.workerId},`sheet-rebuild:${run.id}`,invocation=>{
      invocation.sheetRebuild={validationVersion:1,contract:"sheet_rebuild_v1",parentRunId:run.id,anchorAssetId};
    });
    console.info(`[sheet-modify] ${run.id}: queued Stage 2 sheet rebuild on ${target.bundle.manifest.id} (${target.workerId})`);
  }catch(error){
    console.warn(`[sheet-modify] ${run.id}: Stage 2 sheet rebuild could not be queued, revealing Stage 1 anchor: ${(error as Error).message}`);
    await pool.query("UPDATE assets SET metadata=metadata-'libraryHidden'-'sheetRebuildPending' WHERE workspace_id=$1 AND id=$2",[run.workspace_id,anchorAssetId]).catch(()=>{});
  }
}
