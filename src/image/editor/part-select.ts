/** FotoField quick select on the canvas's part grid: every part of the picture from the part grid sidecar
 *  in about half a second, instead of one SAM 3 run per named concept; and, where the pointer rests, SAM's precise levels
 *  at that point (detail, part, whole). A worker without the sidecar answers 404: then the named concepts run as before.
 *  Moved out of ImageEditor.tsx (its object analysis) so the editor stays the composer. */
import {workspacePath,type Run} from "../../team/api";
import {mapFromBlob,partAlpha,type PartMap} from "../part-map";
import {assetUrl} from "../../team/api";
import {blankCanvas,loadBitmap} from "./bitmaps";
import {renderDoc} from "./render";
import {QUICK_SELECT_FIRST,quickSelectPlan,sameRegion,type ObjectRegion} from "./region-tools";
import type {Doc} from "./doc";
import type {InpaintRoute} from "./ImageEditor";

type PartScope={workspaceId:string;projectId:string;workerId:string};
async function readMap(scope:PartScope,path:"part-grid"|"part-grid/point",body:Record<string,unknown>):Promise<PartMap|undefined>{
  const response=await fetch(`/api/v1${workspacePath(scope.workspaceId,path)}`,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({projectId:scope.projectId,workerId:scope.workerId,...body})}).catch(()=>undefined);
  return response?.ok?mapFromBlob(await response.blob()).catch(()=>undefined):undefined;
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
  const map=await readMap(scope,"part-grid/point",{assetId,u,v});
  return map?.count?regionsOf(map,width,height,"part"):undefined;
}

/** Quick select's analysis: the flattened picture uploaded once, then its parts (the part grid), or, without it, SAM 3
 *  concept by concept (the background and a person first; with a person its parts, otherwise scene parts). Regions are
 *  pushed into `regions` as they are found. Returns the regions and the uploaded picture (points are asked about it). */
export async function analyseRegions(o:{
  doc:Doc;current:()=>boolean;workspaceId:string;projectId:string;segment:InpaintRoute;regions:ObjectRegion[];
  uploadPng:(canvas:HTMLCanvasElement,kind:"image"|"mask",name:string)=>Promise<{id:string}>;
  runAndWait:(route:InpaintRoute,inputs:Record<string,string>,extra:Record<string,unknown>)=>Promise<Run|null>;
  onProgress:(done:number,total:number)=>void;
}):Promise<{regions:ObjectRegion[];sourceId:string}|undefined>{
  const {doc:snapshot}=o;
  const flat=blankCanvas(snapshot.width,snapshot.height);renderDoc(flat.getContext("2d")!,{...snapshot,selection:null},{background:true});
  const source=await o.uploadPng(flat,"image",`objects-source-${Date.now()}.png`);
  if(!o.current())return;
  const map=await readMap({workspaceId:o.workspaceId,projectId:o.projectId,workerId:o.segment.workerId},"part-grid",{assetId:source.id});
  if(map?.count&&o.current()){o.regions.push(...regionsOf(map,snapshot.width,snapshot.height));return {regions:o.regions,sourceId:source.id};}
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

/** The material drop's instruction in FotoField (@Image 1 is the dropped material, the selection is the part). */
export const MATERIAL_EDIT_PROMPT="Replace the material inside the selection with the material shown in @Image 1: its colour, texture, grain, weave and finish. "
  +"Follow the folds, seams, edges and curvature of the part so it looks made of it. Keep its shape, the lighting and the shadows.";

/** A region in one colour (the hover light, as on the canvas): its alpha kept, made once per region and colour. */
const tints=new WeakMap<ObjectRegion,{color:string;canvas:HTMLCanvasElement}>();
export function tintedRegion(region:ObjectRegion,color:string):HTMLCanvasElement{
  const known=tints.get(region);if(known?.color===color)return known.canvas;
  const canvas=blankCanvas(region.canvas.width,region.canvas.height),c=canvas.getContext("2d")!;
  c.drawImage(region.canvas,0,0);c.globalCompositeOperation="source-in";c.fillStyle=color;c.fillRect(0,0,canvas.width,canvas.height);
  tints.set(region,{color,canvas});return canvas;
}
