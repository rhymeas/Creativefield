/** Material drop (, the user's brief 2026-12-01): drag a material picture onto an object's part and let go;
 *  no words, no painted mask.
 *  1. Geometry first, once per picture: the part grid workflow (manifest `provides: ["part-grid"]`, SAM 3.1 encoded
 *     once, a grid of point prompts decoded in batches) returns every part packed as bits in one 512 x 512 picture. The
 *     browser keeps it as a Uint32 array, so the part under the pointer is one lookup while dragging and the wheel or
 *     Tab walk the set bits (smallest part first, then the parts around it).
 *  2. Names only on drop: the vision model sees the picture (at most 512 px) with the chosen part tinted and names the
 *     part and the object, and names the material, both at once.
 *  3. The drop: a masked edit (manifest `provides: ["material-drop"]`, today Qwen Image) puts the material on that part
 *     alone and pastes it back into the untouched picture. Texture scale tiles the material finer, or enlarges its
 *     middle, before it is sent. */
import {cropFor,maskBox,workSize,type Box} from "./crop-stitch";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {defaultImageDraft,imageRunBodies} from "../../image/image-state";
import {assetUrl,postRun,workspacePath,type Call,type Run,type Worker} from "../api";
import {composerReadyWorker} from "../state";
import {uploadAsset} from "./boards-api";
import {waitForRun} from "./subject";
import {mapFromBlob,partBox,partPixels,type PartMap} from "../../image/part-map";
/* The part map itself lives in src/image/part-map.ts (FotoField reads it too). */
export {partMapFromPixels,partsAt,partPixels,partsInOrder,partBox,mapFromBlob,type PartMap} from "../../image/part-map";

type Manifest=CapabilityManifestV2;
export type DropContext={call:Call;workspaceId:string;projectId:string;threadId:string;ready:readonly Manifest[];workers:Worker[]};
/** The scales Texture scale offers: finer tiles the material, larger enlarges its middle. */
export const TEXTURE_SCALES=[{value:0.5,label:"Finer"},{value:1,label:"As dropped"},{value:2,label:"Larger"}] as const;

/** The instruction the masked edit runs on: the part by name, the material in the vision model's words when it gave
 *  them, the folds and light kept. */
export function materialDropPrompt(part?:string,object?:string,material?:string,light?:string){
  const name=part||"marked part",what=object?`the ${name} of the ${object}`:`the ${name}`;
  const look=material?`${material}, as shown in image 2`:"the material shown in image 2";
  return `Replace the material of ${what} inside the mask with ${look}: its colour, texture, grain, weave and finish. `
    +`Follow the folds, seams, edges and curvature of the ${name} so it looks made of it.${light?` Light it as the picture is lit: ${light}.`:""} Keep its shape, the lighting, the shadows and everything outside the mask exactly as they are.`;
}

/** Texture scale as drawing steps: below 1 the material repeats n x n times, above 1 its middle is enlarged. */
export function textureLayout(scale:number){
  return scale<1?{tiles:Math.max(2,Math.round(1/scale)),zoom:1}:{tiles:1,zoom:Math.max(1,scale)};
}

/** The two workflows, found by what their manifests declare in `provides` (no workflow ids, no guessing from ports). */
export const isPartGrid=(m:Manifest)=>!!m.provides?.includes("part-grid");
export const isMaterialEdit=(m:Manifest)=>!!m.provides?.includes("material-drop");
/** The ready model and a worker for a step, or undefined when this computer cannot do it (then nothing is offered). */
export function dropRoute(step:"parts"|"edit",ready:readonly Manifest[],workers:Worker[]){
  const model=ready.find(step==="parts"?isPartGrid:isMaterialEdit),workerId=model?composerReadyWorker(model,workers):"";
  return model&&workerId?{model,workerId}:undefined;
}
const runBody=(context:DropContext,route:{model:Manifest;workerId:string},key:string,inputs:Record<string,string>,controls:Record<string,string|number|boolean>={})=>{
  const base=defaultImageDraft(route.model);
  const [body]=imageRunBodies({projectId:context.projectId,workerId:route.workerId,idempotencyKey:key,routeId:"local"},route.model,{...base,inputs,controls:{...base.controls,...controls}});
  return {...body,threadId:context.threadId};
};
const bitmapOf=async(context:DropContext,assetId:string)=>createImageBitmap(await (await fetch(assetUrl(context.workspaceId,assetId),{credentials:"same-origin"})).blob());

/** Stage the part grid's model on its worker ahead of a read (a carry started, an edit finished); at most every 20 s,
 *  nothing waits on it, and the worker skips it while a render runs. */
let warmedAt=0;
export function warmParts(context:DropContext){
  const route=dropRoute("parts",context.ready,context.workers);
  if(!route||Date.now()-warmedAt<20_000)return;
  warmedAt=Date.now();
  void fetch(`/api/v1${workspacePath(context.workspaceId,"part-grid/warm")}`,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({workerId:route.workerId})}).catch(()=>undefined);
}
/** Every part of a picture: one run of the part grid (keyed per picture, so reading it again reuses that run). */
export async function readParts(context:DropContext,assetId:string):Promise<PartMap|undefined>{
  const route=dropRoute("parts",context.ready,context.workers);
  if(!route)return undefined;
  /* Fast way: the worker's direct route through the server (about 0.8 s warm). A busy worker or an older node falls back
     to the queued part grid workflow (about 2 s), which returns the same parts. */
  const direct=await fetch(`/api/v1${workspacePath(context.workspaceId,"part-grid")}`,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({projectId:context.projectId,assetId,workerId:route.workerId})}).catch(()=>undefined);
  let blob=direct?.ok?await direct.blob():undefined;
  if(!blob){
    const posted=await postRun(context.call,context.workspaceId,runBody(context,route,`part-grid:${assetId}:${route.model.version}`,{source_image:assetId}));
    const run=await waitForRun(context.call,context.workspaceId,posted,500);
    const packed=run.state==="succeeded"?run.output_ids?.[0]:undefined;
    if(!packed)return undefined;
    blob=await (await fetch(assetUrl(context.workspaceId,packed),{credentials:"same-origin"})).blob();
  }
  return mapFromBlob(blob);
}
/** The parts at one point, precisely (the pointer rests): SAM's levels there (detail, part, whole), 1024 x 1024,
 *  smallest first; undefined when the worker cannot answer now (busy), then the part map's parts stay. */
/** Where the precise levels were asked for: a picture and a point on it (0..1). */
export type PointerSpot={target:string;u:number;v:number};
/** How far (in picture widths and heights) the pointer may drift and still count as resting where it asked. */
export const REST_RADIUS=0.004;
/** Whether the pointer is still where the precise levels were last asked for (same picture, within REST_RADIUS).
 *  A dragged tile fires dragover about every 50 ms without moving; only a real move asks again (2026-12-02). */
export const restingAt=(asked:PointerSpot|null,now:PointerSpot)=>!!asked&&asked.target===now.target&&Math.hypot(asked.u-now.u,asked.v-now.v)<=REST_RADIUS;

export async function readPoint(context:DropContext,assetId:string,u:number,v:number):Promise<PartMap|undefined>{
  const route=dropRoute("parts",context.ready,context.workers);
  if(!route)return undefined;
  const response=await fetch(`/api/v1${workspacePath(context.workspaceId,"part-grid/point")}`,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({projectId:context.projectId,assetId,workerId:route.workerId,u,v})}).catch(()=>undefined);
  return response?.ok?mapFromBlob(await response.blob()).catch(()=>undefined):undefined;
}

/** One part as a small white-on-black data URL for the hover light (made once per part). */
const hoverMasks=new Map<string,string>();
export function partMaskUrl(key:string,map:PartMap,part:number){
  const id=`${key}:${part}`;let url=hoverMasks.get(id);
  if(!url){const canvas=document.createElement("canvas");canvas.width=canvas.height=map.size;
    canvas.getContext("2d")!.putImageData(new ImageData(partPixels(map,part),map.size,map.size),0,0);url=canvas.toDataURL("image/png");hoverMasks.set(id,url);
    /* Precise parts make one mask per resting point: the oldest go. */
    while(hoverMasks.size>96)hoverMasks.delete(hoverMasks.keys().next().value!);}
  return url;
}

const pngFile=async(canvas:OffscreenCanvas,name:string)=>new File([await canvas.convertToBlob({type:"image/png"})],name,{type:"image/png"});
const upload=(context:DropContext,file:File,kind:"image"|"mask")=>uploadAsset(context.call,context.workspaceId,context.projectId,file,{kind,intermediate:true}).then(asset=>asset.id);
/* Each upload is made once per session: the source as a fresh PNG (the masked edit checks it is the exact picture the
   mask belongs to), a scaled material. */
const uploads=new Map<string,Promise<string>>();
const once=(key:string,make:()=>Promise<string>)=>{let made=uploads.get(key);if(!made){made=make();made.catch(()=>uploads.delete(key));uploads.set(key,made);}return made;};

/** Ready to send: the edit's mask uploaded at the picture's size, and the part's, object's and material's names when
 *  the vision model gave them. */
export type PreparedDrop={mask:string;part?:string;object?:string;material?:string;/** The light on the part, as the vision model saw it. */light?:string;
  /** A small part is edited in a crop (crop-stitch.ts): the crop's box in the picture, the cropped source sent instead of
   *  the whole picture (`mask` is then the crop's mask), and the result is stitched back by stitchDrop. */crop?:{box:Box;source:string}};
export async function prepareDrop(context:DropContext,sourceAssetId:string,map:PartMap,part:number,materialAssetId:string,options:{crop?:boolean}={}):Promise<PreparedDrop>{
  type Named={object?:string;part?:string;material?:string;light?:string};
  /* Names wait behind a render on the same GPU (a queued drop's edit): up to three minutes, then the drop goes without them. */
  const ask=(body:Record<string,string>)=>context.call<Named>(workspacePath(context.workspaceId,"picture-parts"),"POST",{projectId:context.projectId,...body},{timeoutMs:180_000}).catch(()=>({} as Named));
  /* Everything at once: the material is named while the mask is drawn and the part's crop is made and named. */
  const material=ask({materialAssetId});
  const source=await bitmapOf(context,sourceAssetId);
  const maskUpload=(async()=>{
    /* The edit's mask: the part scaled to the picture's size, edges smoothed, then made crisp again. */
    const small=new OffscreenCanvas(map.size,map.size);small.getContext("2d")!.putImageData(new ImageData(partPixels(map,part),map.size,map.size),0,0);
    const full=new OffscreenCanvas(source.width,source.height),fc=full.getContext("2d")!;fc.imageSmoothingQuality="high";fc.drawImage(small,0,0,source.width,source.height);
    /* Then grown by a few pixels (about 0.6 % of the picture): the edit covers the part's old outline, so no rim of the
       old material stays around the new one. */
    const grow=Math.max(3,Math.round(0.006*Math.max(source.width,source.height)))+EXTRA_GROW_PX,wide=new OffscreenCanvas(source.width,source.height),wc=wide.getContext("2d")!;
    wc.filter=`blur(${grow}px)`;wc.drawImage(full,0,0);
    const pixels=wc.getImageData(0,0,source.width,source.height);
    for(let i=0;i<pixels.data.length;i+=4){const v=pixels.data[i]>=24?255:0;pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=v;pixels.data[i+3]=255;}
    fc.putImageData(pixels,0,0);
    /* A small part: the source and the mask cut to the part with room around it, scaled up to the working size. */
    const area=options.crop?maskBox(pixels.data,source.width,source.height):undefined,box=area&&cropFor(area,source.width,source.height);
    if(!box)return {mask:await upload(context,await pngFile(full,"drop-mask.png"),"mask")};
    const work=workSize(box),cut=(from:CanvasImageSource)=>{const c=new OffscreenCanvas(work.width,work.height),cc=c.getContext("2d")!;cc.imageSmoothingQuality="high";cc.drawImage(from,box.x,box.y,box.w,box.h,0,0,work.width,work.height);return c;};
    const cropMask=cut(full),mc=cropMask.getContext("2d")!,mp=mc.getImageData(0,0,work.width,work.height);
    for(let i=0;i<mp.data.length;i+=4){const v=mp.data[i]>=128?255:0;mp.data[i]=mp.data[i+1]=mp.data[i+2]=v;mp.data[i+3]=255;}mc.putImageData(mp,0,0);
    const [mask,cropSource]=await Promise.all([upload(context,await pngFile(cropMask,"drop-mask-crop.png"),"mask"),upload(context,await pngFile(cut(source),"drop-source-crop.png"),"image")]);
    return {mask,crop:{box,source:cropSource}};
  })();
  const partName=(async()=>{
    /* What the vision model reads: a crop around the part (with room around it), at most 512 px, the part tinted. */
    const box=partBox(map,part),sx=box.x*source.width,sy=box.y*source.height,sw=box.w*source.width,sh=box.h*source.height;
    const scale=Math.min(1,512/Math.max(sw,sh)),w=Math.max(1,Math.round(sw*scale)),h=Math.max(1,Math.round(sh*scale));
    const look=new OffscreenCanvas(w,h),lc=look.getContext("2d")!;lc.drawImage(source,sx,sy,sw,sh,0,0,w,h);
    const tint=new OffscreenCanvas(map.size,map.size);tint.getContext("2d")!.putImageData(new ImageData(partPixels(map,part,[30,120,255,150]),map.size,map.size),0,0);
    lc.drawImage(tint,box.x*map.size,box.y*map.size,box.w*map.size,box.h*map.size,0,0,w,h);
    return ask({partAssetId:await upload(context,await pngFile(look,"drop-part.png"),"image")});
  })();
  const [masked,named,materialNamed]=await Promise.all([maskUpload,partName,material]);
  return {...masked,part:named.part,object:named.object,material:materialNamed.material,...(named.light?{light:named.light}:{})};
}

function scaled(context:DropContext,materialId:string,scale:number){
  const {tiles,zoom}=textureLayout(scale);
  return once(`material:${materialId}:${scale}`,async()=>{
    const source=await bitmapOf(context,materialId),canvas=new OffscreenCanvas(source.width,source.height),c=canvas.getContext("2d")!,w=canvas.width,h=canvas.height;
    if(tiles>1)for(let x=0;x<tiles;x++)for(let y=0;y<tiles;y++)c.drawImage(source,x*w/tiles,y*h/tiles,w/tiles,h/tiles);
    else{const sw=w/zoom,sh=h/zoom;c.drawImage(source,(w-sw)/2,(h-sh)/2,sw,sh,0,0,w,h);}
    return upload(context,await pngFile(canvas,`material-x${scale}.png`),"image");
  });
}

/** A drop's mask reaches this many pixels further than the measured growth, and its edge fades over this many more
 *  (user 2026-12-02: the border was a little conservative; +2 px each). */
export const EXTRA_GROW_PX=2,EXTRA_SOFT_PX=2;
/** Put a cropped drop's result back into the whole picture through the part's mask, softened a little so no seam
 *  shows; the stitched picture is uploaded as the drop's result. */
export async function stitchDrop(context:DropContext,sourceAssetId:string,prepared:PreparedDrop,outputAssetId:string):Promise<string>{
  const crop=prepared.crop;if(!crop)return outputAssetId;
  const [source,output,mask]=await Promise.all([bitmapOf(context,sourceAssetId),bitmapOf(context,outputAssetId),bitmapOf(context,prepared.mask)]);
  const {box}=crop,patch=new OffscreenCanvas(box.w,box.h),pc=patch.getContext("2d")!;
  pc.imageSmoothingQuality="high";pc.drawImage(output,0,0,box.w,box.h);
  /* The mask as alpha (white is the part), its edge softened over half the mask's growth (about 0.3 % of the
     picture): the band the edit repainted around the part fades into the original, so no pale rim shows beside it,
     and a part the model drew a little wider keeps a sharp edge (a full growth blurred it; two brass-leg runs,
     2026-12-02); the old outline, a full growth inside the edge, stays covered. */
  const alpha=new OffscreenCanvas(box.w,box.h),ac=alpha.getContext("2d",{willReadFrequently:true})!;
  ac.filter=`blur(${Math.max(1,Math.round(0.003*Math.max(source.width,source.height)))+EXTRA_SOFT_PX}px)`;ac.drawImage(mask,0,0,box.w,box.h);ac.filter="none";
  const a=ac.getImageData(0,0,box.w,box.h);for(let i=0;i<a.data.length;i+=4){a.data[i+3]=a.data[i];a.data[i]=a.data[i+1]=a.data[i+2]=255;}ac.putImageData(a,0,0);
  pc.globalCompositeOperation="destination-in";pc.drawImage(alpha,0,0);
  const whole=new OffscreenCanvas(source.width,source.height),wc=whole.getContext("2d")!;wc.drawImage(source,0,0);wc.drawImage(patch,box.x,box.y);
  return upload(context,await pngFile(whole,"drop-result.png"),"image");
}

export type DropRequest={sourceAssetId:string;prepared:PreparedDrop;materialAssetId:string;scale:number};
/** Send one material drop; resolves with the run (its result lands right of the picture it was dropped on). */
export async function sendDrop(context:DropContext,request:DropRequest):Promise<Run>{
  const edit=dropRoute("edit",context.ready,context.workers);
  if(!edit)throw new Error("No model on this computer can change a part's material. Open Models to set one up.");
  const [source,reference]=await Promise.all([
    request.prepared.crop?Promise.resolve(request.prepared.crop.source):once(`source:${request.sourceAssetId}`,async()=>{const bitmap=await bitmapOf(context,request.sourceAssetId),canvas=new OffscreenCanvas(bitmap.width,bitmap.height);
      canvas.getContext("2d")!.drawImage(bitmap,0,0);return upload(context,await pngFile(canvas,"drop-source.png"),"image");}),
    request.scale===1?Promise.resolve(request.materialAssetId):scaled(context,request.materialAssetId,request.scale),
  ]);
  const {mask,part,object,material,light}=request.prepared;
  return postRun(context.call,context.workspaceId,runBody(context,edit,crypto.randomUUID(),{source_image:source,reference_image:reference,edit_mask:mask},{prompt:materialDropPrompt(part,object,material,light)}));
}
