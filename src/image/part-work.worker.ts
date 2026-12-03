/** The material drop's heavy part work, off the page's thread (user 2026-12-03: "material drop freezes and stalls when
 *  dragging"): which level to light first (part-level.ts firstRealLevel, 100-280 ms per new map on a 512 grid) and the
 *  lit part's mask (the part cleaned along the picture at the map's full size and drawn from its outline, about half a
 *  second per part at 1024), and reading the part maps SAM sends. These ran in the render while a material was carried, once per spot SAM answered. */
import {firstRealLevel} from "./part-level";
import {drawPartMask} from "./part-mask-draw";
import {mapFromBlob,type PartMap} from "./part-map";

export type PartWorkAsk=
  {kind:"picture";key:string;edges:Float32Array;lab?:Float32Array}
  |{kind:"level";id:number;key:string;map:PartMap;list:number[];grid:number}
  |{kind:"mask";id:number;map:PartMap;part:number;grow:number}
  |{kind:"decode";id:number;blob:Blob};
export type PartWorkAnswer={id:number;first?:number;mask?:Blob;map?:PartMap;error?:string};

const KEEP=24,pictures=new Map<string,{edges:Float32Array;lab?:Float32Array}>();
const scope=self as unknown as {onmessage:((event:MessageEvent<PartWorkAsk>)=>void)|null;postMessage:(message:PartWorkAnswer)=>void};
scope.onmessage=event=>{
  const ask=event.data;
  if(ask.kind==="picture"){
    pictures.delete(ask.key);pictures.set(ask.key,{edges:ask.edges,lab:ask.lab});
    while(pictures.size>KEEP)pictures.delete(pictures.keys().next().value!);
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
  void drawPartMask(ask.map,ask.part,ask.grow).convertToBlob({type:"image/png"})
    .then(mask=>scope.postMessage({id:ask.id,mask}),error=>scope.postMessage({id:ask.id,error:String(error)}));
};
