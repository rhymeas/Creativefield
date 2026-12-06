/** FotoField quick select on the canvas's part grid: every part of the picture from the part grid sidecar
 *  in about half a second, instead of one SAM 3 run per named concept; and, where the pointer rests, SAM's precise levels
 *  at that point (detail, part, whole). A worker without the sidecar answers 404: then the named concepts run as before.
 *  Moved out of ImageEditor.tsx (its object analysis) so the editor stays the composer. */
import {assetUrl,workspacePath,type Run} from "../../team/api";
import {guideFromSource,guideFromUrl,partAlpha,type PartMap} from "../part-map";
import {hitObjectStack,loadPartMap,pickInStack,savePartMap} from "../part-cache";
import {workMapFromBlob} from "../part-work";
import {blankCanvas,loadBitmap} from "./bitmaps";
import {renderDoc} from "./render";
import {QUICK_SELECT_FIRST,quickSelectPlan,sameRegion,type ObjectRegion} from "./region-tools";
import type {Doc} from "./doc";
import type {InpaintRoute} from "./ImageEditor";

const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid=(value:string|undefined):value is string=>!!value&&UUID_RE.test(value);
const TRANSIENT_STATUS=new Set([409,502,503]);

type PartScope={workspaceId:string;projectId:string;workerId:string};
async function readMap(scope:PartScope,path:"part-grid"|"part-grid/point",body:Record<string,unknown>,fetcher:typeof fetch=fetch):Promise<{map?:PartMap;status:number}>{
  const response=await fetcher(`/api/v1${workspacePath(scope.workspaceId,path)}`,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({projectId:scope.projectId,workerId:scope.workerId,...body})}).catch(()=>undefined);
  if(!response)return {status:0};
  if(!response.ok)return {status:response.status};
  return {map:await workMapFromBlob(await response.blob()).catch(()=>undefined),status:response.status};
}
/** Fetches the full part grid once, retrying once on transient 409/502/503 (sidecar busy or restarting) so temporary hiccups do not fall back to slow concept scans. */
export async function readPartGrid(
  scope:PartScope,assetId:string,current:()=>boolean=()=>true,
  deps:{fetcher?:typeof fetch;wait?:(ms:number)=>Promise<void>;retryDelayMs?:number}={},
):Promise<PartMap|undefined>{
  const fetcher=deps.fetcher??fetch,wait=deps.wait??(ms=>new Promise(resolve=>setTimeout(resolve,ms))),retryDelayMs=deps.retryDelayMs??1500;
  const first=await readMap(scope,"part-grid",{assetId},fetcher);
  if(first.map?.count||!TRANSIENT_STATUS.has(first.status)||!current())return first.map;
  await wait(retryDelayMs);
  if(!current())return undefined;
  return (await readMap(scope,"part-grid",{assetId},fetcher)).map;
}
/** Resolves which region a Quick Select click should apply: prefers the highlighted hover region if still under `(x, y)`, otherwise uses the requested level in the stack. */
export function clickRegionIndex(regions:ReadonlyArray<{alpha:Uint8ClampedArray;area:number}>,x:number,y:number,width:number,height:number,hoveredIndex:number,level:number):number{
  const stack=hitObjectStack(regions,x,y,width,height);
  if(!stack.length)return -1;
  if(hoveredIndex>=0&&stack.includes(hoveredIndex))return hoveredIndex;
  return pickInStack(stack,level).index;
}
/** One part of a map as a FotoField region at the picture's size (white, its alpha the part, edges smoothed). */
export function regionOf(map:PartMap,part:number,width:number,height:number,label?:string):ObjectRegion{
  const {rgba,area}=partAlpha(map,part,width,height),canvas=blankCanvas(width,height);
  canvas.getContext("2d")!.putImageData(new ImageData(rgba,width,height),0,0);
  return {canvas,alpha:rgba,area,...(label?{label}:{})};
}
const regionsOf=(map:PartMap,width:number,height:number,label?:string)=>Array.from({length:map.count},(_,part)=>regionOf(map,part,width,height,label)).filter(region=>region.area>0);

/** SAM's precise levels where the pointer rests (0..1 of the picture), as regions; undefined when the worker cannot say. */
export async function pointRegions(scope:PartScope,assetId:string,u:number,v:number,width:number,height:number){
  if(!isUuid(assetId))return undefined;
  const url=assetUrl(scope.workspaceId,assetId),guide=guideFromUrl(url,1024);
  const {map}=await readMap(scope,"part-grid/point",{assetId,u,v});
  if(!map?.count)return undefined;
  map.guide=map.size===1024?await guide:await guideFromUrl(url,map.size);
  return regionsOf(map,width,height,"part");
}

/** Quick select's analysis: the flattened picture uploaded once, then its parts (the part grid), or, without it, SAM 3
 *  concept by concept (the background and a person first; with a person its parts, otherwise scene parts). Regions are
 *  pushed into `regions` as they are found. Returns the regions and the uploaded picture (points are asked about it). */
export async function analyseRegions(o:{
  doc:Doc;current:()=>boolean;workspaceId:string;projectId:string;segment:InpaintRoute;partGridWorkerId?:string;regions:ObjectRegion[];
  uploadPng:(canvas:HTMLCanvasElement,kind:"image"|"mask",name:string)=>Promise<{id:string}>;
  runAndWait:(route:InpaintRoute,inputs:Record<string,string>,extra:Record<string,unknown>)=>Promise<Run|null>;
  onProgress:(done:number,total:number)=>void;
  cacheKeys?:string[];sourceAssetId?:string;
}):Promise<{regions:ObjectRegion[];sourceId:string}|undefined>{
  const {doc:snapshot}=o;
  const flat=blankCanvas(snapshot.width,snapshot.height);renderDoc(flat.getContext("2d")!,{...snapshot,selection:null},{background:true});
  for(const key of o.cacheKeys??[]){
    const cached=await loadPartMap(key);
    if(cached?.count&&o.current()){
      const hydrated:PartMap={...cached,guide:guideFromSource(flat,cached.size)};
      o.regions.push(...regionsOf(hydrated,snapshot.width,snapshot.height));
      return {regions:o.regions,sourceId:isUuid(o.sourceAssetId)?o.sourceAssetId:isUuid(key)?key:""};
    }
  }
  const source=await o.uploadPng(flat,"image",`objects-source-${Date.now()}.png`);
  if(!o.current())return;
  const map=await readPartGrid({workspaceId:o.workspaceId,projectId:o.projectId,workerId:o.partGridWorkerId??o.segment.workerId},source.id,o.current);
  if(map?.count&&o.current()){
    for(const key of new Set([...(o.cacheKeys??[]),source.id]))void savePartMap(key,map);
    map.guide=guideFromSource(flat,map.size);o.regions.push(...regionsOf(map,snapshot.width,snapshot.height));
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

/** The material drop's instruction in FotoField (@Image 1 is the dropped material, the selection is the part): with the
 *  part, its object, the material and the light when the vision model named them, as the canvas's drop does. */
export function materialEditPrompt({part,object,material,light}:{part?:string;object?:string;material?:string;light?:string}={}){
  const name=part||"part",what=part?`the material of the ${part}${object?` of the ${object}`:""} inside the selection`:"the material inside the selection";
  return `Replace ${what} with ${material?`${material}, as shown in @Image 1`:"the material shown in @Image 1"}: its colour, texture, grain, weave and finish. `
    +`Follow the folds, seams, edges and curvature of the ${name} so it looks made of it.${light?` Light it as the picture is lit: ${light}.`:""} Keep its shape, the lighting and the shadows.`;
}
export const MATERIAL_EDIT_PROMPT=materialEditPrompt();

type UploadPng=(canvas:HTMLCanvasElement,kind:"image"|"mask",name:string,parentId?:string,intermediate?:boolean)=>Promise<{id:string}>;
/** FotoField's drop instruction from the same local vision model as the canvas (picture-parts): the part tinted in a
 *  crop with room around it (at most 512 px) names the part, its object and the light; the material picture names the
 *  material. Without a vision model or on any failure, the general instruction. */
export async function namedMaterialPrompt(o:{workspaceId:string;projectId:string;doc:Doc;region:ObjectRegion;material:File;uploadPng:UploadPng}):Promise<string>{
  try{
    const {width:W,height:H}=o.doc;let x0=W,y0=H,x1=-1,y1=-1;
    for(let y=0;y<H;y+=2)for(let x=0;x<W;x+=2)if(o.region.alpha[(y*W+x)*4+3]>127){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}
    if(x1<0)return MATERIAL_EDIT_PROMPT;
    const padX=Math.max((x1-x0)/2,W/8),padY=Math.max((y1-y0)/2,H/8),sx=Math.max(0,x0-padX),sy=Math.max(0,y0-padY),sw=Math.min(W,x1+padX)-sx,sh=Math.min(H,y1+padY)-sy;
    const scale=Math.min(1,512/Math.max(sw,sh)),look=blankCanvas(Math.max(1,Math.round(sw*scale)),Math.max(1,Math.round(sh*scale))),lc=look.getContext("2d")!;
    const flat=blankCanvas(W,H);renderDoc(flat.getContext("2d")!,{...o.doc,selection:null},{background:true});
    lc.drawImage(flat,sx,sy,sw,sh,0,0,look.width,look.height);
    /* The part tinted for the vision model (picture content, as the canvas's crop). */
    lc.globalAlpha=.6;lc.drawImage(tintedRegion(o.region,"rgb(30,120,255)"),sx,sy,sw,sh,0,0,look.width,look.height);lc.globalAlpha=1;
    const bitmap=await createImageBitmap(o.material);
    let swatch:HTMLCanvasElement;
    try{
      const mScale=Math.min(1,512/Math.max(bitmap.width,bitmap.height));
      swatch=blankCanvas(Math.max(1,Math.round(bitmap.width*mScale)),Math.max(1,Math.round(bitmap.height*mScale)));
      swatch.getContext("2d")!.drawImage(bitmap,0,0,swatch.width,swatch.height);
    }finally{bitmap.close();}
    const [part,material]=await Promise.all([o.uploadPng(look,"image",`drop-part-${Date.now()}.png`,undefined,true),o.uploadPng(swatch,"image",`drop-material-${Date.now()}.png`,undefined,true)]);
    const response=await fetch(`/api/v1${workspacePath(o.workspaceId,"picture-parts")}`,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({projectId:o.projectId,partAssetId:part.id,materialAssetId:material.id})});
    return materialEditPrompt(response.ok?await response.json() as {part?:string;object?:string;material?:string;light?:string}:{});
  }catch{return MATERIAL_EDIT_PROMPT;}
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
