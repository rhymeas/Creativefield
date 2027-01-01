import type {PartMap} from "./part-map";

const MiB=1024*1024;
let conserveUntil=0;
export function conservingMasks(){
  const heap=(globalThis.performance as Performance&{memory?:{usedJSHeapSize:number;jsHeapSizeLimit:number}})?.memory;
  const ram=(globalThis.navigator as Navigator&{deviceMemory?:number})?.deviceMemory;
  return Date.now()<conserveUntil||!!(ram&&ram<=4)||!!(heap&&heap.usedJSHeapSize>heap.jsHeapSizeLimit*.8);
}

// The same buffers can belong to the original, Canvas and Chat. Count
// backing stores once, and evict only cache references, never active masks.
type Entry={buffers:ArrayBufferLike[];forget:()=>void};
export class PartMemory{
  private entries=new Map<object,Entry>();
  constructor(private limit=96*MiB){}
  forget(owner:object){this.entries.delete(owner);}
  touch(owner:object){
    const entry=this.entries.get(owner);
    if(entry){this.entries.delete(owner);this.entries.set(owner,entry);}
  }
  keep(owner:object,map:PartMap,forget:()=>void){
    const s=map.photo?.source;
    const buffers=[map.bits,map.guide,s?.labels,s?.alpha,s?.openings].flatMap(v=>v?[v.buffer]:[]);
    this.forget(owner);
    this.entries.set(owner,{buffers,forget});
    this.trim(conservingMasks()?Math.min(this.limit,24*MiB):this.limit);
  }
  trim(bytes:number){
    const seen=new Set<ArrayBufferLike>();
    for(const [owner,entry] of [...this.entries].reverse()){
      for(const b of entry.buffers)if(!seen.has(b)){seen.add(b);bytes-=b.byteLength;}
      if(bytes<0){this.forget(owner);entry.forget();}
    }
  }
}
export const partMemory=new PartMemory();
const disposable=new Set<()=>void>();
export function onMaskPressure(release:()=>void){disposable.add(release);}
export function releaseMaskMemory(){
  conserveUntil=Date.now()+30_000;
  partMemory.trim(0);
  for(const release of disposable)release();
}
if(typeof window!=="undefined"&&window.addEventListener){
  window.addEventListener("pagehide",releaseMaskMemory);
  window.addEventListener("memorypressure",releaseMaskMemory);
}
