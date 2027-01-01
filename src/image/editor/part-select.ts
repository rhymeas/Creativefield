/** FotoField quick select on the canvas's part grid: every part of the picture from the part grid sidecar
 *  in about half a second, instead of one SAM 3 run per named concept; and, where the pointer rests, SAM's precise levels
 *  at that point (detail, part, whole). A worker without the sidecar answers 404: then the named concepts run as before.
 *  Moved out of ImageEditor.tsx (its object analysis) so the editor stays the composer. */
import {useEffect,useRef} from "react";
import {assetThumbUrl,assetUrl,workspacePath,type Run} from "../../team/api";
import {guideFromSource,guideFromUrl,keepParts,partsAt,type PartMap} from "../part-map";
import {partMaskAt} from "../part-smooth";
import {hitObjectStack,loadPartMap,pickInStack,savePartMap} from "../part-cache";
import {preloadSplit,startMaskWorkers,workMapFromBlob} from "../part-work";
import {refineParts,samePixels,type RefinedMask} from "./part-refinement";
import {readPointMap,type PartScope} from "../part-read";
import {initialPartPreview,previewHit,type InitialPreview} from "../initial-part-preview";
import {pendingPhoto,readPhoto,rememberPhoto} from "../part-photo-read";
import {nativePreview,paintPhotoMask} from "../part-photo-preview";
import {hasMeasuredPart} from "../part-photo-map";
import {firstLevel} from "../part-edges";
import {blankCanvas,loadBitmap} from "./bitmaps";
import {renderDoc} from "./render";
import {imageSignature,QUICK_SELECT_FIRST,quickSelectPlan,sameRegion,type ObjectRegion} from "./region-tools";
import {isVisible,selectedLayer,type Doc} from "./doc";
import {assetIdFromUrl} from "../part-cache";
import type {InpaintRoute} from "./ImageEditor";

const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid=(value:string|undefined):value is string=>!!value&&UUID_RE.test(value);
const TRANSIENT_STATUS=new Set([409,502,503]);

async function readMap(scope:PartScope,path:"part-grid"|"part-grid/box",body:Record<string,unknown>,fetcher:typeof fetch=fetch,signal?:AbortSignal):Promise<{map?:PartMap;status:number}>{
  const response=await fetcher(`/api/v1${workspacePath(scope.workspaceId,path)}`,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({projectId:scope.projectId,workerId:scope.workerId,...body}),...(signal?{signal}:{})}).catch(()=>undefined);
  if(!response)return {status:0};
  if(!response.ok)return {status:response.status};
  return {map:await workMapFromBlob(await response.blob()).catch(()=>undefined),status:response.status};
}
// Opening a Canvas image in FotoField can start both readers on the same
// double click. Share the request and packed PNG decode, never a photo guide.
const grids=new Map<string,ReturnType<typeof readMap>>();
export function directGrid(scope:PartScope,assetId:string,fetcher:typeof fetch=fetch){
  const key=primeKey(scope,assetId);
  const pending=grids.get(key);
  if(pending)return pending;
  const job=readMap(scope,"part-grid",{assetId},fetcher,AbortSignal.timeout(30000))
    .finally(()=>grids.delete(key));
  grids.set(key,job);
  return job;
}

/* Asked to keep each picture's encoding at most once a minute: the worker keeps about 6 pictures, so asking again later
   brings back one that was dropped meanwhile. */
const encodedAsked=new Map<string,number>();
const staged=new Map<string,number>();
/** Session-only warmup. No image, prompt or workflow is submitted. */
export function warmSelector(workspaceId:string,workerId:string,fetcher:typeof fetch=fetch,now=Date.now()){
  const key=workspaceId+"/"+workerId;
  if(!workerId||now-(staged.get(key)??-Infinity)<20_000)return;
  if(staged.size>=32)staged.delete(staged.keys().next().value!);
  staged.set(key,now);
  void fetcher(`/api/v1${workspacePath(workspaceId,"part-grid/warm")}`,{method:"POST",credentials:"same-origin",
    headers:{"Content-Type":"application/json"},body:JSON.stringify({workerId}),signal:AbortSignal.timeout(20000)})
    .then(r=>{if(!r.ok&&staged.get(key)===now)staged.delete(key);})
    .catch(()=>{if(staged.get(key)===now)staged.delete(key);});
}
/** Has the worker read a picture before the pointer rests on it (server part-grid/warm with the asset). A part map from a
 *  cache never reached the worker, so the first resting point read the picture then: 2-2.8 s (2026-12-11). Nothing waits. */
export function keepPictureEncoded(scope:PartScope,assetId:string,fetcher:typeof fetch=fetch,now=Date.now()){
  const key=primeKey(scope,assetId);
  if(!isUuid(assetId)||now-(encodedAsked.get(key)??-Infinity)<60_000)return false;
  encodedAsked.set(key,now);
  if(encodedAsked.size>128)encodedAsked.delete(encodedAsked.keys().next().value!);
  void fetcher(`/api/v1${workspacePath(scope.workspaceId,"part-grid/warm")}`,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({workerId:scope.workerId,projectId:scope.projectId,assetId})}).catch(()=>undefined);
  return true;
}
/** Fetches the full part grid once, retrying once on transient 409/502/503 (sidecar busy or restarting) so temporary hiccups do not fall back to slow concept scans. */
export async function readPartGrid(
  scope:PartScope,assetId:string,current:()=>boolean=()=>true,
  deps:{fetcher?:typeof fetch;wait?:(ms:number)=>Promise<void>;retryDelayMs?:number}={},
):Promise<PartMap|undefined>{
  const fetcher=deps.fetcher??fetch,wait=deps.wait??(ms=>new Promise(resolve=>setTimeout(resolve,ms))),retryDelayMs=deps.retryDelayMs??1500;
  const first=await directGrid(scope,assetId,fetcher);
  if(first.map?.count||!TRANSIENT_STATUS.has(first.status)||!current())return first.map;
  await wait(retryDelayMs);
  if(!current())return undefined;
  return (await directGrid(scope,assetId,fetcher)).map;
}
/** Resolves which region a Quick Select click should apply: prefers the highlighted hover region if still under `(x, y)`, otherwise uses the requested level in the stack. */
export function clickRegionIndex(regions:ReadonlyArray<{alpha:Uint8ClampedArray;area:number}>,x:number,y:number,width:number,height:number,hoveredIndex:number,level:number):number{
  const stack=hitObjectStack(regions,x,y,width,height);
  if(!stack.length)return -1;
  if(hoveredIndex>=0&&stack.includes(hoveredIndex))return hoveredIndex;
  return pickInStack(stack,level).index;
}
/** The picture's own pixels at its full size, where a part's edge is laid onto the picture's edges (part-edge.ts). */
export type FullPicture={rgba:Uint8ClampedArray;width:number;height:number};
/** One part of a map as a FotoField region at the picture's size (white, its alpha the part, a smooth anti-aliased
 *  edge without grid steps (part-smooth.ts) and, given the picture at that size, laid onto its edges). */
const origins=new WeakMap<ObjectRegion,{map:PartMap;part:number}>();
function asRegion(map:PartMap,part:number,width:number,height:number,mask:RefinedMask,label?:string){
  let canvas:HTMLCanvasElement|undefined;
  const region={
    area:mask.area,...(label?{label}:{}),coverageAt:mask.coverageAt,
    get alpha(){return mask.rgba;},
    get canvas(){
      if(!canvas){
        canvas=blankCanvas(width,height);
        if(nativePreview(map)&&width===map.photo!.source.width&&height===map.photo!.source.height)
          paintPhotoMask(canvas,map,part);
        else canvas.getContext("2d")!.putImageData(new ImageData(mask.rgba,width,height),0,0);
      }
      return canvas;
    },
  };
  origins.set(region,{map,part});
  return region;
}
export function pickedRegion(region:ObjectRegion|undefined,u:number,v:number,width:number,height:number){
  if(!region||width!==region.canvas.width||height!==region.canvas.height||u<0||v<0||u>=1||v>=1)return;
  const index=Math.floor(v*height)*width+Math.floor(u*width);
  if(!(region.alpha[index*4+3]>127))return;
  const origin=origins.get(region);
  return origin&&{...origin,region};
}
export function regionOf(map:PartMap,part:number,width:number,height:number,label?:string,picture?:FullPicture):ObjectRegion{
  const mask=partMaskAt(map,part,width,height,picture&&picture.width===width&&picture.height===height?picture.rgba:undefined);
  return asRegion(map,part,width,height,mask,label);
}
// A press can arrive while the worker is making the very first mask.
// Only the newest press for this exact scan can consume the next result.
export const waitingForRegion=new WeakMap<ObjectRegion[],{x:number;y:number;take:()=>boolean}>();

type Focus={at:()=>{x:number;y:number};whole:()=>boolean;show:(index:number)=>void};
// A transient overlay belongs to this scan only. Never append it to the
// array used by hit testing, waiting clicks, material drops or selection.
const onFirstHover=new WeakMap<ObjectRegion[],(spot:{u:number;v:number})=>void>();
const previews=new WeakMap<ObjectRegion[],InitialPreview>();
const painted=new WeakMap<PartMap,{part:number;region:ObjectRegion}>();
export function scanHover(regions:ObjectRegion[],index:number,doc:Pick<Doc,"width"|"height">,at:{x:number;y:number},whole:boolean){
  if(regions.length)return regions[index];
  const spot={u:at.x/doc.width,v:at.y/doc.height};
  const start=onFirstHover.get(regions);
  if(start&&spot.u>=0&&spot.u<1&&spot.v>=0&&spot.v<1){
    onFirstHover.delete(regions);
    start(spot);
  }
  const hit=previewHit(previews.get(regions),spot,whole);
  if(!hit)return;
  const {map,part}=hit,prior=painted.get(map);
  if(prior?.part===part)return prior.region;
  const region=regionOf(map,part,map.size,map.size);
  painted.set(map,{part,region});
  return region;
}

export function nextRegion(map:PartMap,remaining:Set<number>,u:number,v:number,whole:boolean){
  const stack=partsAt(map,u,v,0);
  if(whole)stack.reverse();
  return stack.find(k=>remaining.has(k))??remaining.values().next().value;
}

const regionsOf=async(map:PartMap,width:number,height:number,label?:string,picture?:FullPicture,current=()=>true,regions:ObjectRegion[]=[],focus?:Focus,prepared?:ReturnType<typeof refineParts>)=>{
  const pixels=picture?.width===width&&picture.height===height?picture.rgba:undefined;
  const remaining=new Set(Array.from({length:map.count},(_,k)=>k));
  const masks=prepared??refineParts(map,width,height,pixels);
  // Recheck after each mask. An active pointer can jump the queue without
  // changing existing indices, and a stationary pointer gets feedback too.
  while(remaining.size&&current()){
    const at=waitingForRegion.get(regions)??focus?.at();
    const part=nextRegion(map,remaining,(at?.x??-1)/width,(at?.y??-1)/height,!!focus?.whole())!;
    remaining.delete(part);
    const mask=await masks.take(part);
    if(!current()){masks.stop();return [];}
    if(!mask.area)continue;
    regions.push(asRegion(map,part,width,height,mask,label));
    if(waitingForRegion.get(regions)?.take())waitingForRegion.delete(regions);
    if(focus){
      const {x,y}=focus.at();
      const stack=hitObjectStack(regions,x,y,width,height);
      if(stack.length)focus.show(stack[focus.whole()?stack.length-1:0]);
    }
  }
  return regions;
};
const pictureOf=(canvas:HTMLCanvasElement):FullPicture=>({rgba:canvas.getContext("2d")!.getImageData(0,0,canvas.width,canvas.height).data,width:canvas.width,height:canvas.height});
/* The last picture hover asked about, at full size: one picture, many points. */
let fullPicture:{url:string;made:Promise<FullPicture|undefined>}|undefined;
function fullPictureOf(url:string):Promise<FullPicture|undefined>{
  if(fullPicture?.url!==url)fullPicture={url,made:(async()=>{
    const response=await fetch(url,{credentials:"same-origin"});if(!response.ok)return undefined;
    const bitmap=await createImageBitmap(await response.blob());
    try{const canvas=blankCanvas(bitmap.width,bitmap.height);canvas.getContext("2d")!.drawImage(bitmap,0,0);return pictureOf(canvas);}finally{bitmap.close();}
  })().catch(()=>undefined)};
  return fullPicture.made;
}

/* Only the newest point is worth an answer (user 2026-12-10: up to 3 s of resting before the part lit): a point the
   pointer has left stops at once, its request is cancelled and its map is not split or drawn. */
let newestPoint=0,pointRequest:AbortController|undefined;
/* The point being read now, for the "analysing" sheen on the section under the pointer (hover-feedback.ts). */
let pending:{u:number;v:number;since:number;ask:number;box?:QuickBox}|undefined;
export const pendingPoint=()=>pending;
/** SAM's precise levels where the pointer rests (0..1 of the picture), as regions; undefined when the worker cannot say
 *  or a newer point was asked about meanwhile. */
export async function pointRegions(scope:PartScope,assetId:string,u:number,v:number,width:number,height:number){
  if(!isUuid(assetId))return undefined;
  const ask=++newestPoint;
  const measured=await readPhoto(assetUrl(scope.workspaceId,assetId));
  if(ask!==newestPoint||measured?.photo&&hasMeasuredPart(measured.photo.source,u,v))return;
  pending={u,v,since:performance.now(),ask};
  try{return await readPoint(scope,assetId,u,v,width,height,ask);}finally{if(pending?.ask===ask)pending=undefined;}
}
/** A box drawn with Quick select, as 0..1 of the picture. */
export type QuickBox={u0:number;v0:number;u1:number;v1:number};
/** The one object a rough box around it means (user 2026-12-11: the pole in front of the tram, which a point missed), as a
 *  region; undefined when the worker cannot say or a newer point or box was asked about meanwhile. */
export async function boxRegions(scope:PartScope,assetId:string,box:QuickBox,width:number,height:number){
  if(!isUuid(assetId))return undefined;
  const ask=++newestPoint;
  pending={u:(box.u0+box.u1)/2,v:(box.v0+box.v1)/2,since:performance.now(),ask,box};
  try{
    pointRequest?.abort();const request=pointRequest=new AbortController();
    const url=assetUrl(scope.workspaceId,assetId),full=fullPictureOf(url);
    const {map}=await readMap(scope,"part-grid/box",{assetId,box:[box.u0,box.v0,box.u1,box.v1]},fetch,request.signal);
    if(!map?.count||ask!==newestPoint)return undefined;
    map.guide=await guideFromUrl(url,map.size);
    const picture=await full;
    return ask===newestPoint?await regionsOf(map,width,height,"object",picture,()=>ask===newestPoint):undefined;
  }finally{if(pending?.ask===ask)pending=undefined;}
}
async function readPoint(scope:PartScope,assetId:string,u:number,v:number,width:number,height:number,ask:number){
  const stale=()=>ask!==newestPoint;
  pointRequest?.abort();const request=pointRequest=new AbortController();
  const url=assetUrl(scope.workspaceId,assetId),full=fullPictureOf(url);
  /* The point read every workspace shares (part-read.ts): the canvas's material drop reads the same levels the same way. */
  const read=await readPointMap(scope,assetId,u,v,{signal:request.signal});
  if(!read||stale())return undefined;
  /* The first part offered is the canvas's (part-edges.ts firstLevel: a real part, never glare or a blob of light; the
     whole stays one step out): smaller levels below it are no part to pick in either workspace. */
  const all=Array.from({length:read.map.count},(_,k)=>k),first=await firstLevel(assetThumbUrl(scope.workspaceId,assetId),read.map,all.length>1?all.slice(0,-1):all);
  const picture=await full;
  if(stale())return undefined;
  // The native photo already supplied Whole. A second copy tagged "part"
  // would hold the pointer anywhere on the subject after Whole → Part.
  const details=all.slice(first).filter(k=>read.map.photo?.channels[k]!==1);
  if(!details.length)return;
  return regionsOf(keepParts(read.map,details),width,height,"part",picture,()=>!stale());
}

/** What Quick select looks at: the selected picture layer when the picture has more than one layer (user 2026-12-10:
 *  "Quick select on the selected layer"), shown alone and at full opacity; otherwise the whole picture. `layerAsset`
 *  is the layer's own asset, so a part map found for it before is reused. The same doc object comes back unscoped.
 *  A hidden layer is not what the person sees: the whole picture is looked at then (user 2026-12-11, a box around the
 *  woman selected the shop window of the hidden "remove the woman" layer above her). */
export function scanScope(doc:Doc):{doc:Doc;layerAsset?:string;scoped:boolean}{
  const layer=doc.layers.length>1?selectedLayer(doc):null;
  if(!layer||layer.kind==="adjust"||!isVisible(doc,layer))return {doc,layerAsset:doc.layers.length===1?canvasAsset(doc,doc.layers[0]):undefined,scoped:false};
  return {doc:{...doc,layers:[{...layer,visible:true,opacity:1,group:undefined}],selectedId:layer.id},layerAsset:canvasAsset(doc,layer),scoped:true};
}
/** A layer's own asset names its part map only while the layer covers the canvas exactly as the picture (not moved,
 *  scaled, turned, flipped or masked); otherwise a map saved for the asset would land in the wrong place. */
export function canvasAsset(doc:Doc,layer:Doc["layers"][number]):string|undefined{
  const near=(a:number,b:number)=>Math.abs(a-b)<.5;
  const fills=near(layer.x,doc.width/2)&&near(layer.y,doc.height/2)&&near(layer.w*layer.scale,doc.width)&&near(layer.h*layer.scale,doc.height)&&!layer.rotation&&!layer.flipX&&!layer.mask;
  return fills?assetIdFromUrl(layer.src):undefined;
}
/** The analysis's identity: the picture it looks at, and which layer when scoped. Another layer chosen = a new analysis. */
export const scanSignature=(doc:Doc)=>{const scope=scanScope(doc);return imageSignature(scope.doc)+(scope.scoped?`#${doc.selectedId}`:"");};

/** Only reuse the asset for a pixel-identical, unmodified single layer.
 * Alpha is checked separately before compositing the analysis background. */
export function originalForScan(doc:Doc,id?:string){
  const l=doc.layers[0];
  if(!isUuid(id)||doc.layers.length!==1||!l.visible||l.kind!=="image"||l.group||l.opacity!==1||
    l.blend!=="normal"||l.clip||l.mockup||l.shadow||l.defringe||l.smartObject||l.mask||
    l.brightness!==100||l.contrast!==100||l.saturation!==100||l.hue||l.invert||l.grayscale||l.sepia||
    l.scale!==1||l.w!==doc.width||l.h!==doc.height||l.x!==doc.width/2||l.y!==doc.height/2||
    doc.background?.visible||canvasAsset(doc,l)!==id)return;
  return id;
}

/** Prime one explicitly opened local picture. Background work uses only
 * the direct grid endpoint, never a concept run or an upload. */
const priming=new Map<string,Promise<PartMap|undefined>>();
const primeKey=(scope:PartScope,id:string)=>[scope.workspaceId,scope.projectId,scope.workerId,id].join("/");

/** Start on explicit open, before the editor mounts. Measured images need
 * neither a SAM grid nor speculative point encoding. */
export function openPartGrid(scope:PartScope,id:string){
  if(!isUuid(id)||!scope.workerId||document.hidden)return;
  const key=primeKey(scope,id);
  const pending=priming.get(key);
  if(pending)return pending;
  const photo=readPhoto(assetUrl(scope.workspaceId,id));
  const job=(async()=>{
    const [measured,cached]=await Promise.all([photo,loadPartMap(id)]);
    if(measured||document.hidden)return;
    startMaskWorkers();
    warmSelector(scope.workspaceId,scope.workerId);
    if(cached?.count)return cached;
    const {map}=await directGrid(scope,id);
    if(map?.count)void savePartMap(id,map);
    return map;
  })().catch(()=>undefined).finally(()=>priming.delete(key));
  priming.set(key,job);
  return job;
}
type Prepared={raw:PartMap;split:PartMap;masks:ReturnType<typeof refineParts>};
type Preparation={owner:symbol;key:string;picture:FullPicture;grid:Promise<PartMap|undefined>;job:Promise<Prepared|undefined>};
let opened:Preparation|undefined;
let opening: symbol|undefined;

/** Prepare one settled or opened original. Hover-only bitmap decodes stay
 * out of the editor registry. Flattened editor pixels still decide reuse. */
export function openCanvasParts(scope:PartScope,id:string,speculative=false){
  if(opened?.key===primeKey(scope,id))return;
  const grid=openPartGrid(scope,id);
  if(!grid||typeof Worker==="undefined"||typeof OffscreenCanvas==="undefined")return;
  const key=primeKey(scope,id),token=opening=Symbol();
  const timeout=setTimeout(()=>{
    if(opening===token)opening=undefined;
    const entry=opened;
    if(entry?.owner!==token)return;
    opened=undefined;
    void entry.job.then(p=>p?.masks.stop());
  },15_000);
  const url=assetUrl(scope.workspaceId,id);
  const begin=()=>loadBitmap(url,!speculative).then(({bitmap,w,h})=>{
    if(opening!==token||document.hidden||w*h>4_194_304||opened?.key===key)return;
    const flat=blankCanvas(w,h);
    flat.getContext("2d",{willReadFrequently:true})!.drawImage(bitmap,0,0);
    prepareFlat(flat,key,grid,token);
  }).catch(()=>clearTimeout(timeout));
  const photo=pendingPhoto(url);
  if(!photo)void begin();
  else void photo.then(measured=>{
    if(!measured&&opening===token&&!document.hidden)return begin();
    clearTimeout(timeout);
    if(opening===token)opening=undefined;
  });
}

// No thumbnails. If the original wasn't available in time, use both
// guides from the editor's own renderer as before.
function prepareOpened(doc:Doc,key:string,grid:Promise<PartMap|undefined>,owner:symbol){
  const {width,height}=doc;
  if(typeof Worker==="undefined"||typeof OffscreenCanvas==="undefined"||width*height>4_194_304)return;
  const flat=blankCanvas(width,height);
  renderDoc(flat.getContext("2d",{willReadFrequently:true})!,{...doc,selection:null},{background:false});
  prepareFlat(flat,key,grid,owner);
}

function prepareFlat(flat:HTMLCanvasElement,key:string,grid:Promise<PartMap|undefined>,owner:symbol){
  const {width,height}=flat;
  const picture=pictureOf(flat);
  for(let i=3;i<picture.rgba.length;i+=4)if(picture.rgba[i]!==255)return;
  const small=guideFromSource(flat,512),detail={rgba:guideFromSource(flat,1024),size:1024};
  preloadSplit(small,512,detail);
  const job=grid.then(async raw=>{
    if(!raw?.count||raw.size!==512||opened?.picture!==picture)return;
    const masks=refineParts({...raw,guide:small},width,height,picture.rgba);
    const split=await masks.split(detail);
    if(opened?.picture!==picture){masks.stop();return;}
    masks.prepare();
    return {raw,split,masks};
  }).catch(()=>undefined);
  void opened?.job.then(p=>p?.masks.stop());
  opened={key,picture,grid,job,owner};
}

async function consumeOpened(key:string,map:PartMap,picture:FullPicture){
  const entry=opened;
  if(!entry||entry.key!==key)return;
  const prepared=await entry.job;
  if(opened!==entry)return;
  opened=undefined;
  if(!prepared)return;
  const {raw}=prepared;
  if(raw.bits===map.bits&&raw.count===map.count&&raw.size===map.size&&
    picture.width===entry.picture.width&&picture.height===entry.picture.height&&samePixels(entry.picture.rgba,picture.rgba))return prepared;
  prepared.masks.stop();
}

export function useScanSignature(doc:Doc|null,workspaceId:string,projectId:string,workerId?:string){
  const id=doc&&originalForScan(doc,doc.layers.length===1?canvasAsset(doc,doc.layers[0]):undefined);
  // Activating Quick select deliberately disables speculative requests by
  // removing workerId. The open image still owns its completed masks.
  const owner=useRef(Symbol());
  useEffect(()=>()=>{
    const old=opened;
    if(!old||old.owner!==owner.current)return;
    opened=undefined;
    void old.job.then(p=>p?.masks.stop());
  },[workspaceId,projectId,id]);
  useEffect(()=>{
    if(!doc||!id||!workerId)return;
    const scope={workspaceId,projectId,workerId},key=primeKey(scope,id);
    opening=undefined;
    if(opened?.key===key){
      opened.owner=owner.current;
      return;
    }
    let cancelled=false;
    const timer=setTimeout(async()=>{
      if(opened?.key===key||document.hidden)return;
      const grid=openPartGrid(scope,id);
      const photo=pendingPhoto(assetUrl(workspaceId,id));
      if(photo&&await photo)return;
      if(grid&&!cancelled&&!document.hidden)prepareOpened(doc,key,grid,owner.current);
    },0); // Yield to the opening paint, then use the time before tool selection.
    return ()=>{cancelled=true;clearTimeout(timer);};
  },[id,workspaceId,projectId,workerId]);
  return doc?scanSignature(doc):"";
}

/** Quick select's analysis: the flattened picture uploaded once, then its parts (the part grid), or, without it, SAM 3
 *  concept by concept (the background and a person first; with a person its parts, otherwise scene parts). Regions are
 *  pushed into `regions` as they are found. Returns the regions and the uploaded picture (points are asked about it). */
type ScanOptions={
  doc:Doc;current:()=>boolean;workspaceId:string;projectId:string;segment:InpaintRoute;partGridWorkerId?:string;regions:ObjectRegion[];
  uploadPng:(canvas:HTMLCanvasElement,kind:"image"|"mask",name:string)=>Promise<{id:string}>;
  runAndWait:(route:InpaintRoute,inputs:Record<string,string>,extra:Record<string,unknown>)=>Promise<Run|null>;
  onProgress:(done:number,total:number)=>void;
  cacheKeys?:string[];sourceAssetId?:string;focus?:Focus;
};
export async function analyseRegions(o:ScanOptions){
  const controller=new AbortController();
  try{return await scanRegions(o,controller.signal);}
  finally{controller.abort();onFirstHover.delete(o.regions);previews.delete(o.regions);}
}

async function scanRegions(o:ScanOptions,signal:AbortSignal):Promise<{regions:ObjectRegion[];sourceId:string}|undefined>{
  const {doc:snapshot}=o;
  const {width,height}=snapshot;
  let existing=originalForScan(snapshot,o.sourceAssetId);
  // The native reader already verified opacity on this exact original.
  // Avoid flattening and reading back another full RGBA image on tool entry.
  if(existing){
    const prior=pendingPhoto(assetUrl(o.workspaceId,existing));
    const ready=prior&&await prior;
    if(!o.current())return;
    if(ready?.photo?.native&&ready.photo.source.width===width&&ready.photo.source.height===height){
      await regionsOf(ready,width,height,undefined,undefined,o.current,o.regions,o.focus);
      if(o.current())return {regions:o.regions,sourceId:existing};
      return;
    }
  }
  const flat=blankCanvas(width,height);
  const ctx=flat.getContext("2d",{willReadFrequently:true})!;
  renderDoc(ctx,{...snapshot,selection:null},{background:!existing});
  let picture:FullPicture|undefined;
  if(existing){
    picture=pictureOf(flat);
    for(let p=3;p<picture.rgba.length;p+=4)if(picture.rgba[p]!==255){
      existing=undefined;picture=undefined;
      renderDoc(ctx,{...snapshot,selection:null},{background:true});
      break;
    }
  }
  const keys=(o.cacheKeys??[]).filter(key=>!isUuid(key)||key===existing);
  const cachedMap=async()=>{
    for(const key of keys){
      if(!o.current())return;
      const map=await loadPartMap(key);
      if(map?.count)return map;
    }
  };
  const scope={workspaceId:o.workspaceId,projectId:o.projectId,workerId:o.partGridWorkerId??o.segment.workerId};
  const cache=cachedMap();
  const preview=(id:string)=>{
    if(signal.aborted||!o.focus||!o.partGridWorkerId||!isUuid(id))return;
    // Opening Quick select often precedes the first mouse move. The
    // authoritative grid starts now. Ask for the exact pointer as it arrives.
    onFirstHover.set(o.regions,spot=>{
      void initialPartPreview(scope,id,spot,()=>!signal.aborted&&o.current()&&!o.regions.length,
        p=>previews.set(o.regions,p),signal);
    });
  };
  const measured=await readPhoto(existing?assetUrl(o.workspaceId,existing):undefined,flat);
  if(!o.current())return;
  const upload=()=>o.uploadPng(flat,"image",`objects-source-${Date.now()}.png`);
  if(measured){
    await regionsOf(measured,width,height,undefined,undefined,o.current,o.regions,o.focus);
    if(!o.current())return;
    const sourceId=existing??(await upload()).id;
    if(!o.current())return;
    rememberPhoto(assetUrl(o.workspaceId,sourceId),Promise.resolve(measured));
    return {regions:o.regions,sourceId};
  }
  const cached=await cache;
  if(!o.current())return;
  let source=existing?{id:existing}:cached?{id:""}:await upload();
  if(!o.current())return;
  const key=primeKey(scope,source.id);
  // A decode can finish between the initial cache lookup and tool activation.
  // Keep its promise with the prepared image until it is actually consumed.
  const preloaded=opened?.key===key?opened.grid:priming.get(key);
  if(!cached&&opened?.key!==key)preview(source.id);
  if(cached)keepPictureEncoded(scope,source.id);
  const grid=preloaded??cached??readPartGrid(scope,source.id,o.current);
  // Prepare guides while inference runs, unless the open picture already
  // has a split in flight. Rebuild on any mismatch with the rendered pixels.
  const guides=()=>({small:guideFromSource(flat,512),detail:{rgba:guideFromSource(flat,1024),size:1024}});
  const early=opened?.key===primeKey(scope,source.id)?undefined:guides();
  if(!cached&&early)preloadSplit(early.small,512,early.detail);
  picture??=pictureOf(flat);
  let map=await grid;
  if(!map?.count&&cached)map=cached;
  const alreadySaved=(preloaded||cached)&&map?.count?source.id:undefined;
  if(!o.current())return;
  if(!map?.count&&preloaded&&!cached){
    map=await readPartGrid(scope,source.id,o.current);
    if(!o.current())return;
  }
  if(!map?.count&&existing&&!cached){
    // A library asset may belong to a different project.
    source=await upload();
    if(!o.current())return;
    map=await readPartGrid(scope,source.id,o.current);
    if(!o.current())return;
  }
  if(map?.count){
    if(!cached)for(const key of new Set([...keys,source.id])){
      if(key===alreadySaved)continue;
      void savePartMap(key,map);
    }
    const prepared=existing?await consumeOpened(primeKey(scope,existing),map,picture):undefined;
    if(!o.current()){prepared?.masks.stop();return;}
    let split=prepared?.split,masks=prepared?.masks;
    if(!split){
      const {small,detail}=early??guides();
      const guide=map.size===1024?detail.rgba:map.size===512?small:guideFromSource(flat,map.size);
      masks=refineParts({...map,guide},width,height,picture.rgba);
      split=await masks.split(detail);
    }
    await regionsOf(split,width,height,undefined,picture,o.current,o.regions,o.focus,masks);
    if(!o.current())return;
    return {regions:o.regions,sourceId:source.id};
  }
  // Masks are cleaned before they become regions: a light blur and threshold fills pinholes and drops specks.
  const soften=Math.max(2,Math.round(Math.min(snapshot.width,snapshot.height)*.006));
  const concepts:string[]=[...QUICK_SELECT_FIRST];let total=QUICK_SELECT_FIRST.length+quickSelectPlan(true).length;
  for(let index=0;index<concepts.length;index++){
    const concept=concepts[index];
    if(!o.current())return;
    const done=await o.runAndWait(o.segment,{source_image:source.id},{prompt:concept,individual_masks:true});
    if(!done||!o.current())return;
    if(done.state!=="succeeded")throw new Error(done.error||"The picture could not be analysed.");
    let found=false;
    for(const id of done.output_ids.slice(0,6)){
      const {bitmap}=await loadBitmap(assetUrl(o.workspaceId,id)),canvas=blankCanvas(snapshot.width,snapshot.height),c=canvas.getContext("2d",{willReadFrequently:true})!;
      c.filter=`blur(${soften}px)`;c.drawImage(bitmap,0,0,snapshot.width,snapshot.height);c.filter="none";
      const pixels=c.getImageData(0,0,snapshot.width,snapshot.height);let area=0;
      for(let i=0;i<pixels.data.length;i+=4){const v=pixels.data[i]>127?255:0;pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=255;pixels.data[i+3]=v;if(v)area++;}
      // Specks are not regions anyone clicks: at least 0.2 % of the picture, and not a copy of one found already.
      const region={canvas,alpha:pixels.data,area,label:concept};
      if(area>snapshot.width*snapshot.height*.002&&!o.regions.some(other=>sameRegion(other,region))){c.putImageData(pixels,0,0);o.regions.push(region);found=true;}
    }
    if(!o.current())return;
    if(concept==="person"){concepts.push(...quickSelectPlan(found));total=concepts.length;}
    o.onProgress(index+1,total);
  }
  return {regions:o.regions,sourceId:source.id};
}

/** A region in one colour (the hover light, as on the canvas): its alpha kept, made once per region and colour. */
const tints=new WeakMap<ObjectRegion,{color:string;canvas:HTMLCanvasElement}>();
export function tintedRegion(region:ObjectRegion,color:string):HTMLCanvasElement{
  const known=tints.get(region);if(known?.color===color)return known.canvas;
  const canvas=blankCanvas(region.canvas.width,region.canvas.height),c=canvas.getContext("2d")!;
  c.drawImage(region.canvas,0,0);c.globalCompositeOperation="source-in";c.fillStyle=color;c.fillRect(0,0,canvas.width,canvas.height);
  tints.set(region,{color,canvas});return canvas;
}

/** A Library picture or a saved material dragged in (its asset id): a UUID only, as the drag data comes from a page. */
export function draggedAssetId(data:DataTransfer):string|undefined{
  try{const value=JSON.parse(data.getData("application/json")||"null");return value?.type==="asset"&&typeof value.value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.value)?value.value:undefined;}catch{return undefined;}
}
/** That picture as a file, so it takes the same path as a picture dropped from the desktop. */
export async function assetFile(workspaceId:string,assetId:string):Promise<File|undefined>{
  const response=await fetch(assetUrl(workspaceId,assetId),{credentials:"same-origin"}).catch(()=>undefined);if(!response?.ok)return undefined;
  const blob=await response.blob();return blob.type.startsWith("image/")?new File([blob],"material.png",{type:blob.type}):undefined;
}
