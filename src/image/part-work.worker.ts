/** The material drop's heavy part work, off the page's thread (user 2026-12-03: "material drop freezes and stalls when
 *  dragging"): which level to light first (part-level.ts firstRealLevel, 100-280 ms per new map on a 512 grid) and the
 *  lit part's mask (the part cleaned along the picture at the map's full size and drawn from its outline, about half a
 *  second per part at 1024), and reading the part maps SAM sends. These ran in the render while a material was carried, once per spot SAM answered. */
import {bakeBestWords,bakePartMap} from "./part-bake";
import {firstRealLevel} from "./part-level";
import {partMaskSvg} from "./part-mask-draw";
import {photoParts} from "./part-photo";
import {storedContour,storedExact} from "./part-photo-store";
import {photoMap} from "./part-photo-map";
import {prepareSplit,splitByValue} from "./part-split";
import {partMaskAt} from "./part-smooth";
import {setPartGuideSolver} from "./part-clean";
import {bloodKernels,type BorderRefiner} from "./border-blood/refine";
import {mapFromBlob,type PartMap} from "./part-map";
import {recolorPartOklab} from "./oklab";
import {buildAllowMask,edt2d,maskBounds,seamlessCompositePixels,seamlessEdgeParams,type CropEdges} from "./seamless-composite";
import {makeSeamlessTile} from "./seamless-tile";

export type PartWorkAsk=
  |{kind:"photo";id:number;image:ImageBitmap}
  |{kind:"picture";key:string;edges:Float32Array;lab?:Float32Array}
  |{kind:"guide";key:string;guide:Uint8ClampedArray}
  |{kind:"level";id:number;key:string;map:PartMap;list:number[];grid:number}
  |{kind:"mask";id:number;mapKey:string;map?:PartMap;part:number;grow:number}
  |{kind:"exact";id:number;mapKey:string;map?:PartMap;part:number;source:string;width:number;height:number;pixels?:Uint8ClampedArray;hasPicture:boolean;singleMap?:boolean}
  |{kind:"bake";id:number;mapKey:string;map:PartMap;grow:number;pictureKey?:string;guideKey?:string;masks?:boolean}
  |{kind:"prepareSplit";id:number;key:string;size:number;guide:Uint8ClampedArray;detail?:{rgba:Uint8ClampedArray;size:number}}
  |{kind:"split";id:number;key:string;map:PartMap;detail?:{rgba:Uint8ClampedArray;size:number}}
  |{kind:"decode";id:number;blob:Blob}
  |{kind:"allowMask";id:number;binary:Uint8Array;width:number;height:number;fullWidth:number;fullHeight:number}
  |{kind:"seamlessTile";id:number;rgba:Uint8ClampedArray;width:number;height:number}
  |{kind:"seamlessComposite";id:number;generated:Uint8ClampedArray;original:Uint8ClampedArray;mask:Uint8Array;width:number;height:number;fullWidth:number;fullHeight:number;cropEdges?:CropEdges;mode?:"blend"|"layer";guide?:boolean;hardEdge?:boolean;feather?:number;perStretch?:boolean}
  |{kind:"oklabRecolor";id:number;rgba:Uint8ClampedArray;maskRgba:Uint8ClampedArray;width:number;height:number;colorHex:string};
export type PartWorkAnswer={id:number;missing?:boolean;area?:number;first?:number;mask?:Blob;bestEntries?:Array<[number,number]>;masks?:Blob[];map?:PartMap;bytes?:Uint8ClampedArray;error?:string};

const KEEP=24,KEEP_GUIDES=16,KEEP_MAPS=32;
const pictures=new Map<string,{edges:Float32Array;lab?:Float32Array}>();
const guides=new Map<string,Uint8ClampedArray>();
const maps=new Map<string,PartMap>();
let source:{key:string;pixels:Uint8ClampedArray}|undefined;
// Compile during photo decode and inference. A delayed or unsupported
// module never stalls a mask. Each worker releases its arena on retirement.
let border:BorderRefiner|undefined;
async function prepareBorder(){
  try{
    const response=await fetch(new URL("./border-blood/border.wasm",import.meta.url),{signal:AbortSignal.timeout(5000)});
    if(!response.ok)return;
    const {instance}=await WebAssembly.instantiate(await response.arrayBuffer());
    const kernels=bloodKernels(instance);
    border=kernels.border;
    setPartGuideSolver(kernels.guide);
  }catch{/* Offline or blocked Wasm uses the same ordered TypeScript flood. */}
}
void prepareBorder();
// Keep one pair. Another image can evict it at any time.
let prepared:Extract<PartWorkAsk,{kind:"prepareSplit"}>|undefined;
let photoKey:string|undefined;
function remember(key:string,map:PartMap){
  if(map.photo){
    if(photoKey)maps.delete(photoKey);
    photoKey=key;
  }
  maps.delete(key);maps.set(key,map);
  while(maps.size>KEEP_MAPS)maps.delete(maps.keys().next().value!);
}
/** The page refreshes the guide's LRU position on every reference, including cached masks. */
function touchGuide(key:string|undefined){
  if(!key)return;
  const guide=guides.get(key);
  if(guide){guides.delete(key);guides.set(key,guide);}
  return guide;
}
const scope=self as unknown as {onmessage:((event:MessageEvent<PartWorkAsk>)=>void)|null;postMessage:(message:PartWorkAnswer)=>void};
scope.onmessage=async event=>{
  const ask=event.data;
  if(ask.kind==="photo"){
    const {image,id}=ask;
    try{
      const {width,height}=image;
      const ctx=new OffscreenCanvas(width,height).getContext("2d",{willReadFrequently:true})!;
      ctx.drawImage(image,0,0);
      const pixels=ctx.getImageData(0,0,width,height).data;
      const source=await storedContour(pixels,width,height,()=>photoParts(pixels,width,height));
      if(!source){scope.postMessage({id});return;}
      const map=photoMap(source);
      (scope.postMessage as (message:PartWorkAnswer,transfer:Transferable[])=>void)(
        {id,map},[map.bits.buffer,source.alpha.buffer,source.labels.buffer,...(source.openings?[source.openings.buffer]:[])]);
    }catch{scope.postMessage({id,error:"Could not read the photo contour."});}
    finally{image.close();}
    return;
  }
  if(ask.kind==="picture"){
    pictures.delete(ask.key);pictures.set(ask.key,{edges:ask.edges,lab:ask.lab});
    while(pictures.size>KEEP)pictures.delete(pictures.keys().next().value!);
    return;
  }
  if(ask.kind==="guide"){
    guides.delete(ask.key);guides.set(ask.key,ask.guide);
    while(guides.size>KEEP_GUIDES)guides.delete(guides.keys().next().value!);
    return;
  }
  if(ask.kind==="level"){
    const picture=pictures.get(ask.key);
    scope.postMessage({id:ask.id,first:picture?firstRealLevel(ask.map,ask.list,picture.edges,ask.grid,picture.lab):0});
    return;
  }
  if(ask.kind==="prepareSplit"){
    try{
      prepareSplit(ask.guide,ask.size,ask.detail);
      prepared=ask;
      scope.postMessage({id:ask.id});
    }catch{scope.postMessage({id:ask.id,error:"Could not prepare the guide."});}
    return;
  }
  if(ask.kind==="split"){
    try{
      const cached=prepared?.key===ask.key?prepared:undefined;
      if(!cached&&!ask.map.guide){scope.postMessage({id:ask.id,missing:true});return;}
      const map=cached?splitByValue({...ask.map,guide:cached.guide},cached.detail):splitByValue(ask.map,ask.detail);
      // The caller already owns the guide. Transfer just the resulting geometry.
      const {bits,areas,count,size}=map;
      (scope.postMessage as (message:PartWorkAnswer,transfer:Transferable[])=>void)(
        {id:ask.id,map:{bits,areas,count,size}},[bits.buffer]);
    }catch{scope.postMessage({id:ask.id,error:"Could not separate picture parts."});}
    return;
  }
  if(ask.kind==="decode"){
    /* A part map arrives as a packed PNG (about 80 ms to read at 1024 on the page, once per spot SAM answers). */
    void mapFromBlob(ask.blob).then(map=>(scope.postMessage as (message:PartWorkAnswer,transfer:Transferable[])=>void)({id:ask.id,map},[map.bits.buffer]),
      error=>scope.postMessage({id:ask.id,error:error instanceof Error?error.message:String(error)}));
    return;
  }
  if(ask.kind==="bake"){
    try{
      const guide=touchGuide(ask.guideKey)??ask.map.guide;
      const target=guide&&!ask.map.guide?{...ask.map,guide}:ask.map;
      remember(ask.mapKey,target);
      const picture=ask.pictureKey?pictures.get(ask.pictureKey):undefined;
      if(ask.masks===false){
        const bestEntries=bakeBestWords(target,picture?.edges,picture?.lab);
        scope.postMessage({id:ask.id,bestEntries});
        return;
      }
      const {bestEntries,svgs}=bakePartMap(target,ask.grow,picture?.edges,picture?.lab);
      const masks=svgs.map(svg=>new Blob([svg],{type:"image/svg+xml"}));
      scope.postMessage({id:ask.id,bestEntries,masks});
    }catch(error){
      scope.postMessage({id:ask.id,error:error instanceof Error?error.message:String(error)});
    }
    return;
  }
  if(ask.kind==="allowMask"){
    try{
      const dist=edt2d(ask.binary,ask.width,ask.height);
      const b=maskBounds(ask.binary,ask.width,ask.height,1,0,0)??{x:0,y:0,w:ask.width,h:ask.height};
      const {coreGrow,feather,ringWidth}=seamlessEdgeParams(b,ask.fullWidth,ask.fullHeight);
      const bytes=buildAllowMask(dist,ask.width,ask.height,coreGrow+feather+ringWidth,8);
      (scope.postMessage as (message:PartWorkAnswer,transfer:Transferable[])=>void)({id:ask.id,bytes},[bytes.buffer]);
    }catch(error){
      scope.postMessage({id:ask.id,error:error instanceof Error?error.message:String(error)});
    }
    return;
  }
  if(ask.kind==="seamlessTile"){
    try{
      const bytes=makeSeamlessTile(ask.rgba,ask.width,ask.height);
      (scope.postMessage as (message:PartWorkAnswer,transfer:Transferable[])=>void)({id:ask.id,bytes},[bytes.buffer]);
    }catch(error){
      scope.postMessage({id:ask.id,error:error instanceof Error?error.message:String(error)});
    }
    return;
  }
  if(ask.kind==="seamlessComposite"){
    try{
      const composited=seamlessCompositePixels({
        generated:ask.generated,original:ask.original,mask:ask.mask,width:ask.width,height:ask.height,
        fullWidth:ask.fullWidth,fullHeight:ask.fullHeight,cropEdges:ask.cropEdges,mode:ask.mode??"blend",guide:ask.guide,hardEdge:ask.hardEdge,feather:ask.feather,perStretch:ask.perStretch,
      });
      (scope.postMessage as (message:PartWorkAnswer,transfer:Transferable[])=>void)({id:ask.id,bytes:composited.rgba},[composited.rgba.buffer]);
    }catch(error){
      scope.postMessage({id:ask.id,error:error instanceof Error?error.message:String(error)});
    }
    return;
  }
  if(ask.kind==="oklabRecolor"){
    try{
      const bytes=recolorPartOklab(ask.rgba,ask.maskRgba,ask.width,ask.height,ask.colorHex,{maskStride:4,maskOffset:3});
      (scope.postMessage as (message:PartWorkAnswer,transfer:Transferable[])=>void)({id:ask.id,bytes},[bytes.buffer]);
    }catch(error){
      scope.postMessage({id:ask.id,error:error instanceof Error?error.message:String(error)});
    }
    return;
  }
  try{
    if(ask.kind==="exact"&&ask.singleMap&&ask.map)maps.clear();
    const target=ask.map??maps.get(ask.mapKey);
    if(!target){scope.postMessage({id:ask.id,missing:true});return;}
    remember(ask.mapKey,target);
    if(ask.kind==="exact"){
      const {id,width,height,part}=ask;
      if(ask.pixels)source={key:ask.source,pixels:ask.pixels};
      if(ask.hasPicture&&source?.key!==ask.source){scope.postMessage({id,missing:true});return;}
      // Another request may replace the worker's source during an IDB read.
      const pixels=ask.hasPicture?source?.pixels:undefined;
      const {rgba,area}=await storedExact(target,part,width,height,pixels,()=>partMaskAt(target,part,width,height,pixels,border));
      (scope.postMessage as (message:PartWorkAnswer,transfer:Transferable[])=>void)({id,bytes:rgba,area},[rgba.buffer]);
      return;
    }
    if(target.photo){
      // Canvas luminance mask from the same native alpha as Quick Select.
      const {width,height}=target.photo.source;
      const canvas=new OffscreenCanvas(width,height);
      const {rgba}=partMaskAt(target,ask.part,width,height);
      for(let i=0;i<rgba.length;i+=4){
        rgba[i]=rgba[i+1]=rgba[i+2]=rgba[i+3];rgba[i+3]=255;
      }
      canvas.getContext("2d")!.putImageData(new ImageData(rgba,width,height),0,0);
      void canvas.convertToBlob({type:"image/png"}).then(
        mask=>scope.postMessage({id:ask.id,mask}),
        ()=>scope.postMessage({id:ask.id,error:"Could not draw the photo contour."}));
      return;
    }
    const mask=new Blob([partMaskSvg(target,ask.part,ask.grow)],{type:"image/svg+xml"});
    scope.postMessage({id:ask.id,mask});
  }catch(error){
    scope.postMessage({id:ask.id,error:error instanceof Error?error.message:String(error)});
  }
};
