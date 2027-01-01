/** Material drop (, the user's brief 2026-12-01): drag a material picture onto an object's part and let go;
 *  no words, no painted mask.
 *  1. Geometry first, once per picture: the part grid workflow (manifest `provides: ["part-grid"]`, SAM 3.1 encoded
 *     once, a grid of point prompts decoded in batches) returns every part packed as bits in one 512 x 512 picture. The
 *     browser keeps it as a Uint32 array, so the part under the pointer is one lookup while dragging and the wheel or
 *     Tab walk the set bits (smallest part first, then the parts around it).
 *  2. Names only on drop: the vision model sees the picture (at most 512 px) with the chosen part tinted and names the
 *     part and the object, and names the material, both at once.
 *  3. The drop: whatever has an outline (a part or a whole object) goes to the masked Qwen edit, which changes only that.
 *     The holistic edit (Fibo 2.0 Edit) takes the backdrop, and an outlined drop only when Qwen is not installed; then
 *     only the outline of its answer is pasted back. */
import {cropFor,workSize,type Box} from "./crop-stitch";
import {editsThroughCrop} from "../../image/crop-edit";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {defaultImageDraft,imageRunBodies} from "../../image/image-state";
import {assetThumbUrl,assetUrl,postRun,workspacePath,type Call,type Run,type Worker} from "../api";
import {composerReadyWorker} from "../state";
import {uploadAsset} from "./boards-api";
import {awaitRun} from "../run-poll";
import {guideFromUrl,guideKeyOf,isBackdropPart,partBox,partPixels,type PartMap} from "../../image/part-map";
import type {BakedPartMap} from "../../image/part-bake";
import {preloadSplit,workSplitMap} from "../../image/part-work";
import {readPointMap} from "../../image/part-read";
import {readPhoto} from "../../image/part-photo-read";
import {nativePreview} from "../../image/part-photo-preview";
import {maskBounds} from "../../image/seamless-composite";
import {directGrid,keepPictureEncoded,warmSelector} from "../../image/editor/part-select";
import {waitForCanvasIdle} from "../../ds";
import {pictureSrc} from "./viewport";
/** The picture at 1024, where the value layer finds thin lines (seams) for a 512 part map (part-lines.ts). */
const detailOf=async(url:string)=>{const rgba=await guideFromUrl(pictureSrc(url,1280),1024);return rgba?{rgba,size:1024}:undefined;};
import {pictureFeatures} from "../../image/part-edges";
import {backdropHoles,isSurroundings} from "../../image/backdrop-holes";
import {levelGrid} from "../../image/part-level";
import {loadPartMap,savePartMap} from "../../image/part-cache";
import {missedPiece,SPILL,spillShare} from "../../image/drop-spill";
import {bestAnswer,keepRepeat} from "./drop-repeat";
import {mapIdentity,workExactMask,workAllowMask,workBakeBestWords,workMapFromBlob,workPartMask,workRecolorPartOklab,workSeamlessComposite,workSeamlessTile} from "../../image/part-work";
/* The part map itself lives in src/image/part-map.ts (FotoField reads it too). */
export {partMapFromPixels,partsAt,partPixels,partsInOrder,partBox,mapFromBlob,type PartMap} from "../../image/part-map";

type Manifest=CapabilityManifestV2;
/** `threadId`: the board or chat the drop's run belongs to; FotoField has none. */
export type DropContext={call:Call;workspaceId:string;projectId:string;threadId?:string;ready:readonly Manifest[];workers:Worker[]};

/** The material reader often calls a fur swatch long-haired wool. Ordinary
 * woven and knitted wool still needs the precise edge of the selected part. */
export function raisedFur(material?:string):boolean{
  return !!material&&/\b(?:fur|sheepskin|shearling|shaggy|mohair pile|(?:long|high)[ -](?:hair(?:ed)?|pile)(?:[ -]wool)?)\b/i.test(material);
}

/** On opaque photos a whole furry object can change the silhouette and cast
 * new shadows. Keep transparent cutouts, partial edits and backdrops bounded. */
export function wholeFurPhoto(material:string|undefined,whole:boolean,backdrop:boolean,pixels:ArrayLike<number>){
  if(!whole||backdrop||!raisedFur(material)||!pixels.length)return false;
  for(let i=3;i<pixels.length;i+=4)if(pixels[i]!==255)return false;
  return true;
}

/** The instruction the material edit runs on: the part by name, the material in the vision model's words when it gave
 *  them, the folds and light kept. In holistic mode (Fibo 2.0 Edit), @1 is the picture, @2 is the material swatch, and
 *  @3 is a full-frame blue-tinted selection guide so fibers and bounce light render naturally past the old outline.
 *  "crop": a model without a mask input (manifest `mask: "crop"`, src/image/crop-edit.ts) sees a crop around the part
 *  and no mask; the app pastes its answer back through the part's mask. */
export function materialDropPrompt(part?:string,object?:string,material?:string,light?:string,holistic:boolean|"crop"=false,whole=false,nextTo:readonly string[]=[]){
  const name=part||"marked part",what=object?`the ${name} of the ${object}`:`the ${name}`;
  if(raisedFur(material)&&part!=="background"){
    const image=holistic===true?"@1":"image 1",ref=holistic===true?"@2":"image 2";
    const where=holistic===true?" (blue selection guide @3, never include any blue highlight in the result)":holistic===false?" inside the mask":"";
    const subject=object||name;
    const chair=/\b(?:chair|armchair)\b/i.test(subject);
    const target=whole
      ?`Make the whole ${subject} in ${image}${where} out of ${material}, as shown in ${ref}. Replace the original material and colour of every part and every surface of it, not only a cushion, cover or pad on it. `
        +(chair?"All legs from top to floor, feet, armrests, frame, seat and back are entirely made of the same fluffy fur. ":"")
        +"No part keeps its old material or colour. "
      :`Replace the material of ${what}${where} with ${material} from ${ref}. Change only this part of ${image}. `;
    return target+"A thick soft coat grows directly from each surface. Individual fine hairs stand out in airy uneven tufts, falling lengthwise with gravity on vertical surfaces. Wispy tips give every edge a fuzzy silhouette. "
      +`Keep the exact structure and open gaps, position, framing, light and background of ${image}.${light?` Match the lighting: ${light}.`:""}`;
  }
  /* Whole chosen (user 2026-12-14: fur on the whole green chair landed on its seat only, "it is not applying the material
     to the whole thing"): "change the material of the chair" read as upholstering it. Every part and surface is said. */
  if(whole){
    const thing=object||name,image=holistic===true?"@1":"image 1",ref=holistic===true?"@2":"image 2";
    const look=material?`${material}, as shown in ${ref}`:`the material shown in ${ref}`;
    const where=holistic===true?` (shown highlighted in blue in the selection guide @3; never include any blue highlight or tint in the output)`:holistic===false?" inside the mask":"";
    return `Make the whole ${thing} in ${image}${where} out of ${look}: every part and every surface of it, all of it covered in it, not only a cushion, cover or pad on it; no part keeps its old material or colour. `
      +`Its colour, texture, grain, weave and finish follow ${ref}.${light?` Light it as the picture is lit: ${light}.`:""} Keep its shape, position and size, the framing, the lighting and everything else in ${image} exactly as they are.`;
  }
  if(holistic==="crop"){
    const look=material?`${material}, as shown in image 2`:"the material shown in image 2";
    return `Change only the material of ${what} in image 1 to ${look}: its colour, texture, grain, weave and finish. `
      +`Follow the folds, seams, edges and curvature of the ${name} so it looks made of it.${light?` Light it as the picture is lit: ${light}.`:""} Keep its shape, position and size, the framing, the lighting and everything else in image 1 exactly as they are.`;
  }
  if(holistic){
    const look=material?`${material}, matching the exact material in @2`:"the exact material shown in @2";
    return `Change only the material of ${what} in @1 (shown highlighted in blue in the selection guide @3; never include any blue highlight or tint in the output) to ${look}: its colour, texture, fibers, grain, weave and finish. `
      +`Render the new material realistically on the ${name}, letting natural thickness, soft fibers, folds, seams, shadows and bounce light interact naturally with the surrounding parts.${light?` Match the scene lighting: ${light}.`:""} Keep the camera angle, framing, background and every other part of @1 unchanged.`;
  }
  /* Masked (, same-seed comparison 2026-12-26): the edit model draws the edge itself, so the words say which
     pieces around the part keep their own material. A backdrop is no part of an object: it keeps the plain instruction. */
  const look=material?`${material}, as shown in image 2`:"the material shown in image 2";
  if(part==="background")return `Replace the material of the background inside the mask with ${look}: its colour, texture, grain, weave and finish. `
    +`${light?`Light it as the picture is lit: ${light}. `:""}Keep the shadows and everything outside the mask exactly as they are.`;
  const named=nextTo.map(piece=>`the ${piece}`),keep=named.length>1?`${named.slice(0,-1).join(", ")} and ${named.at(-1)}`:named[0];
  return `In image 1, change only ${what} to ${look}: its colour, texture, grain, weave and finish, with the real edge of that material, slight thickness and a fine contact shadow. `
    +(keep?`Keep ${keep} exactly as in image 1. `:"")
    +`${object?`Every other part of the ${object}`:"Every other part of it"}, including parts that touch, overlap or sit inside the ${name}, keeps its own original material and colour, and so does everything else in image 1. `
    +`Keep the shape, position, framing, lighting${light?` (${light})`:""} and background unchanged. `
    +`Keep the light and the shadows that fall on the ${name} exactly as they fall in image 1.`;
}

/** Texture scale as drawing steps: below 1 the material repeats n x n times, above 1 its middle is enlarged. */
export function textureLayout(scale:number){
  return scale<1?{tiles:Math.max(2,Math.round(1/scale)),zoom:1}:{tiles:1,zoom:Math.max(1,scale)};
}

/** The two workflows, found by what their manifests declare in `provides` (no workflow ids, no guessing from ports). */
export const isPartGrid=(m:Manifest)=>!!m.provides?.includes("part-grid");
export const isMaterialEdit=(m:Manifest)=>!!m.provides?.includes("material-drop")||isCropMaterialEdit(m);
/** A model without a mask input (manifest `mask: "crop"`) that edits pictures and takes the material as a second
 *  picture: it gets a crop around the part and no mask, and stitchDrop pastes its answer back (src/image/crop-edit.ts). */
export const isCropMaterialEdit=(m:Manifest)=>editsThroughCrop(m)&&m.inputs.some(input=>input.id==="reference_image");
/** Whether a material-drop workflow uses an explicit mask input (e.g. Qwen masked edit) vs holistic full-image edit (Fibo 2.0). */
export const isMaskedMaterialEdit=(m:Manifest)=>m.inputs.some(input=>input.id==="edit_mask");
/** The ready model and a worker for a step, or undefined when this computer cannot do it (then nothing is offered).
 *  A drop with an outline (`outlined`: a part or a whole object) takes the masked edit that draws its own edge
 *  (`edge_in_mask`): whoever points at one thing expects only it to change (same-seed blind comparison with Fibo 2.0
 *  2026-12-26,: 15 of 16 judgements; Fibo turned all of three stacked mugs gold). Otherwise holistic
 *  full-image models (no `edit_mask`) are preferred, as for the backdrop. */
export function dropRoute(step:"parts"|"edit",ready:readonly Manifest[],workers:Worker[],outlined=false){
  if(step==="parts"){
    const model=ready.find(isPartGrid),workerId=model?composerReadyWorker(model,workers):"";
    return model&&workerId?{model,workerId}:undefined;
  }
  const candidates=ready.filter(isMaterialEdit).map(model=>({model,workerId:composerReadyWorker(model,workers)})).filter(r=>!!r.workerId);
  /* The trial pack (CREATIVEFIELD_IMAGE_TRIAL) that provides material drops is tried first; a crop-and-paste model
     only after the models that declare material drops. */
  const declared=candidates.filter(r=>r.model.mask!=="crop");
  /* A pack known only through `tasks` (a trial model such as Ideogram 4.6) is never picked without the trial switch. */
  const inMask=outlined?declared.find(r=>r.model.controls.some(control=>control.id==="edge_in_mask")):undefined;
  return candidates.find(r=>r.model.trial)??inMask??declared.find(r=>!isMaskedMaterialEdit(r.model))??declared[0]??candidates.find(r=>!!r.model.provides?.length);
}
const runBody=(context:DropContext,route:{model:Manifest;workerId:string},key:string,inputs:Record<string,string>,controls:Record<string,string|number|boolean>={})=>{
  const base=defaultImageDraft(route.model);
  const [body]=imageRunBodies({projectId:context.projectId,workerId:route.workerId,idempotencyKey:key,routeId:"local"},route.model,{...base,inputs,controls:{...base.controls,...controls}});
  return {...body,...(context.threadId?{threadId:context.threadId}:{})};
};
const bitmapOf=async(context:DropContext,assetId:string)=>createImageBitmap(await (await fetch(assetUrl(context.workspaceId,assetId),{credentials:"same-origin"})).blob());

/** Stage the part grid's model on its worker ahead of a read (a carry started, an edit finished); at most every 20 s,
 *  nothing waits on it, and the worker skips it while a render runs. */
export function warmParts(context:DropContext){
  const route=dropRoute("parts",context.ready,context.workers);
  if(route)warmSelector(context.workspaceId,route.workerId);
}
/** The picture the pointer will most likely reach first, read by the worker ahead of it (part-select.ts). */
export function keepEncoded(context:DropContext,assetId:string){
  const route=dropRoute("parts",context.ready,context.workers);
  if(route)keepPictureEncoded({workspaceId:context.workspaceId,projectId:context.projectId,workerId:route.workerId},assetId);
}
/** Every part of a picture: one run of the part grid (keyed per picture, so reading it again reuses that run). */
export async function readParts(
  context:DropContext,assetId:string,
  deps:{fetcher?:typeof fetch;wait?:(ms:number)=>Promise<void>;retryDelayMs?:number;primePoint?:boolean;directOnly?:boolean;hidden?:()=>boolean}={},
):Promise<PartMap|undefined>{
  if(deps.hidden?.())return;
  const route=dropRoute("parts",context.ready,context.workers);
  const fetcher=deps.fetcher??fetch,wait=deps.wait??(ms=>new Promise(resolve=>setTimeout(resolve,ms))),retryDelayMs=deps.retryDelayMs??800;
  const url=assetUrl(context.workspaceId,assetId);
  const cache=loadPartMap(assetId);
  const photo=await readPhoto(url);
  if(photo)return photo;
  const cached=await cache;
  if(deps.hidden?.())return;
  const guideUrl=pictureSrc(url,512);
  if(!cached&&!route)return;
  const guide=guideFromUrl(guideUrl,512);
  const detailReady=detailOf(url);
  if(cached){
    // A cache hit never contacts the model. Only then is a separate
    // embedding warmup useful for the next fine point.
    if(route&&deps.primePoint)keepEncoded(context,assetId);
    const guideSize=cached.size===512?512:cached.size;
    const resolvedGuide=cached.size===512?await guide:await guideFromUrl(guideUrl,cached.size);
    const detail=await detailReady;
    await waitForCanvasIdle();
    if(deps.hidden?.())return;
    return workSplitMap({...cached,guide:resolvedGuide,guideKey:guideKeyOf(guideUrl,guideSize)},detail);
  }
  if(!route)return;
  const askDirect=()=>directGrid({workspaceId:context.workspaceId,projectId:context.projectId,workerId:route.workerId},assetId,fetcher);
  let pending=true;
  void Promise.all([guide,detailReady]).then(([pixels,detail])=>{
    if(pending&&!deps.hidden?.())preloadSplit(pixels,512,detail);
  });
  let direct=await askDirect();
  pending=false;
  // A swatch hover is speculative. Never post a workflow or wait for a busy worker.
  if(!direct.map&&(deps.directOnly||deps.hidden?.()))return;
  if(direct.status===409||direct.status===503){
    await wait(retryDelayMs);
    if(deps.hidden?.())return;
    direct=await askDirect();
  }
  let map=direct.map;
  if(!map){
    if(deps.hidden?.()||direct.status>=200&&direct.status<300)return;
    const posted=await postRun(context.call,context.workspaceId,runBody(context,route,`part-grid:${assetId}:${route.model.version}`,{source_image:assetId}));
    const run=await awaitRun(context.call,context.workspaceId,posted,500);
    const packed=run.state==="succeeded"?run.output_ids?.[0]:undefined;
    if(!packed)return undefined;
    map=await workMapFromBlob(await (await fetch(assetUrl(context.workspaceId,packed),{credentials:"same-origin"})).blob());
  }
  void savePartMap(assetId,map);
  // A double click opens FotoField with a different, full-resolution guide.
  // Keep the shared raw map but leave the worker free for the visible editor.
  if(deps.hidden?.())return;
  const guided={...map,guide:map.size===512?await guide:await guideFromUrl(guideUrl,map.size),guideKey:guideKeyOf(guideUrl,map.size)};
  const detail=await detailReady;
  await waitForCanvasIdle();
  if(deps.hidden?.())return;
  return workSplitMap(guided,detail);
}
/** The parts at one point, precisely (the pointer rests): SAM's levels there (detail, part, whole), 1024 x 1024,
 *  smallest first; undefined when the worker cannot answer now (busy), then the part map's parts stay. */
/** Where the precise levels were asked for: a picture and a point on it (0..1). */
export type PointerSpot={target:string;u:number;v:number};
/** How far (in picture widths and heights) the pointer may drift and still count as resting where it asked. */
export const REST_RADIUS=0.004;
/** Whether the pointer is still where the precise levels were last asked for (same picture, within REST_RADIUS).
 *  A dragged tile fires dragover about every 50 ms without moving; only a real move asks again (2026-12-02). */
/** A precise read that came back empty (the worker busy reading the picture's parts, or SAM loading again after it was let
 *  go when idle) is asked again this long after, while the pointer still rests there. Without it the lit part stayed at
 *  "No part here" until the pointer moved (user 2026-12-03: "the drag materials thing is stuck"). */
export const POINT_RETRY_MS=500;
/** Forget the asked spot after POINT_RETRY_MS if it is still the one asked, so the next dragover asks again. */
export function askAgainLater(asked:{current:PointerSpot|null},spot:PointerSpot){setTimeout(()=>{if(asked.current===spot)asked.current=null;},POINT_RETRY_MS);}
export const restingAt=(asked:PointerSpot|null,now:PointerSpot)=>!!asked&&asked.target===now.target&&Math.hypot(asked.u-now.u,asked.v-now.v)<=REST_RADIUS;

/** The point read every workspace shares (image/part-read.ts), on the part finder this board's drop uses. */
async function fetchPointResponse(context:DropContext,assetId:string,u:number,v:number,cacheOk:boolean,fetcher:typeof fetch=fetch,signal?:AbortSignal):Promise<{map:PartMap;kind:"grid"|"point"}|undefined>{
  const route=dropRoute("parts",context.ready,context.workers);
  if(!route)return undefined;
  return readPointMap({workspaceId:context.workspaceId,projectId:context.projectId,workerId:route.workerId},assetId,u,v,{cacheOk,fetcher,signal});
}

export async function readPoint(context:DropContext,assetId:string,u:number,v:number,fetcher:typeof fetch=fetch,signal?:AbortSignal):Promise<PartMap|undefined>{
  return (await fetchPointResponse(context,assetId,u,v,false,fetcher,signal))?.map;
}

/** Cold-start point-first reader: returns an instant server-cached part map (`kind: "grid"`) or single-point mask (`kind: "point"`). */
export async function readPointFast(context:DropContext,assetId:string,u:number,v:number,fetcher:typeof fetch=fetch):Promise<{map:PartMap;kind:"grid"|"point"}|undefined>{
  return fetchPointResponse(context,assetId,u,v,true,fetcher);
}

/** How far the lit part reaches past the part, in pixels of a 1024 map. Its edge is the drawn path's own anti-aliasing,
 *  one pixel, with no blur (user 2026-12-03: "the quick selector softness just 1px, no roundness"). */
export const PREVIEW_GROW=1;
/** One part as a white-on-black PNG for the lit part (part-mask-draw.ts), made once per part in the part worker. */
const hoverMasks=new Map<string,{url?:string;made:Promise<string>}>();
const bakedMaps=new Map<string,{identity:string;value?:BakedPartMap;made:Promise<BakedPartMap|undefined>}>();
/** Returns the pre-baked lookup table for `assetId` if background baking already completed, else undefined. */
export const bakedPartsOf=(assetId:string,map?:PartMap):BakedPartMap|undefined=>{
  const entry=bakedMaps.get(assetId);
  return !map||entry?.identity===mapIdentity(map)?entry?.value:undefined;
};
/** Pre-bakes every unique mask combination -> best part index once per picture off the main thread; SVG masks are
 *  generated lazily on first hover so prefetching a board never stalls the worker or UI thread. */
export function bakeParts(workspaceId:string,assetId:string,map:PartMap):Promise<BakedPartMap|undefined>{
  const had=bakedMaps.get(assetId);
  if(had?.identity===mapIdentity(map)){bakedMaps.delete(assetId);bakedMaps.set(assetId,had);return had.made;}
  const entry:{identity:string;value?:BakedPartMap;made:Promise<BakedPartMap|undefined>}={identity:mapIdentity(map),made:Promise.resolve(undefined)};
  const forget=()=>{if(bakedMaps.get(assetId)===entry)bakedMaps.delete(assetId);};
  bakedMaps.delete(assetId);
  bakedMaps.set(assetId,entry);
  entry.made=(async()=>{
    if(map.photo?.native){
      // Every measured hit is a branch + Whole or Whole alone, with no
      // ambiguous levels to rank. Warm the shared URL cache before hovering.
      const baked:BakedPartMap={bestByWord:new Map(),masks:new Array(map.count)};
      entry.value=baked;
      if(nativePreview(map))return baked;
      for(let k=map.count-1;k>=0;k--){
        if(bakedMaps.get(assetId)!==entry)break;
        await partMaskReady(assetId,map,k);
      }
      return baked;
    }
    const grid=levelGrid(map.size),thumb=assetThumbUrl(workspaceId,assetId);
    const features=await pictureFeatures(thumb,grid).catch(()=>undefined);
    const picture=features?{key:`${grid}|${thumb}`,edges:features.edges,lab:features.lab}:undefined;
    const bestEntries=await workBakeBestWords(assetId,map,picture);
    if(!bestEntries){forget();return undefined;}
    const baked:BakedPartMap={bestByWord:new Map(bestEntries),masks:new Array(map.count)};
    entry.value=baked;
    return baked;
  })();
  void entry.made.catch(forget);
  while(bakedMaps.size>24){
    const [old]=bakedMaps.entries().next().value!;
    bakedMaps.delete(old);
  }
  return entry.made;
}
export function partMaskReady(key:string,map:PartMap,part:number):Promise<string>{
  const id=`${mapIdentity(map)}:${part}`,had=hoverMasks.get(id);
  if(had){hoverMasks.delete(id);hoverMasks.set(id,had);return had.made;}
  const entry:{url?:string;made:Promise<string>}={made:workPartMask(map,part,PREVIEW_GROW,key).then(blob=>{
    const url=URL.createObjectURL(blob);
    entry.url=url;
    return url;
  })};
  hoverMasks.set(id,entry);
  void entry.made.catch(()=>{if(hoverMasks.get(id)===entry)hoverMasks.delete(id);});
  /* Single ownership in `hoverMasks`: the oldest go, and their blob URLs with them. */
  while(hoverMasks.size>96){const [old,gone]=hoverMasks.entries().next().value!;hoverMasks.delete(old);void gone.made.then(url=>URL.revokeObjectURL(url),()=>{});}
  return entry.made;
}
export function cachedMask(map:PartMap,part:number){
  const id=`${mapIdentity(map)}:${part}`,entry=hoverMasks.get(id);
  if(entry){hoverMasks.delete(id);hoverMasks.set(id,entry);}
  return entry?.url;
}
const pixelsOf=(source:ImageBitmap)=>{const c=new OffscreenCanvas(source.width,source.height).getContext("2d",{willReadFrequently:true})!;c.drawImage(source,0,0);return c.getImageData(0,0,source.width,source.height).data;};
/** Locally prepare the same partMaskAt result used by both Apply paths.
 * Keep one promise per proposal. Changing level or chaining onto a new asset invalidates it. A level may come from
 * another read of the picture (drop-levels.ts), and part numbers repeat across reads: `of` says which map. */
export function maskPreparation(context:DropContext,sourceId:string,map:PartMap){
  const url=assetUrl(context.workspaceId,sourceId);
  let picture:Promise<{width:number;height:number;pixels:Uint8ClampedArray}>|undefined;
  let latest:{of:PartMap;part:number;made:Promise<Uint8ClampedArray|undefined>}|undefined;
  let swatch:{of:PartMap;part:number;color:string;made:Promise<File|undefined>}|undefined;
  const prepare=(part:number,of=map)=>{
    if(latest?.part===part&&latest.of===of)return latest.made;
    // Only decode once while Tab or the picker changes the target size.
    picture??=bitmapOf(context,sourceId).then(source=>{
      try{return {width:source.width,height:source.height,pixels:pixelsOf(source)};}
      finally{source.close();}
    });
    const made:Promise<Uint8ClampedArray|undefined>=picture.then(async({width,height,pixels})=>{
      if(latest?.made!==made)return;
      return (await workExactMask(of,part,url,width,height,pixels)).rgba;
    }).catch(()=>undefined);
    latest={of,part,made};
    return made;
  };
  // Swatches are entirely local. Hide recolouring and encoding under the
  // confirmation pause as well. Only Apply can upload the result.
  const colorFile=(part:number,color:string,of=map)=>{
    if(swatch?.part===part&&swatch.of===of&&swatch.color===color)return swatch.made;
    const mask=prepare(part,of);
    const made:Promise<File|undefined>=mask.then(async rgba=>{
      if(!rgba||!picture||swatch?.made!==made)return;
      const {pixels,width,height}=await picture;
      const output=await workRecolorPartOklab(pixels,rgba,width,height,color);
      if(swatch?.made!==made)return;
      return swatchPng(output,width,height,color);
    }).catch(()=>undefined);
    swatch={of,part,color,made};
    return made;
  };
  return {
    prepare,colorFile,
    cancel:()=>{latest=undefined;swatch=undefined;picture=undefined;},
    get:(source:string,part:number,of=map)=>source===sourceId&&latest?.part===part&&latest.of===of?latest.made:undefined,
  };
}
type Preparation=ReturnType<typeof maskPreparation>;
async function exactMask(context:DropContext,sourceId:string,map:PartMap,part:number,bitmap:ImageBitmap,prepared?:Preparation,pixels?:Uint8ClampedArray){
  const ready=await prepared?.get(sourceId,part,map);
  const {width,height}=bitmap;
  if(ready?.length===width*height*4)return ready;
  return (await workExactMask(map,part,assetUrl(context.workspaceId,sourceId),width,height,pixels??pixelsOf(bitmap))).rgba;
}
/** Whether a drop needs the part's exact mask: every outlined part or object does (cut, or pasted back through it); the
 *  backdrop only when its route is a masked or crop edit. Same route as prepareDrop. */
export function usesExactMask(context:DropContext,backdrop=false){
  const edit=dropRoute("edit",context.ready,context.workers,!backdrop);
  return !backdrop||!edit||isMaskedMaterialEdit(edit.model)||edit.model.mask==="crop";
}
const pngFile=async(canvas:OffscreenCanvas,name:string)=>new File([await canvas.convertToBlob({type:"image/png"})],name,{type:"image/png"});
const upload=(context:DropContext,file:File,kind:"image"|"mask")=>uploadAsset(context.call,context.workspaceId,context.projectId,file,{kind,intermediate:true}).then(asset=>asset.id);
/* Each upload is made once per session: the source as a fresh PNG (the masked edit checks it is the exact picture the
   mask belongs to), a scaled material. */
const MAX_SESSION_UPLOADS=64;
const uploads=new Map<string,Promise<string>>();
const once=(key:string,make:()=>Promise<string>)=>{
  const existing=uploads.get(key);
  if(existing){uploads.delete(key);uploads.set(key,existing);return existing;}
  const made=make();
  made.catch(()=>{if(uploads.get(key)===made)uploads.delete(key);});
  uploads.set(key,made);
  while(uploads.size>MAX_SESSION_UPLOADS)uploads.delete(uploads.keys().next().value!);
  return made;
};

/** Ready to send: the edit's mask uploaded at the picture's size, and the part's, object's and material's names when
 *  the vision model gave them. */
export type PreparedDrop={mask:string;/** Crisp part mask at the patch size, used by stitchDrop for seamless client-side compositing. */partMask?:string;part?:string;object?:string;material?:string;/** The object's other pieces as the vision model named them: the masked edit is told to keep them. */nextTo?:string[];/** The light on the part, as the vision model saw it. */light?:string;
  /** The route the drop was prepared for (dropRoute): a part or object, not the backdrop. The send takes the same one,
   *  whatever the namer called the part. */outlined?:boolean;
  /** A small part is edited in a crop (crop-stitch.ts): the crop's box in the picture, the cropped source sent instead of
   *  the whole picture (`mask` is then the crop's mask), and the result is stitched back by stitchDrop. */crop?:{box:Box;source:string};
  /** The whole object was chosen (not one of its parts): the instruction names every part and surface of it. */whole?:boolean;
  /** The edit model got no mask (manifest `mask: "crop"`), only the crop and the part's name: whatever it changed beside
   *  the part is not the part, so stitchDrop pastes back the part alone (user 2026-12-11: a vest named "backrest" got a
   *  wool chair back, and the guided blend kept the wool around the shoulders). */strict?:boolean};
export async function prepareDrop(context:DropContext,sourceAssetId:string,map:PartMap,part:number,materialAssetId:string,options:{whole?:boolean;prepared?:Preparation}={}):Promise<PreparedDrop>{
  type Named={object?:string;part?:string;material?:string;light?:string;next_to?:string[]};
  const backdrop=isBackdropPart(map,part),edit=dropRoute("edit",context.ready,context.workers,!backdrop);
  const holistic=!!edit&&!isMaskedMaterialEdit(edit.model)&&edit.model.mask!=="crop";
  /* Names wait behind a render on the same GPU (a queued drop's edit): up to three minutes, then the drop goes without them. */
  const ask=(body:Record<string,string|boolean>)=>context.call<Named>(workspacePath(context.workspaceId,"picture-parts"),"POST",{projectId:context.projectId,...body},{timeoutMs:180_000}).catch(()=>({} as Named));
  /* Everything at once: the material is named while the guide/mask is drawn and the part is named. */
  const material=ask({materialAssetId});
  const source=await bitmapOf(context,sourceAssetId);
  try{
    const maskUpload=(async()=>{
      const pixels=edit?.model.mask==="crop"&&options.whole&&!backdrop?pixelsOf(source):undefined;
      // A crop-only model can already edit the full picture. Reuse the
      // full-frame route: no cropped source, no clipping mask on return.
      const fullFur=edit?.model.mask==="crop"&&pixels&&
        wholeFurPhoto((await material).material,!!options.whole,backdrop,pixels);
      if(holistic||fullFur){
        /* Full-frame drops keep their guide for the board. Only models
           accepting a third reference receive it. No crop or partMask
           means Canvas and stitchDrop both keep the full model result. */
        const scale=Math.min(1,768/Math.max(source.width,source.height));
        const gw=Math.max(1,Math.round(source.width*scale)),gh=Math.max(1,Math.round(source.height*scale));
        const guide=new OffscreenCanvas(gw,gh),gc=guide.getContext("2d")!;
        gc.imageSmoothingQuality="high";
        gc.fillStyle="#e8e8e8";gc.fillRect(0,0,gw,gh);
        gc.drawImage(source,0,0,gw,gh);
        const tint=new OffscreenCanvas(map.size,map.size);
        tint.getContext("2d")!.putImageData(new ImageData(partPixels(map,part,[30,120,255,145]),map.size,map.size),0,0);
        gc.drawImage(tint,0,0,gw,gh);
        const mask=upload(context,await pngFile(guide,"drop-guide.png"),"image");
        if(!holistic||backdrop)return {mask:await mask};
        /* A model without a mask redraws the whole picture: only the outlined part or object is pasted back. */
        const outline=new OffscreenCanvas(source.width,source.height),oc=outline.getContext("2d")!;
        const cut=await exactMask(context,sourceAssetId,map,part,source,options.prepared,pixels),on=oc.createImageData(source.width,source.height);
        for(let i=0;i<cut.length;i+=4){on.data[i]=on.data[i+1]=on.data[i+2]=cut[i+3]>127?255:0;on.data[i+3]=255;}
        oc.putImageData(on,0,0);
        return {mask:await mask,partMask:await upload(context,await pngFile(outline,"drop-part-mask.png"),"mask"),strict:true};
      }
      /* The part at the picture's size in FotoField quick select's shape (part-smooth.ts partMaskAt: smooth, laid onto
         the picture's own edges), so the material stops at the seam and both workspaces cut the same part alike. */
      const rgba=await exactMask(context,sourceAssetId,map,part,source,options.prepared,pixels);
      const area=maskBounds(rgba,source.width,source.height,4,3),box=area&&cropFor(area,source.width,source.height);
      const patchBox=box??{x:0,y:0,w:source.width,h:source.height};
      const patchTotal=patchBox.w*patchBox.h,patchBinary=new Uint8Array(patchTotal);
      const partCanvas=new OffscreenCanvas(patchBox.w,patchBox.h),pc=partCanvas.getContext("2d")!,partImg=pc.createImageData(patchBox.w,patchBox.h);
      for(let y=0;y<patchBox.h;y++){
        const srcRow=(patchBox.y+y)*source.width+patchBox.x,dstRow=y*patchBox.w;
        for(let x=0;x<patchBox.w;x++){
          const on=rgba[(srcRow+x)*4+3]>127?1:0;patchBinary[dstRow+x]=on;
          const v=on?255:0,p=(dstRow+x)*4;partImg.data[p]=partImg.data[p+1]=partImg.data[p+2]=v;partImg.data[p+3]=255;
        }
      }
      pc.putImageData(partImg,0,0);

      /* A backdrop's room to change ends at the object: grown like a part, it covered the chair's legs and frame, and the
         masked model gilded the chair instead of the backdrop (2026-12-11). */
      const allowBytes=backdrop?patchBinary.map(v=>v?255:0):await workAllowMask(patchBinary,patchBox.w,patchBox.h,source.width,source.height);
      const allowCanvas=new OffscreenCanvas(patchBox.w,patchBox.h),ac=allowCanvas.getContext("2d")!,allowImg=ac.createImageData(patchBox.w,patchBox.h);
      for(let i=0;i<patchTotal;i++){const v=allowBytes[i],p=i*4;allowImg.data[p]=allowImg.data[p+1]=allowImg.data[p+2]=v;allowImg.data[p+3]=255;}
      ac.putImageData(allowImg,0,0);

      if(!box){
        const [mask,partMask]=await Promise.all([upload(context,await pngFile(allowCanvas,"drop-mask.png"),"mask"),upload(context,await pngFile(partCanvas,"drop-part-mask.png"),"mask")]);
        return {mask,partMask};
      }
      const work=workSize(box),cut=(from:CanvasImageSource)=>{const c=new OffscreenCanvas(work.width,work.height),cc=c.getContext("2d")!;cc.imageSmoothingQuality="high";cc.drawImage(from,0,0,box.w,box.h,0,0,work.width,work.height);return c;};
      /* Fill neutral studio grey behind transparent cutouts so the edit model lights the new material cleanly instead of
         seeing pitch-black rgba(0,0,0,0) behind the object (stitchDrop preserves the original transparent silhouette). */
      const sourceCut=new OffscreenCanvas(work.width,work.height),sc=sourceCut.getContext("2d")!;sc.imageSmoothingQuality="high";sc.fillStyle="#e8e8e8";sc.fillRect(0,0,work.width,work.height);sc.drawImage(source,box.x,box.y,box.w,box.h,0,0,work.width,work.height);
      const [mask,partMask,cropSource]=await Promise.all([
        upload(context,await pngFile(cut(allowCanvas),"drop-mask-crop.png"),"mask"),
        upload(context,await pngFile(partCanvas,"drop-part-mask.png"),"mask"),
        upload(context,await pngFile(sourceCut,"drop-source-crop.png"),"image"),
      ]);
      return {mask,partMask,crop:{box,source:cropSource}};
    })();
    const partName=(async()=>{
      /* What the vision model reads: a crop around the part (with room around it), at most 512 px, the part tinted. */
      const box=partBox(map,part),sx=box.x*source.width,sy=box.y*source.height,sw=box.w*source.width,sh=box.h*source.height;
      const scale=Math.min(1,512/Math.max(sw,sh)),w=Math.max(1,Math.round(sw*scale)),h=Math.max(1,Math.round(sh*scale));
      const look=new OffscreenCanvas(w,h),lc=look.getContext("2d")!;lc.drawImage(source,sx,sy,sw,sh,0,0,w,h);
      const tint=new OffscreenCanvas(map.size,map.size);tint.getContext("2d")!.putImageData(new ImageData(partPixels(map,part,[30,120,255,150]),map.size,map.size),0,0);
      lc.drawImage(tint,box.x*map.size,box.y*map.size,box.w*map.size,box.h*map.size,0,0,w,h);
      /* The whole object chosen: its name is the part (the prompt then says "the coffee mug", not one of its parts).
         The backdrop is never "the whole object", even when it is the top level at the point. */
      return ask({partAssetId:await upload(context,await pngFile(look,"drop-part.png"),"image"),...(options.whole&&!backdrop?{whole:true}:{})});
    })();
    const [masked,named,materialNamed]=await Promise.all([maskUpload,partName,material]);
    /* A lit backdrop is named by its place, not by what the reader sees in front of it (it said "lounge chair"). */
    const names=backdrop?{part:"background"}:{part:named.part==="background"?undefined:named.part,object:named.object,...(named.next_to?.length?{nextTo:named.next_to}:{})};
    return {...masked,...names,material:materialNamed.material,...(backdrop?{}:{outlined:true}),...(options.whole&&!backdrop?{whole:true}:{}),...(named.light?{light:named.light}:{}),...(edit?.model.mask==="crop"&&masked.partMask?{strict:true}:{})};
  }finally{source.close();}
}

function scaled(context:DropContext,materialId:string,scale:number){
  const {tiles,zoom}=textureLayout(scale);
  return once(`material:${materialId}:${scale}`,async()=>{
    const source=await bitmapOf(context,materialId);
    try{
      const canvas=new OffscreenCanvas(source.width,source.height),c=canvas.getContext("2d")!,w=canvas.width,h=canvas.height;
      if(tiles>1){
        /* Quilt the swatch so multi-tile repeats ("Texture scale: Finer") have zero visible borders. */
        const raw=new OffscreenCanvas(w,h),rc=raw.getContext("2d",{willReadFrequently:true})!;
        rc.drawImage(source,0,0,w,h);
        const tiled=await workSeamlessTile(rc.getImageData(0,0,w,h).data,w,h);
        rc.putImageData(new ImageData(new Uint8ClampedArray(tiled),w,h),0,0);
        for(let x=0;x<tiles;x++)for(let y=0;y<tiles;y++)c.drawImage(raw,x*w/tiles,y*h/tiles,w/tiles,h/tiles);
      }else{const sw=w/zoom,sh=h/zoom;c.drawImage(source,(w-sw)/2,(h-sh)/2,sw,sh,0,0,w,h);}
      return upload(context,await pngFile(canvas,`material-x${scale}.png`),"image");
    }finally{source.close();}
  });
}

/** Said instead of landing a copy that looks the same as the picture. */
export const UNCHANGED_DROP="The material did not take on this part. Try the drop again on the part itself, or with another material.";
/** Whether the part came back as it was: under 1.5 levels of mean change. On 2026-12-11's drops the model's answer
 *  changed a real part by 10 to 90 levels and a misnamed backdrop by 0.55. */
export function unchangedPart(result:ArrayLike<number>,original:ArrayLike<number>,mask:ArrayLike<number>,floor=1.5):boolean{
  let sum=0,n=0;
  for(let i=0;i<mask.length;i++){if(!mask[i])continue;const p=i*4;sum+=Math.abs(result[p]-original[p])+Math.abs(result[p+1]-original[p+1])+Math.abs(result[p+2]-original[p+2]);n++;}
  return n>0&&sum/(3*n)<floor;
}
/** The soft edge, in px, of a part pasted back out of a whole redrawn picture. */
const REDRAWN_FEATHER=6;
/** Whether an answer drawn without a mask can stand as it is: it changed no more outside the part than the limit a
 *  second try uses (drop-spill.ts). Pasting it back through the outline then only cuts into it (a ragged spout). */
const stayedOnPart=(answer:Uint8ClampedArray,original:Uint8ClampedArray,part:Uint8ClampedArray,width:number,height:number)=>
  /* A transparent cutout is always pasted: the redrawn frame has a background where the picture has none. */
  original.every((value,i)=>i%4!==3||value>250)&&
  spillShare(answer,original,part,new Uint8ClampedArray(part.length).fill(255),width,height)<=SPILL.limit;
/** Stitch a Canvas drop's result back into the full picture with outward C1 feathering, micro-alignment, and local tone match.
 *  The part's mask is a guide: what the model really changed next to it (fibres over the outline, the contact) is kept too,
 *  unless the model got no mask (`strict`): then only the part is pasted back. Cut from a crop it has a hard edge (no
 *  glow into the neighbour). Drawn on the whole picture, the answer stands as it is when it stayed on the part, else
 *  the part is pasted back with a soft edge. */
export async function stitchDrop(context:DropContext,sourceAssetId:string,prepared:PreparedDrop,outputAssetId:string):Promise<string>{
  if(!prepared.crop&&!prepared.partMask)return outputAssetId;
  const {answer,spilled}=await pastedAnswer(context,sourceAssetId,prepared,outputAssetId);
  const [source,output,maskBitmap]=await Promise.all([bitmapOf(context,sourceAssetId),bitmapOf(context,answer),bitmapOf(context,prepared.partMask??prepared.mask)]);
  try{
    const box=prepared.crop?.box??{x:0,y:0,w:source.width,h:source.height};
    const genCanvas=new OffscreenCanvas(box.w,box.h),gc=genCanvas.getContext("2d",{willReadFrequently:true})!;
    gc.imageSmoothingQuality="high";gc.drawImage(output,0,0,box.w,box.h);
    const origCanvas=new OffscreenCanvas(box.w,box.h),oc=origCanvas.getContext("2d",{willReadFrequently:true})!;
    oc.drawImage(source,box.x,box.y,box.w,box.h,0,0,box.w,box.h);
    const maskCanvas=new OffscreenCanvas(box.w,box.h),mc=maskCanvas.getContext("2d",{willReadFrequently:true})!;
    mc.imageSmoothingQuality="high";mc.drawImage(maskBitmap,0,0,box.w,box.h);
    const genData=gc.getImageData(0,0,box.w,box.h),origData=oc.getImageData(0,0,box.w,box.h),maskPixels=mc.getImageData(0,0,box.w,box.h).data;
    const total=box.w*box.h,mask=new Uint8Array(total);
    for(let i=0;i<total;i++)mask[i]=maskPixels[i*4]>=128?1:0;
    const redrawn=!!prepared.strict&&!prepared.crop;
    if(redrawn&&!unchangedPart(genData.data,origData.data,mask)&&stayedOnPart(genData.data,origData.data,maskPixels,box.w,box.h))return outputAssetId;
    /* A backdrop is also seen through the object's gaps (under a chair's arms): what the model made of them goes back too. */
    const backdrop=!prepared.crop&&isSurroundings(mask,box.w,box.h);
    const paste=backdrop?backdropHoles(genData.data,origData.data,mask,box.w,box.h):mask;
    /* A masked edit's own edge is judged stretch by stretch (edge-stretch.ts): a green cord ran onto the armrest while
       the outline was tight elsewhere. A model without a mask that ran past a crop is cut near the outline. Raised fur is
       meant to reach over it. */
    const reaches=!backdrop&&!raisedFur(prepared.material);
    const near=redrawn||(!!prepared.strict&&spilled&&reaches);
    const rgba=await workSeamlessComposite({
      generated:genData.data,original:origData.data,mask:paste,width:box.w,height:box.h,
      fullWidth:source.width,fullHeight:source.height,
      cropEdges:{left:box.x>0,top:box.y>0,right:box.x+box.w<source.width,bottom:box.y+box.h<source.height},
      /* A backdrop ends at the object on every route: what a masked model changed beside it (a gilded leg tip) is not it. */
      mode:"blend",guide:!prepared.strict&&!backdrop,perStretch:!prepared.strict&&reaches,hardEdge:(!!prepared.strict&&!redrawn)||backdrop,feather:near?REDRAWN_FEATHER:undefined,
    });
    /* The model's own answer, not our composite: the colour match can tint a part the model left alone (a backdrop next to
       a chair the model gilded measured 0.55 raw and 4.4 composited, all of it lilac). */
    if(unchangedPart(genData.data,origData.data,mask))throw new Error(UNCHANGED_DROP);
    const patch=new OffscreenCanvas(box.w,box.h);
    patch.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(rgba),box.w,box.h),0,0);
    const whole=new OffscreenCanvas(source.width,source.height),wc=whole.getContext("2d")!;
    wc.drawImage(source,0,0);wc.drawImage(patch,box.x,box.y);
    return upload(context,await pngFile(whole,"drop-result.png"),"image");
  }finally{source.close();output.close();maskBitmap.close();}
}

export type DropRequest={sourceAssetId:string;prepared:PreparedDrop;materialAssetId:string;scale:number};
/** Send one material drop; resolves with the run (its result lands right of the picture it was dropped on). */
export async function sendDrop(context:DropContext,request:DropRequest):Promise<Run>{
  const edit=dropRoute("edit",context.ready,context.workers,request.prepared.outlined??request.prepared.part!=="background");
  if(!edit)throw new Error("No model on this computer can change a part's material. Open Models to set one up.");
  const cropEdit=edit.model.mask==="crop",holistic=!isMaskedMaterialEdit(edit.model)&&!cropEdit;
  const [source,reference]=await Promise.all([
    !holistic&&request.prepared.crop?Promise.resolve(request.prepared.crop.source):once(`source:${request.sourceAssetId}`,async()=>{const bitmap=await bitmapOf(context,request.sourceAssetId);
      try{
        const canvas=new OffscreenCanvas(bitmap.width,bitmap.height),c=canvas.getContext("2d")!;
        c.fillStyle="#e8e8e8";c.fillRect(0,0,bitmap.width,bitmap.height);c.drawImage(bitmap,0,0);
        return upload(context,await pngFile(canvas,"drop-source.png"),"image");
      }finally{bitmap.close();}}),
    request.scale===1?Promise.resolve(request.materialAssetId):scaled(context,request.materialAssetId,request.scale),
  ]);
  const {mask,part,object,material,light,whole,nextTo}=request.prepared;
  if(cropEdit){
    /* No mask goes to a model without a mask input: the crop (or the whole picture for a large part) and the material;
       stitchDrop pastes the answer back through the part's mask. */
    return postRun(context.call,context.workspaceId,runBody(context,edit,crypto.randomUUID(),
      {source_image:source,reference_image:reference},{prompt:materialDropPrompt(part,object,material,light,"crop",whole)}));
  }
  if(holistic){
    return postRun(context.call,context.workspaceId,runBody(context,edit,crypto.randomUUID(),
      {source_image:source,reference_image:reference,...(mask?{reference_image_2:mask}:{})},
      {prompt:materialDropPrompt(part,object,material,light,true,whole),improve_prompt:true}));
  }
  const inputs={source_image:source,reference_image:reference,edit_mask:mask},prompt=materialDropPrompt(part,object,material,light,false,whole,nextTo);
  const inMask=edit.model.controls.some(control=>control.id==="edge_in_mask");
  const run=await postRun(context.call,context.workspaceId,runBody(context,edit,crypto.randomUUID(),inputs,{prompt,...(inMask?{edge_in_mask:true}:{})}));
  /* One more try with another seed if the answer runs past the part: only where it costs nothing (a local worker). */
  if(inMask&&request.prepared.partMask&&(context.workers.find(worker=>worker.id===edit.workerId) as Worker&{kind?:string}).kind==="local")
    /* No thread: the second answer is this drop's own working frame, not another result on the board or in the chat. */
    keepRepeat(request.prepared.partMask,{call:context.call,workspaceId:context.workspaceId,runId:run.id,send:()=>postRun(context.call,context.workspaceId,
      runBody({...context,threadId:undefined},edit,crypto.randomUUID(),inputs,{prompt,edge_in_mask:true,seed:Math.floor(Math.random()*2147483647)}))});
  return run;
}

/** Which answer the stitch pastes (drop-repeat.ts): the drop's own, or its second try, by how far each ran past the part
 *  (a piece of the part left undrawn counts as the worst); `spilled` says the pasted one still ran past it. */
async function pastedAnswer(context:DropContext,sourceAssetId:string,prepared:PreparedDrop,outputAssetId:string){
  const measured=new Map<string,{ring:number;missed:boolean}>();
  const measure=async(answerId:string)=>{
    const known=measured.get(answerId);
    if(known)return known;
    const [source,answer,part,allow]=await Promise.all([sourceAssetId,answerId,prepared.partMask!,prepared.mask].map(id=>bitmapOf(context,id)));
    try{
      const {width,height}=answer,box=prepared.crop?.box??{x:0,y:0,w:source.width,h:source.height};
      const read=(picture:ImageBitmap,from?:Box)=>{
        const c=new OffscreenCanvas(width,height).getContext("2d",{willReadFrequently:true})!;
        if(from)c.drawImage(picture,from.x,from.y,from.w,from.h,0,0,width,height);else c.drawImage(picture,0,0,width,height);
        return c.getImageData(0,0,width,height).data;
      };
      const drawn=read(answer),before=read(source,box),inside=read(part);
      const found={ring:spillShare(drawn,before,inside,read(allow),width,height),missed:missedPiece(drawn,before,inside,width,height)};
      measured.set(answerId,found);
      return found;
    }finally{source.close();answer.close();part.close();allow.close();}
  };
  const answer=await bestAnswer(prepared.partMask,outputAssetId,async id=>{const m=await measure(id);return m.missed?1:m.ring;});
  const spilled=await measure(answer).then(m=>m.ring>SPILL.limit,()=>false);
  return {answer,spilled};
}

/** Instant 60 fps zero-GPU CMF recolour: apply a Canvas colour swatch onto a SAM part preserving shading and speculars. */
function swatchPng(output:Uint8ClampedArray,width:number,height:number,color:string){
  const canvas=new OffscreenCanvas(width,height);
  canvas.getContext("2d")!.putImageData(new ImageData(output,width,height),0,0);
  return pngFile(canvas,`swatch-${color.replace("#","")}.png`);
}
export async function applySwatchToPart(context:DropContext,sourceAssetId:string,map:PartMap,part:number,colorHex:string,prepared?:Preparation):Promise<string>{
  const file=await prepared?.colorFile(part,colorHex,map);
  if(file)return upload(context,file,"image");
  const source=await bitmapOf(context,sourceAssetId);
  try{
    const pixels=pixelsOf(source);
    const mask=await exactMask(context,sourceAssetId,map,part,source,prepared,pixels);
    const output=await workRecolorPartOklab(pixels,mask,source.width,source.height,colorHex);
    return upload(context,await swatchPng(output,source.width,source.height,colorHex),"image");
  }finally{source.close();}
}
