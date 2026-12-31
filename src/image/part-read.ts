/** Reading a picture's parts where the pointer rests, the same way in every workspace (user 2026-12-14: "if we build a
 *  feature at one place, we use the same feature in another workspace"). FotoField quick select and the canvas and chat
 *  material drop each had their own copy of this read: ask the part finder for SAM's levels at a point, decode the
 *  packed map, give it the photo guide and split it by value and colour (part-split.ts). Now both call this. */
import {assetUrl,workspacePath} from "../team/api";
import {guideFromUrl,guideKeyOf,keepParts,partsAt,type PartMap} from "./part-map";
import {trimPhotoSpill} from "./part-split";
import {preloadSplit,workMapFromBlob,workSplitMap} from "./part-work";
import {readPhoto} from "./part-photo-read";
import {constrainPoint,hasMeasuredPart,openingAt} from "./part-photo-map";

export type PartScope={workspaceId:string;projectId:string;workerId:string};

/** A packed map made ready to pick from: its photo guide at its own size (the picture at `url`) and its parts split by
 *  value and colour, read on the picture at 1024 where thin lines show. `guide` is a guide already being read. */
export async function readyMap(map:PartMap,url:string,guide?:Promise<Uint8ClampedArray|undefined>):Promise<PartMap>{
  map.guide=guide&&map.size===1024?await guide:await guideFromUrl(url,map.size);
  map.guideKey=guideKeyOf(url,map.size);
  const detail=map.size===1024?map.guide:await guideFromUrl(url,1024);
  return workSplitMap(map,detail?{rgba:detail,size:1024}:undefined);
}

/** SAM's levels at one point (u, v 0..1 of the picture), ready to pick from; `kind` "grid" when the server answered with
 *  the picture's kept part map instead (cacheOk). Undefined when the worker cannot answer now or the read was aborted. */
export async function readPointMap(
  scope:PartScope,assetId:string,u:number,v:number,
  o:{cacheOk?:boolean;signal?:AbortSignal;fetcher?:typeof fetch}={},
):Promise<{map:PartMap;kind:"grid"|"point"}|undefined>{
  const url=assetUrl(scope.workspaceId,assetId);
  const pu=Math.min(0.9999,Math.max(0,u)),pv=Math.min(0.9999,Math.max(0,v));
  const measured=await readPhoto(url);
  if(o.signal?.aborted)return;
  if(measured?.photo){
    if(o.cacheOk)return {map:measured,kind:"grid"};
    if(hasMeasuredPart(measured.photo.source,pu,pv))
      return {map:keepParts(measured,partsAt(measured,pu,pv,0)),kind:"point"};
    const opening=openingAt(measured.photo.source,pu,pv);
    if(opening)return {map:opening,kind:"point"};
  }
  const guide=o.cacheOk?undefined:guideFromUrl(url,1024);
  if(guide)void guide.then(rgba=>{
    if(rgba&&!o.signal?.aborted)preloadSplit(rgba,1024,{rgba,size:1024});
  });
  const response=await (o.fetcher??fetch)(`/api/v1${workspacePath(scope.workspaceId,"part-grid/point")}`,{
    method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},...(o.signal?{signal:o.signal}:{}),
    body:JSON.stringify({projectId:scope.projectId,assetId,workerId:scope.workerId,u:pu,v:pv,...(o.cacheOk?{cacheOk:true}:{})}),
  }).catch(()=>undefined);
  if(!response?.ok)return undefined;
  const kind:"grid"|"point"=response.headers.get("x-part-kind")==="grid"?"grid":"point";
  const map=await workMapFromBlob(await response.blob()).catch(()=>undefined);
  if(!map?.count||o.signal?.aborted)return undefined;
  const split=await readyMap(map,url,guide);
  if(o.signal?.aborted)return;
  if(kind==="grid")return {map:split,kind};
  const ready=measured?.photo?trimPhotoSpill(constrainPoint(split,measured.photo.source,pu,pv),pu,pv):split;
  /* A point's levels are the parts under the pointer: splitting by value and colour also leaves pieces elsewhere (the
     wall beside the green chair's leg, 2026-12-14), which no workspace may offer for this point. */
  const here=partsAt(ready,pu,pv);
  if(ready.photo&&!here.length)return;
  return {map:here.length?keepParts(ready,here):ready,kind};
}
