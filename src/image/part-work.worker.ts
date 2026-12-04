/** The material drop's heavy part work, off the page's thread (user 2026-12-03: "material drop freezes and stalls when
 *  dragging"): which level to light first (part-level.ts firstRealLevel, 100-280 ms per new map on a 512 grid) and the
 *  lit part's mask (the part cleaned along the picture at the map's full size and drawn from its outline, about half a
 *  second per part at 1024), and reading the part maps SAM sends. These ran in the render while a material was carried, once per spot SAM answered. */
import {bakeBestWords,bakePartMap} from "./part-bake";
import {firstRealLevel} from "./part-level";
import {partMaskSvg} from "./part-mask-draw";
import {mapFromBlob,type PartMap} from "./part-map";

export type PartWorkAsk=
  {kind:"picture";key:string;edges:Float32Array;lab?:Float32Array}
  |{kind:"guide";key:string;guide:Uint8ClampedArray}
  |{kind:"level";id:number;key:string;map:PartMap;list:number[];grid:number}
  |{kind:"mask";id:number;mapKey?:string;map:PartMap;part:number;grow:number;guideKey?:string}
  |{kind:"bake";id:number;mapKey:string;map:PartMap;grow:number;pictureKey?:string;guideKey?:string;masks?:boolean}
  |{kind:"decode";id:number;blob:Blob};
export type PartWorkAnswer={id:number;first?:number;mask?:Blob;bestEntries?:Array<[number,number]>;masks?:Blob[];map?:PartMap;error?:string};

const KEEP=24,KEEP_GUIDES=16,KEEP_MAPS=32;
const pictures=new Map<string,{edges:Float32Array;lab?:Float32Array}>();
const guides=new Map<string,Uint8ClampedArray>();
const maps=new Map<string,PartMap>();
const scope=self as unknown as {onmessage:((event:MessageEvent<PartWorkAsk>)=>void)|null;postMessage:(message:PartWorkAnswer)=>void};
scope.onmessage=event=>{
  const ask=event.data;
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
      const guide=ask.guideKey?guides.get(ask.guideKey):ask.map.guide;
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
  try{
    let target=ask.mapKey?maps.get(ask.mapKey):undefined;
    if(target){
      maps.delete(ask.mapKey!);maps.set(ask.mapKey!,target);
    }else{
      const guide=ask.guideKey?guides.get(ask.guideKey):ask.map.guide;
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
