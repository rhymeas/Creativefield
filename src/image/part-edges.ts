/** The picture side of part-level.ts in the browser: a picture's edges are read once (its small copy, at the level
 *  grid) and kept, and each part map's first level is worked out once. Shared by the canvas material drop and the Simple
 *  chat's, so both light the same part first. */
import {edgeStrength,labOf,levelGrid} from "./part-level";
import type {PartMap} from "./part-map";
import {workFirstLevel} from "./part-work";

const KEEP=24;
const loading=new Map<string,Promise<Float32Array|undefined>>(),ready=new Map<string,Float32Array>();
/** The same pictures' colours (CIELAB on the same grid): a level that looks like the rest of its larger level is skipped. */
const colours=new Map<string,Float32Array>();

/** The edge strength of a picture (its URL; the small copy is enough) on a grid of `grid` pixels a side. */
export function pictureEdges(url:string,grid:number):Promise<Float32Array|undefined>{
  const key=`${grid}|${url}`;
  let made=loading.get(key);
  if(!made){
    made=(async()=>{
      const response=await fetch(url,{credentials:"same-origin"});
      if(!response.ok)return undefined;
      const bitmap=await createImageBitmap(await response.blob());
      const canvas=new OffscreenCanvas(grid,grid),c=canvas.getContext("2d",{willReadFrequently:true})!;
      c.drawImage(bitmap,0,0,grid,grid);bitmap.close();
      const rgba=c.getImageData(0,0,grid,grid).data,luma=new Float32Array(grid*grid);
      for(let i=0;i<luma.length;i++)luma[i]=(0.299*rgba[i*4]+0.587*rgba[i*4+1]+0.114*rgba[i*4+2])/255;
      const edges=edgeStrength(luma,grid);
      ready.set(key,edges);colours.set(key,labOf(rgba,grid*grid));
      while(ready.size>KEEP){const old=ready.keys().next().value!;ready.delete(old);colours.delete(old);loading.delete(old);}
      return edges;
    })().catch(()=>{loading.delete(key);return undefined;});
    loading.set(key,made);
  }
  return made;
}

/** Returns both edge strengths and CIELAB colours for a picture at `grid`, reusing the shared fetch cache. */
export async function pictureFeatures(url:string,grid:number):Promise<{edges:Float32Array;lab?:Float32Array}|undefined>{
  const edges=await pictureEdges(url,grid);
  return edges?{edges,lab:colours.get(`${grid}|${url}`)}:undefined;
}

const firsts=new WeakMap<PartMap,Map<string,number|Promise<number>>>();
/** The first level of `list` once its picture's edges are read: from the cache, else worked out (in the part worker). */
function workOut(url:string,map:PartMap,list:readonly number[],grid:number,edges:Float32Array):number|Promise<number>{
  let known=firsts.get(map);if(!known){known=new Map();firsts.set(map,known);}
  const key=list.join(","),had=known.get(key);if(had!==undefined)return had;
  /* Worked out in the part worker (part-work.ts): 100-280 ms per new map on the page's thread made a carried material stutter. */
  const picture=`${grid}|${url}`,pending=workFirstLevel(picture,map,list,grid,edges,colours.get(picture)).then(first=>{known!.set(key,first);return first;});
  known.set(key,pending);
  return pending;
}
/** The level to light first (an index into `list`) when it is known; otherwise undefined while the picture's edges are
 *  read or the level is worked out (`onReady` hears when). */
export function firstLevelNow(url:string,map:PartMap,list:readonly number[],onReady?:()=>void):number|undefined{
  if(list.length<2)return 0;
  const grid=levelGrid(map.size),edges=ready.get(`${grid}|${url}`);
  if(!edges){void pictureEdges(url,grid).then(made=>{if(made)onReady?.();});return undefined;}
  const first=workOut(url,map,list,grid,edges);
  if(typeof first==="number")return first;
  void first.then(()=>onReady?.());return undefined;
}
/** The same, waiting for the edges and the judgement: for a drop that is let go before they were ready. */
export async function firstLevel(url:string,map:PartMap,list:readonly number[]):Promise<number>{
  if(list.length<2)return 0;
  const grid=levelGrid(map.size),edges=await pictureEdges(url,grid);
  return edges?workOut(url,map,list,grid,edges):0;
}
