import type {PartMap} from "../part-map";
import {nativePhotoMask} from "../part-photo-map";
import {conservingMasks} from "../part-memory";
import {mapIdentity,workExactMask,workSplitMap} from "../part-work";

// Each extra worker owns pixels, the packed map and scratch space. Avoid
// duplicating very large photos or measured label maps on small devices.
export function maskLanes(map:PartMap,width:number,height:number,cores:number){
  if(map.photo||map.size>512||cores<4)return 1;
  const bytes=width*height*12+map.size*map.size*112;
  const budget=cores>=12?256:112;
  return Math.max(1,Math.min(5,map.count,Math.floor(cores/2),Math.floor(budget*1024*1024/bytes)));
}

export type RefinedMask=Awaited<ReturnType<typeof workExactMask>>&{coverageAt?:(index:number)=>number};
type Answer={mask:RefinedMask}|{error:unknown};

// partMaskAt stores white RGB everywhere, including transparent pixels.
// On crowded images retain the full 8-bit edge coverage just once.
function storeMask(mask:RefinedMask,compact:boolean):Answer{
  if(!compact)return {mask};
  const alpha=new Uint8ClampedArray(mask.rgba.length/4);
  for(let i=0;i<alpha.length;i++)alpha[i]=mask.rgba[4*i+3];
  return {mask:fromCoverage(alpha,mask.area)};
}
function fromCoverage(alpha:Uint8ClampedArray,area:number):RefinedMask{
  // Hit testing only reads one byte per part. Expand once, on the first
  // draw or edit of this part, then release the compact representation.
  let rgba:Uint8ClampedArray|undefined;
  return {
    area,
    coverageAt:i=>rgba?rgba[4*i+3]:alpha[i],
    get rgba(){
      if(!rgba){
        rgba=new Uint8ClampedArray(alpha.length*4).fill(255);
        for(let i=0;i<alpha.length;i++)rgba[i*4+3]=alpha[i];
        alpha=new Uint8ClampedArray(0);
      }
      return rgba;
    },
  };
}

/** Splitting can reorder, add or drop parts. An equal area only narrows
 * the candidates. Every single pixel in that bit plane must also match. */
export function samePlane(a:PartMap,i:number,b:PartMap,j:number){
  if(a.size!==b.size||a.guide!==b.guide||a.photo||b.photo||
     a.areas[i]!==b.areas[j]||a.bits.length!==b.bits.length)return false;
  for(let k=0;k<a.bits.length;k++)if(((a.bits[k]>>>i)^(b.bits[k]>>>j))&1)return false;
  return true;
}

/** Compute independently, consume in nextRegion order. Completion order must
 * never determine which region a waiting click receives. */
export function refineParts(map:PartMap,width:number,height:number,pixels?:Uint8ClampedArray){
  const source=mapIdentity(map);
  const lanes=maskLanes(map,width,height,typeof Worker==="undefined"?1:globalThis.navigator?.hardwareConcurrency??1);
  let jobs=new Map<number,Promise<Answer>>();
  const pending=Array.from({length:map.count},(_,k)=>k);
  const free=Array.from({length:lanes},(_,k)=>k);
  const budget=(conservingMasks()?24:80)*1024*1024;
  let stopped=false,limit=lanes,compact=false;
  let next:number|undefined;
  let resume:(()=>void)|undefined;
  function launch(){
    while(!stopped&&free.length&&pending.length&&(jobs.size<limit||pending[0]===next)){
      const slot=free.shift()!;
      const part=pending.shift()!;
      const job=workExactMask(map,part,source,width,height,pixels,slot)
        .then(mask=>storeMask(mask,compact),error=>({error})).finally(()=>{
          free.push(slot);
          launch();
        });
      jobs.set(part,job);
      if(next===part)resume?.();
    }
  }
  function prepare(){
    if(map.photo?.native)return;
    // Only the single open image may keep a complete set. Larger images
    // use the normal bounded window when the user starts selecting.
    if(width*height*(map.count+4)>budget)return;
    compact=width*height*4*(map.count+1)>budget;
    limit=map.count;
    launch();
  }
  return {
    prepare,
    async split(detail:{rgba:Uint8ClampedArray;size:number}){
      const result=workSplitMap(map,detail);
      // The first worker is busy splitting. Let the others start the
      // most expensive originals now. Never expose an unverified part.
      if(lanes>1&&!map.photo&&width*height*(map.count+4)<=budget){
        compact=true;
        limit=lanes-1;
        const primary=free.shift()!;
        pending.sort((a,b)=>map.areas[b]-map.areas[a]);
        launch();
        free.push(primary);
      }
      const final=await result;
      const retained=new Map<number,Promise<Answer>>();
      pending.length=0;
      for(let j=0;j<final.count;j++){
        for(const [i,job] of jobs){
          if(!samePlane(map,i,final,j))continue;
          retained.set(j,job);
          jobs.delete(i);
          break;
        }
        if(!retained.has(j))pending.push(j);
      }
      jobs=retained;
      map=final;
      pending.sort((a,b)=>map.areas[b]-map.areas[a]);
      limit=lanes;
      return final;
    },
    async take(part:number){
      const native=nativePhotoMask(map,part,width,height);
      if(native)return native;
      const at=pending.indexOf(part);
      if(at>=0){
        pending.splice(at,1);
        pending.unshift(part);
        next=part;
        launch();
        if(!jobs.has(part))await new Promise<void>(resolve=>{resume=resolve;});
        next=undefined;
        resume=undefined;
      }
      const answer=await jobs.get(part)!;
      jobs.delete(part);
      if("error" in answer)throw answer.error;
      return answer.mask;
    },
    stop(){stopped=true;},
  };
}

export function samePixels(a:Uint8ClampedArray,b:Uint8ClampedArray){
  if(a.length!==b.length)return false;
  if(a===b)return true;
  if((a.byteOffset|b.byteOffset|a.length)&3)return a.every((v,i)=>v===b[i]);
  const left=new Uint32Array(a.buffer,a.byteOffset,a.length/4);
  const right=new Uint32Array(b.buffer,b.byteOffset,b.length/4);
  for(let i=0;i<left.length;i++)if(left[i]!==right[i])return false;
  return true;
}
