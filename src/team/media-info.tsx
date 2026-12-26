/** What a file's info panel says, in one place for the Library's full view and the canvas's Details: the model, the
 *  pictures that went in, the prompt, the run's facts, and the file's own (size, format). */
import type {ReactNode} from "react";
import {MediaViewerInfo,Meta} from "../ds";
import {type Asset,type Run} from "./api";
import {assetFormat} from "./feed-facts";
import {fileOrigin,upscaleFactsFor,visibleRunInputs} from "./media-generation";
import {jobQueueTitle} from "./job-queue";
import {runFacts} from "./run-facts";

export type InfoFact={label:string;value:ReactNode};

/** Everything known about one file: its run when it was made here (model, inputs, prompt, settings, time), the file's
 *  size and format, and `extra` facts the screen knows (a material drop's part and material). An uploaded file says so. */
export function MediaInfo({workspaceId,asset,run,titles,name,extra=[]}:{workspaceId:string;asset?:Asset;run?:Run;titles:Record<string,string>;
  /** The file's name on the screen. */name?:string;extra?:InfoFact[]}){
  if(!asset)return <Meta>Loading details…</Meta>;
  const format=assetFormat(asset),model=run?jobQueueTitle(run.capability_id,titles):undefined;
  const facts:InfoFact[]=[...extra,...(format?[{label:"File",value:format}]:[]),...(name?[{label:"Name",value:name}]:[]),
    ...upscaleFactsFor(asset,titles),...(run&&model?runFacts(run,{model}).slice(1):[])];
  return <MediaViewerInfo mode={run?undefined:fileOrigin(asset)} model={model} inputs={run?visibleRunInputs(workspaceId,run):[]}
    prompt={String(run?.invocation?.controls?.prompt??"")} facts={facts}
    date={new Date(run?.created_at??asset?.created_at??Date.now()).toLocaleString()}/>;
}
