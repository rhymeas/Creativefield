/** The page's side of the part worker (part-work.worker.ts): one worker for the material drop's level choice and lit
 *  masks, shared by the canvas and the Simple chat. Where no worker can start (tests, an old browser) the same work
 *  runs here. The worker owns disposable copies of pictures, guides and masks. Its sent indexes retire with it. */
import {bakeBestWords,bakePartMap} from "./part-bake";
import {splitByValue} from "./part-split";
import {partMaskAt} from "./part-smooth";
import {firstRealLevel} from "./part-level";
import {partMaskSvg} from "./part-mask-draw";
import {mapFromBlob,type PartMap} from "./part-map";
import {recolorPartOklab} from "./oklab";
import {buildAllowMask,edt2d,maskBounds,seamlessCompositePixels,seamlessEdgeParams,type CropEdges} from "./seamless-composite";
import {makeSeamlessTile} from "./seamless-tile";
import type {PartWorkAnswer,PartWorkAsk} from "./part-work.worker";
import {onMaskPressure} from "./part-memory";

let worker:Worker|null|undefined,asked=0;
const sentPictures=new Set<string>(),sentGuides=new Set<string>();
// The primary worker also serves Canvas. Extra workers only see independent
// full-size masks and keep their own buffers, timeouts and eviction state.
const extras=new Map<number,Worker>();
const lanes=new WeakMap<Worker,{
  slot:number;waiting:Map<number,(answer:PartWorkAnswer)=>void>;
  idle?:ReturnType<typeof setTimeout>;source?:string;map?:string;
}>();
export const PART_WORK_IDLE_MS=60_000;
onMaskPressure(()=>{
  for(const run of [worker,...extras.values()]){
    if(run&&!lanes.get(run)?.waiting.size)retire(run,true);
  }
});
function retire(run:Worker,restartable:boolean){
  const lane=lanes.get(run);
  if(!lane)return;
  lanes.delete(run);
  clearTimeout(lane.idle);
  run.terminate();
  if(lane.slot)extras.delete(lane.slot);
  else{
    worker=restartable?undefined:null;
    sentPictures.clear();
    sentMaps.clear();preparedKey=undefined;
    sentGuides.clear();
  }
  for(const [id,done] of lane.waiting)done({id,error:UNANSWERED});
  lane.waiting.clear();
}

function partWorker(slot=0):Worker|null{
  if(!slot&&worker!==undefined)return worker;
  const existing=extras.get(slot);
  if(existing)return existing;
  if(typeof Worker==="undefined"||typeof OffscreenCanvas==="undefined")return null;
  try{
    const run=new Worker(new URL("./part-work.worker.ts",import.meta.url),{type:"module"});
    if(slot)extras.set(slot,run);else worker=run;
    lanes.set(run,{slot,waiting:new Map()});
    const lane=lanes.get(run)!;
    const rest=()=>setTimeout(()=>retire(run,true),slot?15000:PART_WORK_IDLE_MS);
    lane.idle=rest();
    run.addEventListener("message",(event:MessageEvent<PartWorkAnswer>)=>{
      const done=lane.waiting.get(event.data.id);
      if(!done)return;
      lane.waiting.delete(event.data.id);
      done(event.data);
      if(!lane.waiting.size)lane.idle=rest();
    });
    /* A worker that fails to load answers nothing: what waits is told, and later work runs on the page. */
    run.addEventListener("error",()=>retire(run,false));
    run.addEventListener("messageerror",()=>retire(run,true));
    return run;
  }catch{if(!slot)worker=null;return null;}
}
/** Load worker modules during the original read. No synthetic images,
 * polling or extra lifetime for an unused worker. */
export function startMaskWorkers(){
  const cores=globalThis.navigator?.hardwareConcurrency??1;
  if(cores<4||!partWorker())return;
  const extra=cores>=12?4:1;
  for(let slot=1;slot<=extra;slot++)partWorker(slot);
}
const plain=(map:PartMap):PartMap=>({size:map.size,bits:map.bits,count:map.count,areas:map.areas,guide:map.guide});
const plainNoGuide=(map:PartMap):PartMap=>({size:map.size,bits:map.bits,count:map.count,areas:map.areas});
/** Stall rule (CONVE-2997): an ask the worker has not answered in this long is done on the page instead. Sign of life:
 *  the answer itself. Retire the stalled worker and release every queued caller to its own fallback. */
export const PART_WORK_LIMIT_MS=5000;
const UNANSWERED="part worker failed";
type Picture={key:string;edges:Float32Array;lab?:Float32Array};
function sendPicture(run:Worker,picture?:Picture){
  if(!picture||sentPictures.has(picture.key))return;
  try{run.postMessage({kind:"picture",...picture} satisfies PartWorkAsk);}
  catch{retire(run,true);return;}
  sentPictures.add(picture.key);
  if(sentPictures.size>24)sentPictures.delete(sentPictures.values().next().value!);
}
function sendGuide(run:Worker,map:PartMap){
  const key=map.guideKey;
  if(worker!==run||!map.guide||!key)return;
  if(!sentGuides.has(key)){
    try{run.postMessage({kind:"guide",key,guide:map.guide} satisfies PartWorkAsk);}
    catch{retire(run,true);return;}
  }
  sentGuides.delete(key);
  sentGuides.add(key);
  if(sentGuides.size>16)sentGuides.delete(sentGuides.values().next().value!);
  return key;
}
function ask(run:Worker,message:PartWorkAsk&{id:number}):Promise<PartWorkAnswer>{
  const lane=lanes.get(run);
  if(!lane)return Promise.resolve({id:message.id,error:UNANSWERED});
  clearTimeout(lane.idle);
  return new Promise(resolve=>{
    const limit=setTimeout(()=>{
      console.warn(`[part-work] no answer in ${PART_WORK_LIMIT_MS} ms; restarting on next use`);
      retire(run,true);
    },PART_WORK_LIMIT_MS);
    lane.waiting.set(message.id,answer=>{clearTimeout(limit);resolve(answer);});
    try{run.postMessage(message,message.kind==="photo"?[message.image]:[]);}catch{retire(run,true);}
  });
}

/** Overlap the single photo lane's module load with image fetch/decode. */
export function preparePhotoWorker(){
  if(!extras.has(1))partWorker();
}

/** This optional analysis never falls back to scanning millions of pixels on
 * the UI thread. On worker failure the existing SAM path remains available. */
export async function workPhotoMap(image:ImageBitmap):Promise<PartMap|undefined>{
  // On explicit open, keep the primary lane free for guide preparation.
  const run=extras.get(1)??partWorker();
  if(!run)return undefined;
  const answer=await ask(run,{kind:"photo",id:++asked,image});
  return answer.map;
}

/** The first real level of `list` (part-level.ts), its picture's edges and colours given under `key`. */
export async function workFirstLevel(key:string,map:PartMap,list:readonly number[],grid:number,edges:Float32Array,lab?:Float32Array):Promise<number>{
  const run=partWorker();
  if(run){
    sendPicture(run,{key,edges,lab});
    const answer=await ask(run,{kind:"level",id:++asked,key,map:plainNoGuide(map),list:[...list],grid});
    if(answer.first!==undefined)return answer.first;
  }
  return firstRealLevel(map,list,edges,grid,lab);
}
type Detail={rgba:Uint8ClampedArray;size:number};
const guideIds=new WeakMap<Uint8ClampedArray,number>();
function guideId(guide:Uint8ClampedArray){
  if(!guideIds.has(guide))guideIds.set(guide,++asked);
  return guideIds.get(guide);
}
let preparedKey:string|undefined;
const splitKey=(guide:Uint8ClampedArray,size:number,detail?:Detail)=>
  [size,guideId(guide),detail?.size,detail&&guideId(detail.rgba)].join("/");
export function preloadSplit(guide:Uint8ClampedArray|undefined,size:number,detail?:Detail){
  if(!guide)return;
  const run=partWorker(),key=splitKey(guide,size,detail);
  if(!run||preparedKey===key)return;
  preparedKey=key;
  void ask(run,{kind:"prepareSplit",id:++asked,key,size,guide,detail});
}

/** Colour and seam detection can take hundreds of milliseconds on a new
 * picture. Keep input and drawing responsive while the worker separates it. */
export async function workSplitMap(map:PartMap,detail?:{rgba:Uint8ClampedArray;size:number}):Promise<PartMap>{
  const run=partWorker();
  if(run&&map.guide&&map.count){
    const key=splitKey(map.guide,map.size,detail);
    const submit=()=>ask(run,{kind:"split",id:++asked,key,map,detail});
    let answer=key===preparedKey?await ask(run,{kind:"split",id:++asked,key,map:plainNoGuide(map)}):await submit();
    if(answer.missing)answer=await submit();
    if(answer.map)return {...map,...answer.map};
  }
  return splitByValue(map,detail);
}

/** A part map read from its packed PNG (part-map.ts mapFromBlob); fails as that does. */
export async function workMapFromBlob(blob:Blob):Promise<PartMap>{
  const run=extras.get(2)??partWorker();
  if(run){
    const answer=await ask(run,{kind:"decode",id:++asked,blob});
    if(answer.map)return answer.map;
    if(answer.error&&answer.error!==UNANSWERED)throw new Error(answer.error);
  }
  return mapFromBlob(blob);
}
// Asset ids alone are insufficient: successive point reads can reuse part numbers.
const identities=new WeakMap<PartMap,number>();
const sentMaps=new Set<string>();
export function mapIdentity(map:PartMap){
  if(!identities.has(map))identities.set(map,++asked);
  return "part:"+identities.get(map);
}
type MaskJob={kind:"mask";grow:number}|{kind:"exact";source:string;width:number;height:number;pixels?:Uint8ClampedArray};
async function askMask(run:Worker,map:PartMap,part:number,job:MaskJob){
  const mapKey=mapIdentity(map);
  const lane=lanes.get(run)!;
  const submit=(retry:boolean)=>{
    const resident=lane.slot?lane.map===mapKey:sentMaps.has(mapKey);
    const payload=retry||!resident?{...plain(map),photo:map.photo}:undefined;
    if(lane.slot)lane.map=mapKey;
    else if(payload){
      sentMaps.add(mapKey);
      if(sentMaps.size>32)sentMaps.delete(sentMaps.values().next().value!);
    }
    const id=++asked;
    if(job.kind==="mask")return ask(run,{...job,id,mapKey,map:payload,part});
    const pixels=retry||lane.source!==job.source?job.pixels:undefined;
    lane.source=job.pixels?job.source:undefined;
    return ask(run,{...job,id,mapKey,map:payload,part,pixels,hasPicture:!!job.pixels,singleMap:!!lane.slot});
  };
  const answer=await submit(false);
  return answer.missing?submit(true):answer;
}

/** Source is an immutable asset revision, or an identity for one editor snapshot. */
export async function workExactMask(map:PartMap,part:number,source:string,width:number,height:number,pixels?:Uint8ClampedArray,slot=0):Promise<ReturnType<typeof partMaskAt>>{
  const run=partWorker(slot);
  if(run){
    const answer=await askMask(run,map,part,{kind:"exact",source,width,height,pixels});
    if(answer.bytes&&answer.area!==undefined)return {rgba:answer.bytes,area:answer.area};
  }
  if(slot)return workExactMask(map,part,source,width,height,pixels,0);
  return partMaskAt(map,part,width,height,pixels);
}

/** A part's lit vector mask as an SVG blob (part-mask-draw.ts). Reuses worker-cached photo guides and part shapes. */
export async function workPartMask(map:PartMap,part:number,grow:number,_mapKey?:string):Promise<Blob>{
  const run=partWorker();
  if(run){
    const answer=await askMask(run,map,part,{kind:"mask",grow});
    if(answer.mask)return answer.mask;
  }
  return new Blob([partMaskSvg(map,part,grow)],{type:"image/svg+xml"});
}
let bakeQueue:Promise<unknown>=Promise.resolve();
/** Pre-bakes all unique bitmask words -> best part index off the main thread, serialized one map at a time so
 *  background prefetching never floods the worker queue ahead of interactive asks or falls back onto the UI thread. */
export function workBakeBestWords(
  _mapKey:string,map:PartMap,picture?:{key:string;edges:Float32Array;lab?:Float32Array},
):Promise<Array<[number,number]>|undefined>{
  const run=partWorker();
  if(!run){
    if(typeof Worker==="undefined")return Promise.resolve(bakeBestWords(map,picture?.edges,picture?.lab));
    return Promise.resolve(undefined);
  }
  const queued=bakeQueue.then(async()=>{
    if(worker!==run)return undefined;
    sendPicture(run,picture);
    const sentKey=sendGuide(run,map);
    const answer=await ask(run,{kind:"bake",id:++asked,mapKey:mapIdentity(map),map:map.photo?map:sentKey?plainNoGuide(map):plain(map),grow:1,pictureKey:picture?.key,guideKey:sentKey,masks:false});
    if(answer.bestEntries&&worker===run){
      sentMaps.add(mapIdentity(map));
      if(sentMaps.size>32)sentMaps.delete(sentMaps.values().next().value!);
    }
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
    sendPicture(run,picture);
    const sentKey=sendGuide(run,map);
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
  cropEdges?:CropEdges;mode?:"blend"|"layer";guide?:boolean;hardEdge?:boolean;feather?:number;perStretch?:boolean;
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
