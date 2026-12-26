import type {PartMap} from "./part-map";
import {workPhotoMap} from "./part-work";

// A picture is decoded once across Quick select, material pickup and precise
// points. Keep only a small number of original-resolution label/coverage pairs.
const photos=new Map<string,Promise<PartMap|undefined>>();
const MAX_PHOTOS=4;
const MAX_PIXELS=4_194_304;

export function rememberPhoto(url:string,map:Promise<PartMap|undefined>){
  photos.delete(url);
  photos.set(url,map);
  if(photos.size>MAX_PHOTOS)photos.delete(photos.keys().next().value!);
}

export function readPhoto(url?:string,canvas?:HTMLCanvasElement):Promise<PartMap|undefined>{
  if(typeof Worker==="undefined" || typeof OffscreenCanvas==="undefined" || typeof createImageBitmap==="undefined")
    return Promise.resolve(undefined);
  const prior=url?photos.get(url):undefined;
  if(prior){rememberPhoto(url!,prior);return prior;}
  const made=(async()=>{
    if(canvas && canvas.width*canvas.height>MAX_PIXELS)return;
    if(!canvas&&!url)return;
    const bitmap=canvas?await createImageBitmap(canvas):await bitmapFromUrl(url!);
    try{
      if(bitmap.width*bitmap.height<=MAX_PIXELS)return await workPhotoMap(bitmap);
    }finally{bitmap.close();}
  })().catch(()=>undefined);
  if(url)rememberPhoto(url,made);
  return made;
}

async function bitmapFromUrl(url:string){
  const response=await fetch(url,{credentials:"same-origin",signal:AbortSignal.timeout(5000)});
  if(!response.ok)throw new Error("Photo unavailable");
  return createImageBitmap(await response.blob());
}
