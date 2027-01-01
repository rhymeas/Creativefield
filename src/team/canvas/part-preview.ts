import {useEffect,useMemo,useRef,useState} from "react";
import {nativePreview,paintPhotoMask} from "../../image/part-photo-preview";
import {pendingPhoto} from "../../image/part-photo-read";
import {assetUrl} from "../api";
import {initialPartPreview,previewHit,type InitialPreview} from "../../image/initial-part-preview";
import type {PartScope} from "../../image/part-read";
import {applyPhotoAlpha} from "../../image/part-photo-map";
import {type PartMap,partMaskReady,cachedMask} from "./material-drop";

// Integrate each cell's overlap in integer coordinates. The 512 to 320
// reduction otherwise skips thin strips or turns them into broken teeth.
function previewCoverage(map:PartMap,bit:number,size:number,rgba:Uint8ClampedArray){
  const n=map.size;
  const starts=Int32Array.from({length:size},(_,i)=>Math.floor(i*n/size));
  const ends=Int32Array.from({length:size},(_,i)=>Math.ceil((i+1)*n/size));
  const sums=new Float64Array(size);
  for(let y=0;y<size;y++){
    sums.fill(0);
    for(let j=starts[y];j<ends[y];j++){
      const dy=Math.min((j+1)*size,(y+1)*n)-Math.max(j*size,y*n);
      const row=j*n;
      for(let x=0;x<size;x++){
        for(let i=starts[x];i<ends[x];i++){
          if(!(map.bits[row+i]&bit))continue;
          const dx=Math.min((i+1)*size,(x+1)*n)-Math.max(i*size,x*n);
          sums[x]+=dx*dy;
        }
      }
    }
    for(let x=0;x<size;x++)rgba[(y*size+x)*4+3]=255*sums[x]/(n*n);
  }
}

// Immediate feedback while the accurate outline is drawn. Never use this
// approximation for Apply, uploads or for deciding which part is underneath.
export function previewPixels(map:PartMap,part:number,size:number){
  const rgba=new Uint8ClampedArray(size*size*4),bit=1<<part;
  if(size!==map.size)previewCoverage(map,bit,size,rgba);
  else for(let i=0;i<map.bits.length;i++)rgba[i*4+3]=map.bits[i]&bit?255:0;
  if(map.photo)applyPhotoAlpha(map,part,size,size,rgba);
  for(let i=0;i<rgba.length;i+=4){
    rgba[i]=rgba[i+1]=rgba[i+2]=rgba[i+3];
    rgba[i+3]=255;
  }
  return rgba;
}
const previews=new WeakMap<PartMap,Map<number,string>>();
function draft(map:PartMap,part:number){
  let parts=previews.get(map);
  if(!parts){parts=new Map();previews.set(map,parts);}
  const hit=parts.get(part);
  if(hit)return hit;
  if(typeof document==="undefined")return;
  const canvas=document.createElement("canvas"),size=Math.min(320,map.size);
  canvas.width=canvas.height=size;
  const ctx=canvas.getContext("2d");
  if(!ctx)return;
  ctx.putImageData(new ImageData(previewPixels(map,part,size),size,size),0,0);
  const url=canvas.toDataURL();
  parts.set(part,url);
  return url;
}

/** Only refine the part where the pointer settles. An older result may
 * populate the cache but can never replace a newer selection. */
export function usePartPreview(key:string|undefined,map:PartMap|undefined,part:number|undefined){
  const [,invalidate]=useState(0);
  const precise=map&&part!==undefined?cachedMask(map,part):undefined;
  useEffect(()=>{
    if(!map||part===undefined||!key||precise)return;
    let live=true;
    const timer=setTimeout(()=>{
      void partMaskReady(key,map,part).then(()=>{if(live)invalidate(i=>i+1);},()=>{});
    },65);
    return()=>{live=false;clearTimeout(timer);};
  },[map,key,part,precise]);
  return precise??(map&&part!==undefined?draft(map,part):undefined);
}

/** Native photos already have exact coverage for every part. Only a
 * confirmed proposal needs a URL for the persistent overlay and effects. */
export function useHoverPreview(key:string|undefined,map:PartMap|undefined,part:number|undefined){
  const draw=useMemo(()=>map&&part!==undefined&&nativePreview(map)
    ?(canvas:HTMLCanvasElement)=>paintPhotoMask(canvas,map,part):undefined,[map,part]);
  const url=usePartPreview(key,draw?undefined:map,part);
  return draw??url;
}

/** A cold hover can paint, but cannot create a drop proposal. Only draft()
 * receives these maps. Never register a part with partMaskReady here. */
export function useInitialPreview(scope:PartScope,assetId:string|undefined,spot:{u:number;v:number}|null){
  const {workspaceId,projectId,workerId}=scope;
  const start=useRef(spot);
  start.current=spot;
  const [shown,setShown]=useState<{key:string;preview:InitialPreview}>();
  const key=[workspaceId,projectId,workerId,assetId].join("/");
  useEffect(()=>{
    setShown(undefined);
    if(!assetId||!workerId||!start.current)return;
    const controller=new AbortController();
    void (async()=>{
      const photo=pendingPhoto(assetUrl(workspaceId,assetId));
      if(photo&&await photo)return;
      if(!controller.signal.aborted&&start.current)await initialPartPreview({workspaceId,projectId,workerId},assetId,start.current,
        ()=>!controller.signal.aborted,preview=>setShown({key,preview}),controller.signal,()=>start.current);
    })();
    return ()=>controller.abort();
  },[workspaceId,projectId,workerId,assetId,key]);
  const hit=spot&&assetId&&shown?.key===key&&previewHit(shown.preview,spot);
  return hit?draft(hit.map,hit.part):undefined;
}
