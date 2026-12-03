/** What a file's info panel says, in one place for the Library's full view and the canvas's Details: the model, the
 *  pictures that went in, the prompt, the run's facts, and the file's own (size, format). */
import type {ReactNode} from "react";
import {MediaViewerInfo} from "../ds";
import {assetUrl,type Asset,type Run} from "./api";
import {assetFormat,generationOf,upscaleModelName} from "./feed-facts";
import {jobQueueTitle} from "./job-queue";
import {runFacts} from "./run-facts";

export type InfoFact={label:string;value:ReactNode};

/** The extra facts a file carries when it is the result of an upscale pass. */
export function upscaleFactsFor(asset:Asset|undefined,titles:Record<string,string>):InfoFact[]{
  const generation=generationOf(asset),up=generation?.upscale??generation?.upscaled;
  if(!up?.scale)return [];
  const model=upscaleModelName(up.capabilityId,titles);
  return [{label:"Upscale",value:`×${up.scale}${up.seconds?` · ${up.seconds} s`:""}`},...(model?[{label:"Upscale model",value:model}]:[])];
}
/** A run's input files as tiles, without the mask an automatic edit made for itself. */
export function visibleRunInputs(workspaceId:string,run:Run){
  const review=run.invocation?.maskReviewSnapshot;
  const hiddenId=review?.mode==="automatic_edit"?review.maskAssetId:undefined;
  return Object.entries(run.invocation?.inputs??{})
    .filter(([,id])=>typeof id==="string"&&id&&id!==hiddenId)
    .map(([port,id])=>({src:assetUrl(workspaceId,id),label:port.replaceAll("_"," "),video:/video|clip/i.test(port)}));
}

/** Everything known about one file: its run when it was made here (model, inputs, prompt, settings, time), the file's
 *  size and format, and `extra` facts the screen knows (a material drop's part and material). An uploaded file says so. */
export function MediaInfo({workspaceId,asset,run,titles,name,extra=[]}:{workspaceId:string;asset?:Asset;run?:Run;titles:Record<string,string>;
  /** The file's name on the screen. */name?:string;extra?:InfoFact[]}){
  const format=assetFormat(asset),model=run?jobQueueTitle(run.capability_id,titles):undefined;
  const facts:InfoFact[]=[...extra,...(format?[{label:"File",value:format}]:[]),...(name?[{label:"Name",value:name}]:[]),
    ...upscaleFactsFor(asset,titles),...(run&&model?runFacts(run,{model}).slice(1):[])];
  return <MediaViewerInfo mode={run?undefined:"Uploaded"} model={model} inputs={run?visibleRunInputs(workspaceId,run):[]}
    prompt={String(run?.invocation?.controls?.prompt??"")} facts={facts}
    date={new Date(run?.created_at??asset?.created_at??Date.now()).toLocaleString()}/>;
}
