import type {PartMap} from "./part-map";
import {preparePhotoWorker,workPhotoMap} from "./part-work";
import {conservingMasks,partMemory} from "./part-memory";
import {preparePhotoPreview} from "./part-photo-preview";

// A picture is decoded once across Quick select, material pickup and precise
// points. Keep only a small number of original-resolution label/coverage pairs.
const photos=new Map<string,Promise<PartMap|undefined>>();
const MAX_PHOTOS=4;
const MAX_PIXELS=4_194_304;

export function pendingPhoto(url:string){return photos.get(url);}

export function rememberPhoto(url:string,map:Promise<PartMap|undefined>){
  const old=photos.get(url);
  if(old)partMemory.forget(old);
  photos.delete(url);
  photos.set(url,map);
  if(photos.size>MAX_PHOTOS){
    const first=photos.keys().next().value!;
    partMemory.forget(photos.get(first)!);
    photos.delete(first);
  }
  void map.then(value=>{
    if(value&&photos.get(url)===map)partMemory.keep(map,value,()=>photos.delete(url));
  },()=>{if(photos.get(url)===map)photos.delete(url);});
}

// Only the settled target, one speculative decode at a time. A local grid
// may follow a confirmed contour miss. Never submit a workflow or upload.
let predicting=false,latestIntent=0;
export function predictPhoto(url:string,onIntent?:()=>void,onUnmeasured?:()=>void){
  const intent=++latestIntent;
  let left=false;
  const timer=setTimeout(()=>{
    if(intent!==latestIntent||document.hidden||conservingMasks())return;
    onIntent?.();
    if(predicting)return;
    predicting=true;
    const job=readPhoto(url);
    void job.then(map=>{
      if(left||intent!==latestIntent||photos.get(url)!==job||document.hidden||conservingMasks())return;
      if(map?.photo?.native)preparePhotoPreview();
      else onUnmeasured?.();
    }).finally(()=>{predicting=false;});
  },90);
  return ()=>{left=true;clearTimeout(timer);};
}

export function readPhoto(url?:string,canvas?:HTMLCanvasElement):Promise<PartMap|undefined>{
  if(typeof Worker==="undefined" || typeof OffscreenCanvas==="undefined" || typeof createImageBitmap==="undefined")
    return Promise.resolve(undefined);
  const prior=url?photos.get(url):undefined;
  if(prior){photos.delete(url!);photos.set(url!,prior);partMemory.touch(prior);return prior;}
  const made=(async()=>{
    if(canvas && canvas.width*canvas.height>MAX_PIXELS)return;
    if(!canvas&&!url)return;
    preparePhotoWorker();
    const bitmap=canvas?await createImageBitmap(canvas):await bitmapFromUrl(url!);
    try{
      if(bitmap.width*bitmap.height<=MAX_PIXELS)return await workPhotoMap(bitmap);
    }finally{bitmap.close();}
  })().catch(()=>{
    if(url&&photos.get(url)===made)photos.delete(url);
    return undefined;
  });
  if(url)rememberPhoto(url,made);
  return made;
}

async function bitmapFromUrl(url:string){
  const response=await fetch(url,{credentials:"same-origin",signal:AbortSignal.timeout(5000)});
  if(!response.ok)throw new Error("Photo unavailable");
  return createImageBitmap(await response.blob());
}
