/** Which of SAM's levels under a point is a real part (user 2026-12-02,: Apply on a plain lampshade put fur on
 *  a blob, the smallest level SAM offered there). A real part's outline follows an edge in the picture where it meets
 *  the larger level around it: a sleeve's seam, a handle's rim, a pocket's stitching. A blob cut out of a plain surface
 *  has no edge along its outline, so it is no part to offer first. The outline is measured only where it lies inside the
 *  larger level (where both share the object's own outline, it says nothing), against the texture of that larger level,
 *  so a patterned fabric does not count as edges everywhere. */
import {cleanMask} from "./part-clean";
import type {PartMap} from "./part-map";

/** Gradient strength of a luminance image (0..1, size x size: the level grid), then the strongest value within `reach` pixels:
 *  SAM's outline may sit a pixel or two off the edge it follows. */
export function edgeStrength(luma:ArrayLike<number>,size:number,reach=1):Float32Array{
  const g=new Float32Array(size*size);
  for(let y=1;y<size-1;y++)for(let x=1;x<size-1;x++){
    const i=y*size+x,gx=(luma[i+1]-luma[i-1])/2,gy=(luma[i+size]-luma[i-size])/2;
    g[i]=Math.sqrt(gx*gx+gy*gy);
  }
  const max=(source:Float32Array,stride:number,step:number)=>{
    const out=new Float32Array(size*size);
    for(let a=0;a<size;a++)for(let b=0;b<size;b++){
      let m=0;for(let k=-reach;k<=reach;k++){const c=b+k;if(c<0||c>=size)continue;const v=source[a*stride+c*step];if(v>m)m=v;}
      out[a*stride+b*step]=m;
    }
    return out;
  };
  return max(max(g,size,1),1,size);
}

export type LevelEdge={/** Pixels of the level on the grid. */pixels:number;/** Outline pixels inside the larger level. */outline:number;/** Share of them on a clear edge, 0..1. */onEdge:number};

/** The grid the levels are measured on: at most this many pixels a side (a 1024 map is read every other pixel). */
export const LEVEL_GRID=512;
export const levelGrid=(size:number)=>Math.min(size,LEVEL_GRID);
const measuredShapes=new WeakMap<PartMap,Map<string,Uint8Array>>();
/** One level as the judgement sees it: sampled on the level grid and cleaned there, without the photo guide (made once
 *  per level). The guided shape at the map's full size is for drawing the lit part only; cleaning every level that way
 *  before the first one could be chosen made a resting pointer wait about half a second (user 2026-12-03: "make it read
 *  faster as before"). The thresholds below were measured on shapes cleaned like this. */
export function levelShape(map:PartMap,part:number,grid=levelGrid(map.size)):Uint8Array{
  let parts=measuredShapes.get(map);if(!parts){parts=new Map();measuredShapes.set(map,parts);}
  const key=`${grid}|${part}`;let shape=parts.get(key);
  if(!shape){
    const step=map.size/grid,bit=1<<part,raw=new Uint8Array(grid*grid);
    for(let y=0;y<grid;y++)for(let x=0;x<grid;x++)raw[y*grid+x]=map.bits[Math.floor(y*step)*map.size+Math.floor(x*step)]&bit?1:0;
    shape=cleanMask(raw,grid,grid);parts.set(key,shape);
  }
  return shape;
}
/** Pixels (of the grid) kept clear of an outline when the texture is measured: an outline's own edge is no texture. */
const CLEAR=4;

/** How far (in grid pixels, up to CLEAR) each pixel of a shape is from the nearest pixel outside it. */
function inset(shape:Uint8Array,grid:number):Uint8Array{
  const d=new Uint8Array(grid*grid);
  for(let y=0;y<grid;y++)for(let x=0;x<grid;x++){const i=y*grid+x;d[i]=!shape[i]?0:x===0||y===0||x===grid-1||y===grid-1?1:CLEAR;}
  for(let pass=0;pass<CLEAR;pass++)for(let y=1;y<grid-1;y++)for(let x=1;x<grid-1;x++){
    const i=y*grid+x;if(!d[i])continue;
    const m=Math.min(d[i-1],d[i+1],d[i-grid],d[i+grid])+1;if(m<d[i])d[i]=m;
  }
  return d;
}

/** For each level but the largest: how much of its outline inside the next larger level follows an edge. `edges` is
 *  edgeStrength of the picture's luminance on the grid (`grid` pixels a side, levelGrid of the map). */
export function levelEdges(map:PartMap,list:readonly number[],edges:Float32Array,grid=levelGrid(map.size)):LevelEdge[]{
  const result:LevelEdge[]=[];
  for(let k=0;k+1<list.length;k++){
    const shape=levelShape(map,list[k],grid),parent=levelShape(map,list[k+1],grid);
    const inParent=inset(parent,grid),outShape=inset(Uint8Array.from(shape,v=>v?0:1),grid);
    /* The texture of the larger level, well inside it and away from this outline: what an edge has to stand out from. */
    let textureSum=0,textureCount=0,pixels=0;
    const outline:number[]=[];
    for(let y=1;y<grid-1;y++)for(let x=1;x<grid-1;x++){
      const i=y*grid+x;
      if(!parent[i])continue;
      if(shape[i]){
        pixels++;
        const l=shape[i-1],r=shape[i+1],t=shape[i-grid],b=shape[i+grid];
        /* Only outline well inside the larger level counts: a pixel or two inside the larger level's own outline, its
           silhouette is the edge there (user 2026-12-03: a blob along a lampshade's rim read 26 % on edge and was lit). */
        if((!l||!r||!t||!b)&&inParent[i]>=CLEAR)outline.push(i);
      }else if(inParent[i]>=CLEAR&&outShape[i]>=CLEAR){textureSum+=edges[i];textureCount++;}
    }
    const texture=textureCount?textureSum/textureCount:0,clear=Math.max(0.02,texture*2.5);
    let on=0;for(const i of outline)if(edges[i]>=clear)on++;
    result.push({pixels,outline:outline.length,onEdge:outline.length?on/outline.length:1});
  }
  return result;
}

/** Below this share of its outline on an edge, a level is a cut out of a plain surface, not a part. Measured on real
 *  pictures (2026-12-02): blobs on a lampshade, a backdrop, a cat's dark chest 0-11 %; a collar, a pocket, a sleeve, a
 *  jacket's front, a lampshade, a lamp's base, a mug's handle 22-99 %. */
export const PART_EDGE_SHARE=0.17;
/** A level smaller than this share of the picture is a speck to light first (a door handle seen from afar): it stays
 *  one step away (Shift+Tab, the wheel, Detail in the Apply bar). */
export const MIN_FIRST_AREA=0.002;
/** Levels whose inner outline is shorter than this (in pixels of the map) are the larger level itself, nearly. */
const SHORT_OUTLINE=8;

/** A picture's colours in CIELAB (L*, a*, b* per pixel) from RGBA bytes: what levelLooks compares. */
export function labOf(rgba:ArrayLike<number>,pixels:number):Float32Array{
  const lin=(v:number)=>{const c=v/255;return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;},f=(t:number)=>t>0.008856?Math.cbrt(t):7.787*t+16/116;
  const lab=new Float32Array(pixels*3);
  for(let i=0;i<pixels;i++){
    const r=lin(rgba[i*4]),g=lin(rgba[i*4+1]),b=lin(rgba[i*4+2]);
    const x=f((0.4124*r+0.3576*g+0.1805*b)/0.9505),y=f(0.2126*r+0.7152*g+0.0722*b),z=f((0.0193*r+0.1192*g+0.9505*b)/1.089);
    lab[i*3]=116*y-16;lab[i*3+1]=500*(x-y);lab[i*3+2]=200*(y-z);
  }
  return lab;
}
/** How different each level but the largest looks from the rest of the next larger level: the difference of their
 *  mean lightness (L*) and of their mean colour (a*, b*). `lab` is labOf the picture on the grid. */
export function levelLooks(map:PartMap,list:readonly number[],lab:Float32Array,grid=levelGrid(map.size)):{lightness:number;colour:number}[]{
  const result:{lightness:number;colour:number}[]=[];
  for(let k=0;k+1<list.length;k++){
    const own=levelShape(map,list[k],grid),parent=levelShape(map,list[k+1],grid),inside=[0,0,0],rest=[0,0,0];let n=0,m=0;
    for(let y=0;y<grid;y++)for(let x=0;x<grid;x++){
      const at=y*grid+x;if(!parent[at])continue;
      const i=(y*grid+x)*3,sum=own[at]?inside:rest;sum[0]+=lab[i];sum[1]+=lab[i+1];sum[2]+=lab[i+2];if(own[at])n++;else m++;
    }
    if(!n||!m){result.push({lightness:0,colour:0});continue;}
    result.push({lightness:Math.abs(inside[0]/n-rest[0]/m),colour:Math.hypot(inside[1]/n-rest[1]/m,inside[2]/n-rest[2]/m)});
  }
  return result;
}
/** A level that looks like more of the same surface as the rest of its larger level is no part to light first, even when
 *  its outline follows a change in the picture: SAM also cuts along light and shade (user 2026-12-03: Rorschach blobs on a
 *  plain lampshade, lit from one side, passed the edge test at 19-43 %). Measured on real pictures: blobs of light and
 *  shade on a lampshade differed by L* 1-11 and colour 1-11 (a warm light tints one side); a face from its sweater by
 *  L* 48 / colour 30, a sweater from the person 17 / 13, a shade from its lamp 66 / 10. */
export const PART_LOOK={lightness:15,colour:12};

/** A level with at least this share of its outline on the larger level's own outline sticks out of it: a leg, an arm,
 *  a handle. It is a part even in the same colour (user 2026-12-14, a one-colour green chair: "i couldn select the
 *  sections"). Measured on the chair: legs and the back shell 0.76-1.00; a highlight on the back 0.28; blobs of light on
 *  a plain lampshade lie inside it. */
export const LIMB_SHARE=0.7;
/** A level this much lighter (L*) than the rest of its larger level, paler (its chroma at most GLARE.pale of the rest's)
 *  and lying mostly inside it (silhouette share under GLARE.inside) is glare on a shiny surface, no part to light first:
 *  the highlight on the chair's back was lit as a white blob. */
export const GLARE={lighter:20,pale:0.8,inside:0.5};

/** For each level but the largest: the share of its outline that lies on the next larger level's outline (within 2 px). */
export function silhouetteShares(map:PartMap,list:readonly number[],grid=levelGrid(map.size)):number[]{
  const result:number[]=[];
  for(let k=0;k+1<list.length;k++){
    const own=levelShape(map,list[k],grid),parent=levelShape(map,list[k+1],grid);let outline=0,shared=0;
    for(let y=1;y<grid-1;y++)for(let x=1;x<grid-1;x++){
      const i=y*grid+x;if(!own[i]||(own[i-1]&&own[i+1]&&own[i-grid]&&own[i+grid]))continue;
      outline++;
      search:for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
        const nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=grid||ny>=grid||!parent[ny*grid+nx]){shared++;break search;}
      }
    }
    result.push(outline?shared/outline:0);
  }
  return result;
}
/** For each level but the largest: whether it is glare on the larger level (GLARE). `lab` is labOf the picture on the grid. */
export function levelGlare(map:PartMap,list:readonly number[],lab:Float32Array,shares:readonly number[],grid=levelGrid(map.size)):boolean[]{
  const result:boolean[]=[];
  for(let k=0;k+1<list.length;k++){
    if((shares[k]??1)>=GLARE.inside){result.push(false);continue;}
    const own=levelShape(map,list[k],grid),parent=levelShape(map,list[k+1],grid),inside=[0,0],rest=[0,0];let n=0,m=0;
    for(let i=0;i<grid*grid;i++){
      if(!parent[i])continue;
      const l=lab[i*3],c=Math.hypot(lab[i*3+1],lab[i*3+2]),sum=own[i]?inside:rest;sum[0]+=l;sum[1]+=c;if(own[i])n++;else m++;
    }
    result.push(!!n&&!!m&&inside[0]/n-rest[0]/m>=GLARE.lighter&&inside[1]/n<=GLARE.pale*rest[1]/m);
  }
  return result;
}

/** The level to light first under a point: the smallest one that is a real part (it sticks out of the larger level, or
 *  its outline follows the picture and, with the picture's colours, it looks different from the rest of the larger
 *  level; glare never), else the largest. Returns an index into `list` (smallest first). */
export function firstRealLevel(map:PartMap,list:readonly number[],edges:Float32Array,grid=levelGrid(map.size),lab?:Float32Array):number{
  if(list.length<2)return 0;
  const measured=levelEdges(map,list,edges,grid),looks=lab?levelLooks(map,list,lab,grid):undefined;
  const shares=silhouetteShares(map,list,grid),glare=lab?levelGlare(map,list,lab,shares,grid):undefined;
  for(let k=0;k<measured.length;k++){
    const m=measured[k];if(!m.pixels||(map.areas[list[k]]??1)<MIN_FIRST_AREA||glare?.[k])continue;
    if(m.outline<SHORT_OUTLINE||shares[k]>=LIMB_SHARE)return k;
    const look=looks?.[k];
    if(m.onEdge>=PART_EDGE_SHARE&&(!look||look.lightness>=PART_LOOK.lightness||look.colour>=PART_LOOK.colour))return k;
  }
  return list.length-1;
}
