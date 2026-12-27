/** The material drop's heavy part work, off the page's thread (user 2026-12-03: "material drop freezes and stalls when
 *  dragging"): which level to light first (part-level.ts firstRealLevel, 100-280 ms per new map on a 512 grid) and the
 *  lit part's mask (the part cleaned along the picture at the map's full size and drawn from its outline, about half a
 *  second per part at 1024), and reading the part maps SAM sends. These ran in the render while a material was carried, once per spot SAM answered. */
import {bakeBestWords,bakePartMap} from "./part-bake";
import {firstRealLevel} from "./part-level";
import {partMaskSvg} from "./part-mask-draw";
import {photoParts} from "./part-photo";
import {photoMap} from "./part-photo-map";
import {partMaskAt} from "./part-smooth";
import {mapFromBlob,type PartMap} from "./part-map";
import {recolorPartOklab} from "./oklab";
import {buildAllowMask,edt2d,maskBounds,seamlessCompositePixels,seamlessEdgeParams,type CropEdges} from "./seamless-composite";
import {makeSeamlessTile} from "./seamless-tile";

export type PartWorkAsk=
  |{kind:"photo";id:number;image:ImageBitmap}
  |{kind:"picture";key:string;edges:Float32Array;lab?:Float32Array}
  |{kind:"guide";key:string;guide:Uint8ClampedArray}
  |{kind:"level";id:number;key:string;map:PartMap;list:number[];grid:number}
  |{kind:"mask";id:number;mapKey?:string;map:PartMap;part:number;grow:number;guideKey?:string}
  |{kind:"bake";id:number;mapKey:string;map:PartMap;grow:number;pictureKey?:string;guideKey?:string;masks?:boolean}
  |{kind:"decode";id:number;blob:Blob}
  |{kind:"allowMask";id:number;binary:Uint8Array;width:number;height:number;fullWidth:number;fullHeight:number}
  |{kind:"seamlessTile";id:number;rgba:Uint8ClampedArray;width:number;height:number}
  |{kind:"seamlessComposite";id:number;generated:Uint8ClampedArray;original:Uint8ClampedArray;mask:Uint8Array;width:number;height:number;fullWidth:number;fullHeight:number;cropEdges?:CropEdges;mode?:"blend"|"layer";guide?:boolean;hardEdge?:boolean;feather?:number;perStretch?:boolean}
  |{kind:"oklabRecolor";id:number;rgba:Uint8ClampedArray;maskRgba:Uint8ClampedArray;width:number;height:number;colorHex:string};
export type PartWorkAnswer={id:number;first?:number;mask?:Blob;bestEntries?:Array<[number,number]>;masks?:Blob[];map?:PartMap;bytes?:Uint8ClampedArray;error?:string};

const KEEP=24,KEEP_GUIDES=16,KEEP_MAPS=32;
const pictures=new Map<string,{edges:Float32Array;lab?:Float32Array}>();
const guides=new Map<string,Uint8ClampedArray>();
const maps=new Map<string,PartMap>();
/** The page refreshes the guide's LRU position on every reference, including cached masks. */
function touchGuide(key:string|undefined){
  if(!key)return;
  const guide=guides.get(key);
  if(guide){guides.delete(key);guides.set(key,guide);}
  return guide;
}
const scope=self as unknown as {onmessage:((event:MessageEvent<PartWorkAsk>)=>void)|null;postMessage:(message:PartWorkAnswer)=>void};
scope.onmessage=event=>{
  const ask=event.data;
  if(ask.kind==="photo"){
    const {image,id}=ask;
    try{
      const {width,height}=image;
      const ctx=new OffscreenCanvas(width,height).getContext("2d",{willReadFrequently:true})!;
      ctx.drawImage(image,0,0);
      const source=photoParts(ctx.getImageData(0,0,width,height).data,width,height);
      if(!source){scope.postMessage({id});return;}
      const map=photoMap(source);
      (scope.postMessage as (message:PartWorkAnswer,transfer:Transferable[])=>void)(
        {id,map},[map.bits.buffer,source.alpha.buffer,source.labels.buffer,...(source.openings?[source.openings.buffer]:[])]);
    }catch{scope.postMessage({id,error:"Could not read the photo contour."});}
    finally{image.close();}
    return;
  }
  if(ask.kind==="mask"&&ask.map.photo){
    // Canvas uses a luminance mask. Draw the same measured alpha as FotoField
    // instead of enlarging an outline traced from the square analysis grid.
    const {width,height}=ask.map.photo.source;
    const canvas=new OffscreenCanvas(width,height);
    const {rgba}=partMaskAt(ask.map,ask.part,width,height);
    for(let i=0;i<rgba.length;i+=4){
      rgba[i]=rgba[i+1]=rgba[i+2]=rgba[i+3];rgba[i+3]=255;
    }
    canvas.getContext("2d")!.putImageData(new ImageData(rgba,width,height),0,0);
    void canvas.convertToBlob({type:"image/png"}).then(
      mask=>scope.postMessage({id:ask.id,mask}),
      ()=>scope.postMessage({id:ask.id,error:"Could not draw the photo contour."}));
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
      maps.delete(ask.mapKey);maps.set(ask.mapKey,target);
      while(maps.size>KEEP_MAPS)maps.delete(maps.keys().next().value!);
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
    const guide=touchGuide(ask.guideKey)??ask.map.guide;
    let target=ask.mapKey?maps.get(ask.mapKey):undefined;
    if(target){
      maps.delete(ask.mapKey!);maps.set(ask.mapKey!,target);
    }else{
      target=guide&&!ask.map.guide?{...ask.map,guide}:ask.map;
      if(ask.mapKey){
        maps.set(ask.mapKey,target);
        while(maps.size>KEEP_MAPS)maps.delete(maps.keys().next().value!);
      }
    }
    const mask=new Blob([partMaskSvg(target,ask.part,ask.grow)],{type:"image/svg+xml"});
    scope.postMessage({id:ask.id,mask});
  }catch(error){
    scope.postMessage({id:ask.id,error:error instanceof Error?error.message:String(error)});
  }
};
