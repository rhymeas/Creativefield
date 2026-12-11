/** The page's side of the part worker (part-work.worker.ts): one worker for the material drop's level choice and lit
 *  masks, shared by the canvas and the Simple chat. Where no worker can start (tests, an old browser) the same work
 *  runs here. Maps go with each ask (a copy of a few MB, a few milliseconds), so the worker holds no state that can
 *  fall out of step with the page's. */
import {bakeBestWords,bakePartMap} from "./part-bake";
import {firstRealLevel} from "./part-level";
import {partMaskSvg} from "./part-mask-draw";
import {mapFromBlob,type PartMap} from "./part-map";
import {recolorPartOklab} from "./oklab";
import {buildAllowMask,edt2d,maskBounds,seamlessCompositePixels,seamlessEdgeParams,type CropEdges} from "./seamless-composite";
import {makeSeamlessTile} from "./seamless-tile";
import type {PartWorkAnswer,PartWorkAsk} from "./part-work.worker";

let worker:Worker|null|undefined,asked=0;
const waiting=new Map<number,(answer:PartWorkAnswer)=>void>(),sentPictures=new Set<string>(),sentGuides=new Set<string>();
function partWorker():Worker|null{
  if(worker!==undefined)return worker;
  try{
    worker=typeof Worker==="undefined"||typeof OffscreenCanvas==="undefined"?null:new Worker(new URL("./part-work.worker.ts",import.meta.url),{type:"module"});
    worker?.addEventListener("message",(event:MessageEvent<PartWorkAnswer>)=>{waiting.get(event.data.id)?.(event.data);waiting.delete(event.data.id);});
    /* A worker that fails to load answers nothing: what waits is told, and later work runs on the page. */
    worker?.addEventListener("error",()=>{worker=null;sentPictures.clear();sentGuides.clear();for(const [id,done] of waiting){waiting.delete(id);done({id,error:UNANSWERED});}});
  }catch{worker=null;}
  return worker;
}
const plain=(map:PartMap):PartMap=>({size:map.size,bits:map.bits,count:map.count,areas:map.areas,guide:map.guide});
const plainNoGuide=(map:PartMap):PartMap=>({size:map.size,bits:map.bits,count:map.count,areas:map.areas});
/** Stall rule (CONVE-2997): an ask the worker has not answered in this long is done on the page instead. Sign of life:
 *  the answer itself; nothing is freed, the worker keeps the rest of its queue. */
export const PART_WORK_LIMIT_MS=5000;
const UNANSWERED="part worker failed";
function ask(run:Worker,message:PartWorkAsk&{id:number}):Promise<PartWorkAnswer>{
  return new Promise(resolve=>{
    const limit=setTimeout(()=>{if(waiting.delete(message.id)){console.warn(`[part-work] no answer in ${PART_WORK_LIMIT_MS} ms; done on the page`);resolve({id:message.id,error:UNANSWERED});}},PART_WORK_LIMIT_MS);
    waiting.set(message.id,answer=>{clearTimeout(limit);resolve(answer);});run.postMessage(message);
  });
}

/** The first real level of `list` (part-level.ts), its picture's edges and colours given under `key`. */
export async function workFirstLevel(key:string,map:PartMap,list:readonly number[],grid:number,edges:Float32Array,lab?:Float32Array):Promise<number>{
  const run=partWorker();
  if(run){
    if(!sentPictures.has(key)){
      sentPictures.add(key);while(sentPictures.size>24)sentPictures.delete(sentPictures.values().next().value!);
      run.postMessage({kind:"picture",key,edges,lab} satisfies PartWorkAsk);
    }
    const answer=await ask(run,{kind:"level",id:++asked,key,map:plainNoGuide(map),list:[...list],grid});
    if(answer.first!==undefined)return answer.first;
  }
  return firstRealLevel(map,list,edges,grid,lab);
}
/** A part map read from its packed PNG (part-map.ts mapFromBlob); fails as that does. */
export async function workMapFromBlob(blob:Blob):Promise<PartMap>{
  const run=partWorker();
  if(run){
    const answer=await ask(run,{kind:"decode",id:++asked,blob});
    if(answer.map)return answer.map;
    if(answer.error&&answer.error!==UNANSWERED)throw new Error(answer.error);
  }
  return mapFromBlob(blob);
}
/** A part's lit vector mask as an SVG blob (part-mask-draw.ts). Reuses worker-cached photo guides and part shapes. */
export async function workPartMask(map:PartMap,part:number,grow:number,mapKey?:string):Promise<Blob>{
  const run=partWorker();
  if(run){
    let sentKey:string|undefined;
    if(map.guide&&map.guideKey){
      sentKey=map.guideKey;
      if(!sentGuides.has(sentKey)){
        sentGuides.add(sentKey);while(sentGuides.size>16)sentGuides.delete(sentGuides.values().next().value!);
        run.postMessage({kind:"guide",key:sentKey,guide:map.guide} satisfies PartWorkAsk);
      }else{sentGuides.delete(sentKey);sentGuides.add(sentKey);}
    }
    const answer=await ask(run,{kind:"mask",id:++asked,mapKey,map:sentKey?plainNoGuide(map):plain(map),part,grow,guideKey:sentKey});
    if(answer.mask)return answer.mask;
  }
  return new Blob([partMaskSvg(map,part,grow)],{type:"image/svg+xml"});
}
let bakeQueue:Promise<unknown>=Promise.resolve();
/** Pre-bakes all unique bitmask words -> best part index off the main thread, serialized one map at a time so
 *  background prefetching never floods the worker queue ahead of interactive asks or falls back onto the UI thread. */
export function workBakeBestWords(
  mapKey:string,map:PartMap,picture?:{key:string;edges:Float32Array;lab?:Float32Array},
):Promise<Array<[number,number]>|undefined>{
  const run=partWorker();
  if(!run){
    if(typeof Worker==="undefined")return Promise.resolve(bakeBestWords(map,picture?.edges,picture?.lab));
    return Promise.resolve(undefined);
  }
  const queued=bakeQueue.then(async()=>{
    if(picture&&!sentPictures.has(picture.key)){
      sentPictures.add(picture.key);while(sentPictures.size>24)sentPictures.delete(sentPictures.values().next().value!);
      run.postMessage({kind:"picture",key:picture.key,edges:picture.edges,lab:picture.lab} satisfies PartWorkAsk);
    }
    let sentKey:string|undefined;
    if(map.guide&&map.guideKey){
      sentKey=map.guideKey;
      if(!sentGuides.has(sentKey)){
        sentGuides.add(sentKey);while(sentGuides.size>16)sentGuides.delete(sentGuides.values().next().value!);
        run.postMessage({kind:"guide",key:sentKey,guide:map.guide} satisfies PartWorkAsk);
      }else{sentGuides.delete(sentKey);sentGuides.add(sentKey);}
    }
    const answer=await ask(run,{kind:"bake",id:++asked,mapKey,map:sentKey?plainNoGuide(map):plain(map),grow:1,pictureKey:picture?.key,guideKey:sentKey,masks:false});
    return answer.bestEntries;
  }).catch(()=>undefined);
  bakeQueue=queued.then(()=>undefined,()=>undefined);
  return queued;
}
/** Pre-bakes all unique bitmask words -> best part index and every part -> vector SVG mask blob off the main thread.
 *  Never dumps a 24-part bake onto the UI thread on worker timeout. */
export async function workBakePartMap(
  mapKey:string,map:PartMap,grow:number,picture?:{key:string;edges:Float32Array;lab?:Float32Array},
):Promise<{bestEntries:Array<[number,number]>;masks:Blob[]}|undefined>{
  const run=partWorker();
  if(run){
    if(picture&&!sentPictures.has(picture.key)){
      sentPictures.add(picture.key);while(sentPictures.size>24)sentPictures.delete(sentPictures.values().next().value!);
      run.postMessage({kind:"picture",key:picture.key,edges:picture.edges,lab:picture.lab} satisfies PartWorkAsk);
    }
    let sentKey:string|undefined;
    if(map.guide&&map.guideKey){
      sentKey=map.guideKey;
      if(!sentGuides.has(sentKey)){
        sentGuides.add(sentKey);while(sentGuides.size>16)sentGuides.delete(sentGuides.values().next().value!);
        run.postMessage({kind:"guide",key:sentKey,guide:map.guide} satisfies PartWorkAsk);
      }else{sentGuides.delete(sentKey);sentGuides.add(sentKey);}
    }
    const answer=await ask(run,{kind:"bake",id:++asked,mapKey,map:sentKey?plainNoGuide(map):plain(map),grow,pictureKey:picture?.key,guideKey:sentKey,masks:true});
    if(answer.bestEntries&&answer.masks)return {bestEntries:answer.bestEntries,masks:answer.masks};
    return undefined;
  }
  const {bestEntries,svgs}=bakePartMap(map,grow,picture?.edges,picture?.lab);
  return {bestEntries,masks:svgs.map(svg=>new Blob([svg],{type:"image/svg+xml"}))};
}

/** Build the seamless edit allow-mask in the part worker with main-thread fallback. */
export async function workAllowMask(binary:Uint8Array,width:number,height:number,fullWidth:number,fullHeight:number):Promise<Uint8ClampedArray>{
  const run=partWorker();
  if(run){
    const answer=await ask(run,{kind:"allowMask",id:++asked,binary,width,height,fullWidth,fullHeight});
    if(answer.bytes)return answer.bytes;
  }
  const dist=edt2d(binary,width,height);
  const b=maskBounds(binary,width,height,1,0,0)??{x:0,y:0,w:width,h:height};
  const {coreGrow,feather,ringWidth}=seamlessEdgeParams(b,fullWidth,fullHeight);
  return buildAllowMask(dist,width,height,coreGrow+feather+ringWidth,8);
}

/** Quilt a material swatch into a seamless texture in the part worker with main-thread fallback. */
export async function workSeamlessTile(rgba:Uint8ClampedArray,width:number,height:number):Promise<Uint8ClampedArray>{
  const run=partWorker();
  if(run){
    const answer=await ask(run,{kind:"seamlessTile",id:++asked,rgba,width,height});
    if(answer.bytes)return answer.bytes;
  }
  return makeSeamlessTile(rgba,width,height);
}

/** Composite an edited patch back into its source off the main thread with main-thread fallback. */
export async function workSeamlessComposite(params:{
  generated:Uint8ClampedArray;original:Uint8ClampedArray;mask:Uint8Array;width:number;height:number;fullWidth:number;fullHeight:number;
  cropEdges?:CropEdges;mode?:"blend"|"layer";guide?:boolean;hardEdge?:boolean;
}):Promise<Uint8ClampedArray>{
  const run=partWorker();
  if(run){
    const answer=await ask(run,{kind:"seamlessComposite",id:++asked,...params});
    if(answer.bytes)return answer.bytes;
  }
  return seamlessCompositePixels({...params,mode:params.mode??"blend"}).rgba;
}

/** Apply OKLab chromatic recolouring off the main thread with main-thread fallback. */
export async function workRecolorPartOklab(rgba:Uint8ClampedArray,maskRgba:Uint8ClampedArray,width:number,height:number,colorHex:string):Promise<Uint8ClampedArray>{
  const run=partWorker();
  if(run){
    const answer=await ask(run,{kind:"oklabRecolor",id:++asked,rgba,maskRgba,width,height,colorHex});
    if(answer.bytes)return answer.bytes;
  }
  return recolorPartOklab(rgba,maskRgba,width,height,colorHex,{maskStride:4,maskOffset:3});
}
