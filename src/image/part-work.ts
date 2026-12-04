/** The page's side of the part worker (part-work.worker.ts): one worker for the material drop's level choice and lit
 *  masks, shared by the canvas and the Simple chat. Where no worker can start (tests, an old browser) the same work
 *  runs here. Maps go with each ask (a copy of a few MB, a few milliseconds), so the worker holds no state that can
 *  fall out of step with the page's. */
import {firstRealLevel} from "./part-level";
import {drawPartMask} from "./part-mask-draw";
import {mapFromBlob,type PartMap} from "./part-map";
import type {PartWorkAnswer,PartWorkAsk} from "./part-work.worker";

let worker:Worker|null|undefined,asked=0;
const waiting=new Map<number,(answer:PartWorkAnswer)=>void>(),sentPictures=new Set<string>();
function partWorker():Worker|null{
  if(worker!==undefined)return worker;
  try{
    worker=typeof Worker==="undefined"||typeof OffscreenCanvas==="undefined"?null:new Worker(new URL("./part-work.worker.ts",import.meta.url),{type:"module"});
    worker?.addEventListener("message",(event:MessageEvent<PartWorkAnswer>)=>{waiting.get(event.data.id)?.(event.data);waiting.delete(event.data.id);});
    /* A worker that fails to load answers nothing: what waits is told, and later work runs on the page. */
    worker?.addEventListener("error",()=>{worker=null;sentPictures.clear();for(const [id,done] of waiting){waiting.delete(id);done({id,error:UNANSWERED});}});
  }catch{worker=null;}
  return worker;
}
const plain=(map:PartMap):PartMap=>({size:map.size,bits:map.bits,count:map.count,areas:map.areas,guide:map.guide});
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
    const answer=await ask(run,{kind:"level",id:++asked,key,map:plain(map),list:[...list],grid});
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
/** A part's lit mask as a PNG (part-mask-draw.ts). */
export async function workPartMask(map:PartMap,part:number,grow:number):Promise<Blob>{
  const run=partWorker();
  if(run){const answer=await ask(run,{kind:"mask",id:++asked,map:plain(map),part,grow});if(answer.mask)return answer.mask;}
  return drawPartMask(map,part,grow).convertToBlob({type:"image/png"});
}
