/** The picture copies (resources.ts smallCopy: WebP at 64-2560 px, the board's picture pyramid) are a cache, so they must
 *  not grow without end (user 2026-12-03: "clean up so users' storage is not overflowing"). The copies of all workspaces
 *  together stay under a cap (COMFYFIELD_THUMB_CACHE_GB, default 2 GB): when a sweep finds more, the least recently used
 *  go until 80 % of the cap is left. A copy counts as used when it is served (its time is moved at most once a day) and
 *  is made again on its next request, so evicting one costs a moment, never a picture. Half-written copies (`.part`)
 *  older than an hour are left-overs of a stopped server and go too. Sweeps run at start, every hour, and after a tenth
 *  of the cap has been written. */
import {readdir,stat,unlink,utimes} from "node:fs/promises";
import nodePath from "node:path";

export const thumbsRoot=()=>nodePath.resolve(process.env.COMFYFIELD_HOME?.trim()||".comfyfield","thumbs");
export function thumbCacheBytes(env:Record<string,string|undefined>=process.env){
  const gb=Number(env.COMFYFIELD_THUMB_CACHE_GB);
  return (Number.isFinite(gb)&&gb>=0.1?gb:2)*1024**3;
}
const KEEP_SHARE=0.8,PART_AGE_MS=3600_000,TOUCH_EVERY_MS=86_400_000;

export type CachedFile={path:string;bytes:number;used:number};
/** Which copies to delete (least recently used first) so that what is left is at most KEEP_SHARE of the cap; none while
 *  the cache is within its cap. Pure. */
export function evictionList(files:readonly CachedFile[],maxBytes:number):string[]{
  let total=files.reduce((sum,file)=>sum+file.bytes,0);
  if(total<=maxBytes)return [];
  const out:string[]=[];
  for(const file of [...files].sort((a,b)=>a.used-b.used)){if(total<=maxBytes*KEEP_SHARE)break;out.push(file.path);total-=file.bytes;}
  return out;
}

let sweeping:Promise<{removed:number;bytes:number}>|undefined;
/** One sweep of `root` (a folder per workspace). Returns how many files went and how many bytes stay. */
export function sweepThumbs(root=thumbsRoot(),maxBytes=thumbCacheBytes(),now=Date.now()):Promise<{removed:number;bytes:number}>{
  sweeping??=(async()=>{
    const files:CachedFile[]=[],gone:string[]=[];
    for(const dir of await readdir(root,{withFileTypes:true}).catch(()=>[])){
      if(!dir.isDirectory())continue;
      const folder=nodePath.join(root,dir.name);
      for(const name of await readdir(folder).catch(()=>[] as string[])){
        const path=nodePath.join(folder,name),info=await stat(path).catch(()=>null);if(!info?.isFile())continue;
        if(name.endsWith(".part")){if(now-info.mtimeMs>PART_AGE_MS)gone.push(path);continue;}
        if(name.endsWith(".webp")||name.endsWith(".png"))files.push({path,bytes:info.size,used:info.mtimeMs});
      }
    }
    const evict=evictionList(files,maxBytes),evicted=new Set(evict);
    let removed=0;for(const path of [...gone,...evict])if(await unlink(path).then(()=>true,()=>false))removed++;
    const bytes=files.filter(file=>!evicted.has(file.path)).reduce((sum,file)=>sum+file.bytes,0);
    if(evict.length)console.log(`[thumbs] picture copy cache over ${(maxBytes/1024**3).toFixed(1)} GB: removed ${evict.length} least recently used copies`);
    return {removed,bytes};
  })().finally(()=>{sweeping=undefined;});
  return sweeping;
}

const touched=new Map<string,number>();let written=0;
/** A copy was served: keep it from being evicted first (its time moves at most once a day). */
export function markUsed(path:string,now=Date.now()){
  if(now-(touched.get(path)??0)<TOUCH_EVERY_MS)return;
  touched.set(path,now);if(touched.size>20_000)touched.clear();
  const at=new Date(now);void utimes(path,at,at).catch(()=>{});
}
/** A copy was written: sweep once a tenth of the cap has been added since the last one. */
export function noteWritten(bytes:number,maxBytes=thumbCacheBytes()){
  written+=bytes;if(written<maxBytes/10)return;
  written=0;void sweepThumbs(thumbsRoot(),maxBytes).catch(()=>{});
}
let started=false;
/** Sweeps at start and every hour; the timer never keeps the process alive. */
export function startThumbSweeps(){
  if(started)return;started=true;
  void sweepThumbs().catch(()=>{});
  setInterval(()=>void sweepThumbs().catch(()=>{}),3600_000).unref();
}
