/** Details of a thing on the board (the toolbar's Info): the Library's info panel (media-info.tsx) with the file's
 *  record and its run read when it opens, and a material drop's part. A picture made from a run that is gone, or an
 *  upload, still says its size, format, name and date. */
import {useEffect,useState} from "react";
import {workspacePath,type Asset,type Call,type Run} from "../api";
import {MediaInfo} from "../media-info";
import type {DropRecord,MediaItem} from "./board";

export function PictureDetails({call,workspaceId,item,titles,drop}:{call:Call;workspaceId:string;item:MediaItem;titles:Record<string,string>;
  /** The drop that made it, when a material drop did. */drop?:DropRecord}){
  const [asset,setAsset]=useState<Asset>(),[run,setRun]=useState<Run>();
  useEffect(()=>{
    let alive=true;setAsset(undefined);setRun(undefined);
    void call<Asset>(workspacePath(workspaceId,`assets/${encodeURIComponent(item.assetId)}`)).then(found=>{if(alive)setAsset(found);}).catch(()=>undefined);
    if(item.runId&&!item.runId.startsWith("frame-"))void call<Run>(workspacePath(workspaceId,`runs/${encodeURIComponent(item.runId)}`)).then(found=>{if(alive)setRun(found);}).catch(()=>undefined);
    return()=>{alive=false;};
  },[call,workspaceId,item.assetId,item.runId]);
  return <MediaInfo workspaceId={workspaceId} asset={asset} run={run} titles={titles} name={item.name}
    extra={drop?[{label:"Material drop",value:[drop.part||"Part",drop.scale!==1?`texture ×${drop.scale}`:""].filter(Boolean).join(" · ")}]:[]}/>;
}
