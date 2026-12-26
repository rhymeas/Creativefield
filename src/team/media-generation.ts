/** The full view's details for a project file (MediaViewer `tools.generation`), moved out of TeamApp.tsx.
 *  User 2026-12-05: the details "sometimes" showed only the name. 2,725 of 5,189 pictures and videos here have no run the
 *  old lookup found (uploads, crops, storyboard and canvas-keyframe assemblies, Film Studio files, or a run outside the
 *  first page of a project's runs). Now:
 *    made by a run   -> the run (found by the server from its output, GET assets/:id producer_run_id): model, prompt,
 *                       inputs, settings, Recreate
 *    any other file  -> what the file itself knows: where it came from, size, length, frame rate, sound, file size, date
 *  so the details never come back empty. */
import type {MediaGenerationInfo} from "../ds";
import {assetUrl,workspacePath,type Asset,type Call,type Catalogue,type Run,type Worker} from "./api";
import {generationOf,upscaleModelName} from "./feed-facts";
import {feedMode} from "./media-feed";
import {runFacts} from "./run-facts";
import {isCloudWorker} from "./workspace-drafts";

type AssetWithRun=Asset&{producer_run_id?:string|null};
const num=(value:unknown)=>typeof value==="number"&&Number.isFinite(value)&&value>0?value:undefined;

/** The extra facts a file carries when it is the result of an upscale pass. */
export function upscaleFactsFor(asset:Asset|undefined,titles:Record<string,string>,generation=generationOf(asset)){
  const up=generation?.upscale??generation?.upscaled;
  if(!up?.scale)return [];
  const model=upscaleModelName(up.capabilityId,titles);
  return [{label:"Upscale",value:`×${up.scale}${up.seconds?` · ${up.seconds} s`:""}${generation?.upscale?"":" available"}`},...(model?[{label:"Upscale model",value:model}]:[])];
}
/** A run's input files as tiles, without the mask an automatic edit made for itself. */
export function visibleRunInputs(workspaceId:string,run:Run){
  const review=run.invocation?.maskReviewSnapshot;
  const hiddenId=review?.mode==="automatic_edit"?review.maskAssetId:undefined;
  return Object.entries(run.invocation?.inputs??{})
    .filter(([,id])=>typeof id==="string"&&id&&id!==hiddenId)
    .map(([port,id])=>({src:assetUrl(workspaceId,id),label:port.replaceAll("_"," "),video:/video|clip/i.test(port)}));
}

/** Where a file without a run came from, in the person's words. */
export function fileOrigin(asset:Pick<Asset,"parent_id"|"metadata"|"media_type">):string{
  const m=asset.metadata??{};
  if(m.storyboardRenderId)return asset.media_type==="video"?"Assembled film":"Storyboard still";
  if(m.generatedBy||m.generation)return asset.media_type==="video"?"Made video":"Made picture";
  if(asset.parent_id)return "Made from another file";
  return asset.media_type==="video"?"Added video":"Added picture";
}

/** The facts a file carries about itself. */
export function fileFacts(asset:Pick<Asset,"metadata"|"bytes"|"created_at"|"media_type">):Array<{label:string;value:string}>{
  const m=asset.metadata??{},facts:Array<{label:string;value:string}>=[];
  const w=num(m.width),h=num(m.height),seconds=num(m.durationSeconds),bytes=Number(asset.bytes);
  if(w&&h)facts.push({label:"Size",value:`${w} × ${h}`});
  if(seconds)facts.push({label:"Length",value:`${seconds<10?seconds.toFixed(1):Math.round(seconds)} s`});
  const rate=typeof m.frameRate==="string"?m.frameRate.split("/").map(Number):[];
  if(rate.length===2&&rate[1])facts.push({label:"Frame rate",value:`${Math.round(rate[0]/rate[1]*100)/100} fps`});
  if(asset.media_type==="video"&&typeof m.hasAudio==="boolean")facts.push({label:"Sound",value:m.hasAudio?"Yes":"No"});
  if(bytes>0)facts.push({label:"File size",value:bytes>=2**30?`${(bytes/2**30).toFixed(1)} GB`:`${Math.max(0.1,bytes/2**20).toFixed(1)} MB`});
  return facts;
}

/** The run that made a file, or the run that made the file it was copied from (a crop, an editor save, a resized copy;
 *  up to three steps back). User 2026-12-07: a New view result opened in the full view showed only "Made from another
 *  file", not even its model, because the copy has no run of its own. */
async function producerRun(asset:AssetWithRun,workspaceId:string,call:Call,depth=0,hint?:string):Promise<{run:Run;from:string}|undefined>{
  const generated=(asset.metadata?.generatedBy??asset.metadata?.generation) as {producerRunId?:unknown;runId?:unknown}|undefined;
  const runId=asset.producer_run_id??hint??generated?.producerRunId??generated?.runId;
  const run=typeof runId==="string"?await call<Run>(workspacePath(workspaceId,`runs/${encodeURIComponent(runId)}`)).catch(()=>undefined):undefined;
  if(run&&run.output_ids.includes(asset.id))return {run,from:asset.id};
  if(!asset.parent_id||depth>=3)return undefined;
  const parent=await call<AssetWithRun>(workspacePath(workspaceId,`assets/${encodeURIComponent(asset.parent_id)}`)).catch(()=>undefined);
  return parent?producerRun(parent,workspaceId,call,depth+1):undefined;
}

/** List rows can omit producer_run_id. Only reuse a row when it supplies a producer or a run hint. */
export async function lookupMedia(call:Call,workspaceId:string,assetId:string,known?:AssetWithRun,hint?:string){
  const row=known?.id===assetId?known:undefined;
  const asset=row&&(hint||row.producer_run_id!==undefined)?row:
    await call<AssetWithRun>(workspacePath(workspaceId,`assets/${encodeURIComponent(assetId)}`)).catch(error=>{
      if(row)return row;
      throw error;
    });
  const found=await producerRun(asset,workspaceId,call,0,hint);
  return {asset,found};
}

export function mediaGeneration({workspaceId,assetId,call,catalogue,workers,recreate}:{workspaceId:string;assetId:string;call:Call;catalogue:Catalogue;workers:Worker[];
  recreate?:(run:Run)=>(()=>Promise<void>|void)|undefined}):()=>Promise<MediaGenerationInfo>{
  return async()=>{
    const {asset,found}=await lookupMedia(call,workspaceId,assetId);
    const titles=Object.fromEntries(catalogue.map(item=>[item.id,item.title]));
    const own=[...fileFacts(asset),...upscaleFactsFor(asset,titles)],date=new Date(asset.created_at).toLocaleString();
    if(!found)return {mode:fileOrigin(asset),facts:own,date};
    const {run}=found;
    // Native routes (Dreamina) have no catalogue entry; their run detail names the model.
    const manifest=catalogue.find(item=>item.id===run.capability_id),modelTitle=(run as {modelTitle?:unknown}).modelTitle;
    const model=manifest?.title??(typeof modelTitle==="string"?modelTitle:run.capability_id);
    const controls=run.invocation?.controls??{};
    // The shared fact list (run-facts.ts); the viewer shows the model separately, so it is dropped here.
    const facts=runFacts(run,{model,cloud:!!workers.find(worker=>worker.id===run.worker_id&&isCloudWorker(worker))}).slice(1);
    const known=new Set(facts.map(fact=>fact.label));
    const inputs=visibleRunInputs(workspaceId,run);
    return {model,mode:found.from===assetId?manifest?feedMode(manifest):undefined:fileOrigin(asset),prompt:typeof controls.prompt==="string"?controls.prompt:undefined,
      facts:[...facts,...own.filter(fact=>!known.has(fact.label))],inputs,date:new Date(run.created_at).toLocaleString(),recreate:recreate?.(run)};
  };
}
