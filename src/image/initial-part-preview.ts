import {workspacePath} from "../team/api";
import {mapFromBlob,partsAt,type PartMap} from "./part-map";
import type {PartScope} from "./part-read";

type Spot={u:number;v:number};
export type InitialPreview={point?:Spot & {map:PartMap};grid?:PartMap};

const inside=({u,v}:Spot)=>u>=0&&u<1&&v>=0&&v<1;

/** Display only. A precise probe is local to its hit, never carry the
 * enclosing silhouette across the picture when the pointer moves. */
export function previewHit(preview:InitialPreview|undefined,spot:Spot,whole=false){
  if(!preview||!inside(spot))return;
  const {point,grid}=preview;
  const here=point&&Math.hypot(spot.u-point.u,spot.v-point.v)<.025?point.map:undefined;
  for(const map of [here,grid]){
    if(!map)continue;
    const list=partsAt(map,spot.u,spot.v,0);
    const part=whole?list.at(-1):list[0];
    if(part!==undefined)return {map,part};
  }
}

/** Stay out of both mask caches and the worker queue doing final edge cleanup.
 * The point arrives first. A second read reuses its GPU features to give
 * subsequent pointer moves a local lookup while the original grid loads. */
export async function initialPartPreview(scope:PartScope,assetId:string,spot:Spot|undefined,
  current:()=>boolean,show:(preview:InitialPreview)=>void,signal?:AbortSignal,latest?:()=>Spot|null){
  const read=async(at?:Spot)=>{
    const response=await fetch(`/api/v1${workspacePath(scope.workspaceId,"part-grid/preview")}`,{
      method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({projectId:scope.projectId,workerId:scope.workerId,assetId,at:at&&[at.u,at.v]}),
      signal:signal?AbortSignal.any([signal,AbortSignal.timeout(1500)]):AbortSignal.timeout(1500),
    });
    if(!current()||response.status!==200||response.headers.get("X-Part-Kind")!=="preview")return;
    return mapFromBlob(await response.blob());
  };
  try{
    let preview:InitialPreview={};
    // A drag often enters at the edge. Re-probe once on the warm
    // embedding if the pointer moved during that first encode.
    for(let attempt=0;attempt<2&&spot&&inside(spot);attempt++){
      const map=await read(spot);
      if(!map||!current())return;
      preview={point:{u:spot.u,v:spot.v,map}};
      if(map.count)show(preview);
      const next=latest?.();
      if(!next||Math.hypot(spot.u-next.u,spot.v-next.v)<.025)break;
      spot=next;
    }
    if(!current())return;
    const grid=await read();
    if(grid?.count&&current())show({...preview,grid});
  }catch{/* Optional worker, unsupported browser or superseded read. */}
}
