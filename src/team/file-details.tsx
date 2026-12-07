/** One file's details, read when they open: its record and the run that made it, shown as the shared info column
 *  (media-info.tsx MediaInfo). The Library's (i) and the Canvas toolbar's Details both show this, in the narrow
 *  details dialog. A file made by a run that is gone, or an upload, still says its size, format and date. */
import {useEffect,useState} from "react";
import {workspacePath,type Asset,type Call,type Run} from "./api";
import {MediaInfo,type InfoFact} from "./media-info";

export function FileDetails({call,workspaceId,assetId,asset:known,runId,titles,name,extra}:{call:Call;workspaceId:string;assetId:string;
  /** The record when the screen already has it (no second read). */asset?:Asset;runId?:string;titles:Record<string,string>;
  /** The file's name on the screen, when it is not the dialog's title. */name?:string;extra?:InfoFact[]}){
  const [asset,setAsset]=useState<Asset|undefined>(known),[run,setRun]=useState<Run>();
  useEffect(()=>{
    let alive=true;setRun(undefined);
    if(!known)void call<Asset>(workspacePath(workspaceId,`assets/${encodeURIComponent(assetId)}`)).then(found=>{if(alive)setAsset(found);}).catch(()=>undefined);
    if(runId)void call<Run>(workspacePath(workspaceId,`runs/${encodeURIComponent(runId)}`)).then(found=>{if(alive)setRun(found);}).catch(()=>undefined);
    return()=>{alive=false;};
  },[call,workspaceId,assetId,runId,known]);
  return <MediaInfo workspaceId={workspaceId} asset={known??asset} run={run} titles={titles} name={name} extra={extra}/>;
}
