/** Pre-baked precision lookup table for instant (< 1 ms) material-drop hover without losing edge snapping or
 *  corner preservation. Runs once per picture in the part worker: evaluates `firstRealLevel` (parts-only, excluding
 *  the top Whole level) with pair-level memoization for every unique 24-bit mask word present in `map.bits`. Hovering
 *  during drag-and-drop then becomes a pure memory lookup, and each hovered part's SVG vector mask is generated lazily
 *  on first hover and cached. */
import {firstRealLevel,levelGrid} from "./part-level";
import {bitsList,type PartMap} from "./part-map";
import {partMaskSvg} from "./part-mask-draw";
import {hasMeasuredPart,photoWord} from "./part-photo-map";

export type BakedPartMap={bestByWord:Map<number,number>;masks:Array<string|undefined>};
export type BakedPartData={bestEntries:Array<[number,number]>;svgs:string[]};

/** Bakes every unique bitmask word -> chosen part index (parts-only) with pair-level memoization, without generating
 *  eager SVG masks for unhovered parts. */
export function bakeBestWords(map:PartMap,edges?:Float32Array,lab?:Float32Array):Array<[number,number]>{
  const words=new Set<number>(),bits=map.bits;
  for(let i=0;i<bits.length;i++){const w=bits[i];if(w)words.add(w);}
  const grid=levelGrid(map.size),bestEntries:Array<[number,number]>=[];
  const pairCache=new Map<number,boolean>();
  const isRealPair=(child:number,parent:number)=>{
    const cacheKey=(child<<5)|parent;
    const cached=pairCache.get(cacheKey);
    if(cached!==undefined)return cached;
    const pass=firstRealLevel(map,[child,parent],edges!,grid,lab)===0;
    pairCache.set(cacheKey,pass);
    return pass;
  };
  for(const word of words){
    const list=bitsList(word);
    if(!list.length)continue;
    const dragList=list.length>1?list.slice(0,-1):list;
    let picked=dragList[dragList.length-1];
    if(dragList.length===1||!edges){
      picked=dragList[0];
    }else{
      for(let k=0;k+1<dragList.length;k++){
        if(isRealPair(dragList[k],dragList[k+1])){picked=dragList[k];break;}
      }
    }
    bestEntries.push([word,picked]);
  }
  return bestEntries;
}

/** Bakes every unique bitmask word -> chosen part index (parts-only) and every part -> vector SVG string. */
export function bakePartMap(map:PartMap,grow:number,edges?:Float32Array,lab?:Float32Array):BakedPartData{
  const bestEntries=bakeBestWords(map,edges,lab);
  const svgs:string[]=new Array(map.count);
  for(let part=0;part<map.count;part++)svgs[part]=partMaskSvg(map,part,grow);
  return {bestEntries,svgs};
}

/** Reads the raw 24-bit part word at `(u, v)` (`0..1`), falling back within `reach` for thin parts. */
export function wordAt(map:PartMap,u:number,v:number,reach=0.015):number{
  if(u<0||u>=1||v<0||v>=1)return 0;
  if(map.photo)return photoWord(map,u,v);
  const x=Math.floor(u*map.size),y=Math.floor(v*map.size),here=map.bits[y*map.size+x];
  if(here)return here;
  const r=Math.ceil(reach*map.size);let best=0,bestDistance=Infinity;
  for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){
    const nx=x+dx,ny=y+dy,d=dx*dx+dy*dy;
    if(nx<0||ny<0||nx>=map.size||ny>=map.size||d>r*r||d>=bestDistance)continue;
    const value=map.bits[ny*map.size+nx];if(value){best=value;bestDistance=d;}
  }
  return best;
}

/** Whether the grid map already has nested parts under `(u, v)` (a part inside a larger one), rather than empty space or
 *  one lone part that needs `/part-grid/point` for SAM's finer levels there. A lone part of any size asks: the fast
 *  part finder reads about 24 points a picture, so a whole green chair (12 % of the picture) came back as one part, and
 *  its back, seat and legs could not be picked (user 2026-12-14: "i couldn select the sections"). */
export function hasSubPartAt(map:PartMap,u:number,v:number,reach=0.015):boolean{
  const word=wordAt(map,u,v,reach);
  if(!word)return false;
  return bitsList(word).length>=2;
}

/** A single measured backdrop is already final, unlike a lone coarse SAM hit. */
export function resolvedAt(map:PartMap,u:number,v:number){
  return map.photo?.native&&u>=0&&u<1&&v>=0&&v<1
    ?hasMeasuredPart(map.photo.source,u,v):hasSubPartAt(map,u,v);
}

/** Instant O(1) memory lookup for the pre-baked best part index at `(u, v)`. */
export function bakedPartIndexAt(map:PartMap,baked:{bestByWord:Map<number,number>},u:number,v:number,reach=0.015):number|undefined{
  const word=wordAt(map,u,v,reach);
  if(!word)return undefined;
  return baked.bestByWord.get(word)??bitsList(word)[0];
}

/** Instant O(1) memory lookup for the pre-baked best part and its SVG mask URL at `(u, v)`. */
export function bakedPartAt(map:PartMap,baked:BakedPartMap,u:number,v:number,reach=0.015):{part:number;mask:string}|undefined{
  const part=bakedPartIndexAt(map,baked,u,v,reach);
  if(part===undefined)return undefined;
  const mask=baked.masks[part];
  return mask?{part,mask}:undefined;
}
