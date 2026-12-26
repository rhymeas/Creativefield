import {cleanMask} from "./part-clean";
import {photoWord,type PhotoLayers} from "./part-photo-map";
/** A picture's parts as bits (the part grid sidecar and the part grid workflow, scripts/part-grid): read once, then a
 *  pointer's parts are one lookup. Shared by the canvas material drop and FotoField's quick select. */
/** Every part of a picture: bit k of `bits[y * size + x]` is set where part k covers that point; parts are sorted by
 *  area, smallest first, so the set bits of a point read from the smallest part to the largest. */
export type PartMap={size:number;bits:Uint32Array;count:number;areas:number[];guide?:Uint8ClampedArray;guideKey?:string;photo?:PhotoLayers};
/** The packed picture's bytes (RGBA, size x size) read into a part map: red holds parts 0-7, green 8-15, blue 16-23. */
export function partMapFromPixels(rgba:ArrayLike<number>,size:number):PartMap{
  const bits=new Uint32Array(size*size),counts=new Array<number>(24).fill(0);
  for(let i=0;i<size*size;i++){
    const value=(rgba[i*4]|(rgba[i*4+1]<<8)|(rgba[i*4+2]<<16))>>>0;bits[i]=value;
    for(let k=0,v=value;v;k++,v>>>=1)if(v&1)counts[k]++;
  }
  const count=counts.reduce((last,c,k)=>c>0?k+1:last,0);
  return {size,bits,count,areas:counts.slice(0,count).map(c=>c/(size*size))};
}
/** Packed parts come smallest first; a map whose areas rise out of order (beyond the packing's coarse view) was misread. */
export const partsInOrder=(map:PartMap)=>map.areas.every((area,k)=>k===0||area>=map.areas[k-1]*0.8-0.002);
export const bitsList=(value:number)=>{const list:number[]=[];for(let k=0,v=value;v;k++,v>>>=1)if(v&1)list.push(k);return list;};
/** The parts under a point (0..1 of the picture), smallest first; a point just off a part (within `reach`) takes the
 *  nearest part, so a thin leg is easy to hit. */
export function partsAt(map:PartMap,u:number,v:number,reach=0.015):number[]{
  if(u<0||u>=1||v<0||v>=1)return [];
  if(map.photo)return bitsList(photoWord(map,u,v));
  const x=Math.floor(u*map.size),y=Math.floor(v*map.size),here=map.bits[y*map.size+x];
  if(here)return bitsList(here);
  const r=Math.ceil(reach*map.size);let best=0,bestDistance=Infinity;
  for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){
    const nx=x+dx,ny=y+dy,d=dx*dx+dy*dy;
    if(nx<0||ny<0||nx>=map.size||ny>=map.size||d>r*r||d>=bestDistance)continue;
    const value=map.bits[ny*map.size+nx];if(value){best=value;bestDistance=d;}
  }
  return bitsList(best);
}
/** The map with only the parts `keep` (in that order, renumbered 0..n-1); the same map when all stay. The one place a
 *  map loses parts: torn levels (part-torn.ts), a point's pieces away from the pointer (part-read.ts). */
export function keepParts(map:PartMap,keep:readonly number[]):PartMap{
  if(keep.length===map.count&&keep.every((k,n)=>k===n))return map;
  const moved=new Int32Array(map.count).fill(-1);
  keep.forEach((k,n)=>{moved[k]=n;});
  const out=new Uint32Array(map.bits.length);
  for(let i=0;i<out.length;i++){let value=0;for(let v=map.bits[i],k=0;v;k++,v>>>=1)if(v&1&&moved[k]>=0)value|=1<<moved[k];out[i]=value>>>0;}
  const photo=map.photo;
  return {...map,bits:out,count:keep.length,areas:keep.map(k=>map.areas[k]),
    ...(photo?{photo:{...photo,channels:keep.map(k=>photo.channels[k])}}:{})};
}
/** One part as one clean shape (part-clean.ts), made once per part of a map: what every preview and mask draws. */
const cleaned=new WeakMap<PartMap,Map<number,Uint8Array>>();
export function partShape(map:PartMap,part:number):Uint8Array{
  let parts=cleaned.get(map);if(!parts){parts=new Map();cleaned.set(map,parts);}
  let shape=parts.get(part);
  if(!shape){
    const raw=new Uint8Array(map.size*map.size),bit=1<<part;
    for(let i=0;i<raw.length;i++)raw[i]=map.bits[i]&bit?1:0;
    // A measured photo silhouette already contains real openings. The usual
    // cleanup would close them again before the mask reaches the preview.
    shape=map.photo&&map.photo.channels[part]!==-1?raw:cleanMask(raw,map.size,map.size,map.guide);
    parts.set(part,shape);
  }
  return shape;
}
/** One part as bytes (RGBA, the map's size): white on black, or `tint` on transparent. */
export function partPixels(map:PartMap,part:number,tint?:[number,number,number,number]):Uint8ClampedArray{
  const out=new Uint8ClampedArray(map.size*map.size*4),shape=partShape(map,part);
  for(let i=0;i<shape.length;i++){
    const on=map.photo&&!map.photo.native
      ?!!(photoWord(map,(i%map.size+.5)/map.size,(Math.floor(i/map.size)+.5)/map.size)&(1<<part))
      :shape[i]===1;
    if(tint){if(on){out[i*4]=tint[0];out[i*4+1]=tint[1];out[i*4+2]=tint[2];out[i*4+3]=tint[3];}}
    else{const v=on?255:0;out[i*4]=out[i*4+1]=out[i*4+2]=v;out[i*4+3]=255;}
  }
  return out;
}
/** One part at another size (a picture's), as white RGBA whose alpha is the part: each pixel samples the map bilinearly
 *  and is on from half, the same edge a smoothed canvas upscale gives, but computed here, with no pixels read back from
 *  a canvas (three full-size readbacks per resting point made FotoField's pointer stall for up to a second). */
export function partAlpha(map:PartMap,part:number,width:number,height:number):{rgba:Uint8ClampedArray;area:number}{
  const {size}=map,shape=partShape(map,part),rgba=new Uint8ClampedArray(width*height*4);
  const axis=(n:number)=>{const lo=new Int32Array(n),hi=new Int32Array(n),f=new Float32Array(n);
    for(let i=0;i<n;i++){const s=Math.min(size-1,Math.max(0,(i+0.5)*size/n-0.5)),a=Math.floor(s);lo[i]=a;hi[i]=Math.min(size-1,a+1);f[i]=s-a;}return {lo,hi,f};};
  const xs=axis(width),ys=axis(height);let area=0;
  for(let y=0;y<height;y++){
    const r0=ys.lo[y]*size,r1=ys.hi[y]*size,fy=ys.f[y];
    for(let x=0;x<width;x++){
      const x0=xs.lo[x],x1=xs.hi[x],fx=xs.f[x];
      const top=(shape[r0+x0]?1-fx:0)+(shape[r0+x1]?fx:0),bottom=(shape[r1+x0]?1-fx:0)+(shape[r1+x1]?fx:0);
      const i=(y*width+x)*4;rgba[i]=rgba[i+1]=rgba[i+2]=255;
      if(top*(1-fy)+bottom*fy>=0.5){rgba[i+3]=255;area++;}
    }
  }
  return {rgba,area};
}
/** Packed parts (PNG) read into a part map. They are bits, not colours: no colour profile and no premultiplied alpha
 *  may touch a byte, and a map whose parts are not ordered by size (as packed) was misread and is refused. */
export async function mapFromBlob(blob:Blob):Promise<PartMap>{
  const bitmap=await createImageBitmap(blob,{colorSpaceConversion:"none",premultiplyAlpha:"none"});
  const canvas=new OffscreenCanvas(bitmap.width,bitmap.height),c=canvas.getContext("2d",{colorSpace:"srgb",willReadFrequently:true})!;/* read once, never drawn: a CPU canvas, no GPU readback */
  c.drawImage(bitmap,0,0);
  const map=partMapFromPixels(c.getImageData(0,0,bitmap.width,bitmap.height,{colorSpace:"srgb"}).data,bitmap.width);
  if(!partsInOrder(map))throw new Error("The parts of this picture could not be read. Try the drop again.");
  return map;
}
/** The box (0..1 of the picture) around a part with room around it: half its size on each side, at least a quarter of
 *  the picture, so the vision model sees what the part belongs to. */
export function partBox(map:PartMap,part:number){
  let x0=map.size,y0=map.size,x1=-1,y1=-1;const bit=1<<part;
  for(let y=0;y<map.size;y++)for(let x=0;x<map.size;x++)if(map.bits[y*map.size+x]&bit){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}
  if(x1<0)return {x:0,y:0,w:1,h:1};
  const side=(lo:number,hi:number)=>{const size=(hi-lo+1)/map.size,want=Math.min(1,Math.max(0.25,size*2)),mid=(lo+hi+1)/2/map.size,start=Math.min(1-want,Math.max(0,mid-want/2));return [start,want];};
  const [x,w]=side(x0,x1),[y,h]=side(y0,y1);return {x,y,w,h};
}
/** Whether a part is the surroundings rather than a thing: it runs along at least `share` of the picture's edge. A lit
 *  backdrop asked as "the whole object" was named "lounge chair", the edit gilded the chair, and the paste kept only the
 *  backdrop, so nothing showed (, 2026-12-11; this morning's backdrops covered all of the edge, parts none). */
export function isBackdropPart(map:PartMap,part:number,share=0.5):boolean{
  const {size,bits}=map,bit=1<<part,last=size-1;let on=0;
  for(let i=0;i<size;i++){
    if(bits[i]&bit)on++;if(bits[last*size+i]&bit)on++;
    if(bits[i*size]&bit)on++;if(bits[i*size+last]&bit)on++;
  }
  return on>=share*4*size;
}
/** Photo RGBA bytes at a part map's size, so cleanMask can snap SAM's outline to real contrast edges. */
export function guideFromSource(source:CanvasImageSource,size:number):Uint8ClampedArray{
  const canvas=new OffscreenCanvas(size,size),c=canvas.getContext("2d",{willReadFrequently:true})!;
  c.drawImage(source,0,0,size,size);
  return c.getImageData(0,0,size,size).data;
}
const GUIDE_CACHE=16,guides=new Map<string,Promise<Uint8ClampedArray|undefined>>();
export const guideKeyOf=(url:string,size:number)=>`${size}|${url}`;
/** Fetch and cache a picture's RGBA guide at `size` x `size` for part edge snapping. */
export function guideFromUrl(url:string,size:number):Promise<Uint8ClampedArray|undefined>{
  const key=guideKeyOf(url,size);
  let made=guides.get(key);
  if(made){guides.delete(key);guides.set(key,made);return made;}
  made=(async()=>{
    const response=await fetch(url,{credentials:"same-origin"});
    if(!response.ok){guides.delete(key);return undefined;}
    const bitmap=await createImageBitmap(await response.blob());
    try{return guideFromSource(bitmap,size);}finally{bitmap.close();}
  })().catch(()=>{guides.delete(key);return undefined;});
  guides.set(key,made);
  while(guides.size>GUIDE_CACHE)guides.delete(guides.keys().next().value!);
  return made;
}
