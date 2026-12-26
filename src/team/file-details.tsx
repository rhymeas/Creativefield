/** One file's details, read when they open: its record and the run that made it, shown as the shared info column
 *  (media-info.tsx MediaInfo). The Library's (i) and the Canvas toolbar's Details both show this, in the narrow
 *  details dialog. A file made by a run that is gone, or an upload, still says its size, format and date. */
import {useEffect,useState} from "react";
import {Meta} from "../ds";
import {lookupMedia} from "./media-generation";
import type {Asset,Call} from "./api";
import {MediaInfo,type InfoFact} from "./media-info";

export function FileDetails({call,workspaceId,assetId,asset:known,runId,titles,name,extra}:{call:Call;workspaceId:string;assetId:string;
  /** The record when the screen already has it (reuse producer information). */asset?:Asset;runId?:string;titles:Record<string,string>;
  /** The file's name on the screen, when it is not the dialog's title. */name?:string;extra?:InfoFact[]}){
  const [result,setResult]=useState<{workspaceId:string;details:Awaited<ReturnType<typeof lookupMedia>>}|null>();
  useEffect(()=>{
    let alive=true;
    setResult(undefined);
    void lookupMedia(call,workspaceId,assetId,known,runId).then(details=>{
      if(alive)setResult({workspaceId,details});
    }).catch(()=>{if(alive)setResult(null);});
    return()=>{alive=false;};
  },[call,workspaceId,assetId,runId,known]);
  const current=result?.workspaceId===workspaceId&&result.details.asset.id===assetId?result.details:undefined;
  if(result===null&&!known)return <Meta>File details unavailable</Meta>;
  return <MediaInfo workspaceId={workspaceId} asset={current?.asset??known} run={current?.found?.run} titles={titles} name={name} extra={extra}/>;
}
