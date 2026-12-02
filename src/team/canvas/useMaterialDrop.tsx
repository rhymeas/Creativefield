/** The material drop gesture on the board (material-drop.ts does the work):
 *  - carrying a picture (or a file from the desktop) over another picture lights the part under the pointer from that
 *    picture's part map: one array lookup per move, no model call. The wheel or Tab widens it (part → the parts around
 *    it → the whole object), Shift+Tab narrows it; a pointer just off a thin part takes the nearest one;
 *  - letting go names the part and the material (vision model, once) and sends the drop; drops on one picture queue and
 *    build on each other (each uses the last result), and every waiting part pulses until its picture is made;
 *  - a drop's result can be sent again finer or larger (Texture scale).
 *  A picture's part map is made before anyone waits on it: a picture that lands on the board is read shortly after, and
 *  every picture in view as soon as a picture or a file is carried (nearest first, one after another). A drop's result
 *  keeps the part map of the picture it was made from (same shapes).
 *  States of a picture: unread → reading → ready (a failed read is ready with no parts). */
import {useEffect,useMemo,useRef,useState,type ReactNode} from "react";
import {WorkbenchMaskOverlay} from "../../ds";
import type {CapabilityManifestV2} from "../../capabilities/types";
import type {Call,Worker} from "../api";
import {isMedia,itemById,placeResults,updateItem,type Board,type DropRecord,type MediaItem} from "./board";
import {uploadAsset} from "./boards-api";
import {dropRoute,partMaskUrl,partsAt,prepareDrop,readParts,readPoint,restingAt,sendDrop,stitchDrop,warmParts,type DropContext,type PartMap,type PointerSpot,type PreparedDrop} from "./material-drop";
import {waitForRun} from "./subject";

type Read={state:"reading"|"ready";map?:PartMap};
type Hover={target:string;u:number;v:number;level:number};

type Pending={id:string;target:string;mask?:string};
/** SAM's levels at the point the pointer rested on (precise, 1024 px), for one picture. */
type Point={target:string;u:number;v:number;map:PartMap};
const title=(text:string)=>text.charAt(0).toUpperCase()+text.slice(1);

export function useMaterialDrop({board,change,ready,workers,call,workspaceId,projectId,boardId,onError}:{
  board:Board|undefined;change:(update:(board:Board)=>Board,record?:boolean)=>void;ready:readonly CapabilityManifestV2[];workers:Worker[];
  call:Call;workspaceId:string;projectId:string;boardId:string;onError:(message:string)=>void;
}){
  const context:DropContext=useMemo(()=>({call,workspaceId,projectId,threadId:boardId,ready,workers}),[call,workspaceId,projectId,boardId,ready,workers]);
  /** Rule 26: offered only where this computer can both find a picture's parts and change one. */
  const can=!!dropRoute("parts",ready,workers)&&!!dropRoute("edit",ready,workers);
  const [reads,setReads]=useState<Record<string,Read>>({}),[hover,setHover]=useState<Hover|null>(null),[pending,setPending]=useState<Pending[]>([]);
  const reading=useRef(new Map<string,Promise<PartMap|undefined>>()),chains=useRef(new Map<string,Promise<string>>());
  const [point,setPoint]=useState<Point|null>(null),pointTimer=useRef<ReturnType<typeof setTimeout>>(),pointAsk=useRef(0),asked=useRef<PointerSpot|null>(null);
  const line=useRef<Promise<unknown>>(Promise.resolve()),lined=useRef(new Set<string>()),seen=useRef<Set<string>|null>(null);

  function read(assetId:string){
    let made=reading.current.get(assetId);
    if(!made){
      setReads(r=>({...r,[assetId]:{state:"reading"}}));
      made=readParts(context,assetId).catch(e=>{onError((e as Error).message);return undefined;});
      void made.then(map=>setReads(r=>({...r,[assetId]:{state:"ready",map}})));
      reading.current.set(assetId,made);
    }
    return made;
  }
  /** Read these pictures in the background, one after another (the GPU is one lane). */
  function prefetch(items:readonly MediaItem[]){
    if(!can)return;
    /* The model moves onto the GPU while the pictures queue up (a carry has started). */
    warmParts(context);
    for(const item of items){
      if(item.kind!=="image"||reading.current.has(item.assetId)||lined.current.has(item.assetId))continue;
      lined.current.add(item.assetId);line.current=line.current.then(()=>read(item.assetId)).catch(()=>undefined);
    }
  }
  /** A drop's result has the shapes of the picture it changed: it keeps that picture's part map. */
  function inherit(result:string,from:string){
    const map=reading.current.get(from);if(!map||reading.current.has(result))return;
    reading.current.set(result,map);void map.then(found=>setReads(r=>({...r,[result]:{state:"ready",map:found}})));
  }
  /* A picture that lands on the board (uploaded, dropped in, made) is read shortly after; the board as it opened is read
     when a carry starts. */
  useEffect(()=>{
    if(!board)return;
    const images=board.items.filter((item):item is MediaItem=>isMedia(item)&&item.kind==="image");
    if(!seen.current){seen.current=new Set(images.map(item=>item.id));return;}
    const fresh=images.filter(item=>!seen.current!.has(item.id));if(!fresh.length)return;
    fresh.forEach(item=>seen.current!.add(item.id));
    const timer=setTimeout(()=>prefetch(fresh),1500);return()=>clearTimeout(timer);
  },[board]); // eslint-disable-line react-hooks/exhaustive-deps

  const targetOf=(id:string|undefined)=>{const item=id&&board?itemById(board,id):undefined;return isMedia(item)&&item.kind==="image"?item:undefined;};
  /** The parts to offer under the pointer: SAM's precise levels while the pointer stays inside the smallest of them,
   *  otherwise the part map's (they light at once while the precise ones are asked for). */
  const active=(h:Hover|null):{map:PartMap;list:number[];key:string}|undefined=>{
    const target=targetOf(h?.target);if(!h||!target)return undefined;
    if(point&&point.target===h.target&&partsAt(point.map,h.u,h.v,0).includes(0))
      return {map:point.map,list:Array.from({length:point.map.count},(_,k)=>k),key:`${target.assetId}@${point.u.toFixed(4)},${point.v.toFixed(4)}`};
    const map=reads[target.assetId]?.map;return map?{map,list:partsAt(map,h.u,h.v),key:target.assetId}:undefined;
  };
  const choices=(h:Hover|null)=>active(h)?.list??[];

  /** The pointer (world) is over `target` while a material is carried; undefined when it is over no picture. */
  function over(target:MediaItem|undefined,world:{x:number;y:number}){
    if(!can||!target||target.kind!=="image"){setHover(null);return;}
    void read(target.assetId);
    const u=(world.x-target.x)/target.w,v=(world.y-target.y)/target.h;
    setHover(h=>({target:target.id,u,v,level:h?.target===target.id?h.level:0}));
    /* When the pointer rests (70 ms) outside the precise part it has, ask for the precise levels at that point. */
    if(point&&point.target===target.id&&partsAt(point.map,u,v,0).includes(0))return;
    /* Still resting where the last question was asked: keep it and its answer. A carried tray tile fires dragover about
       every 50 ms without moving, which restarted the 70 ms wait forever and threw away answers on their way, so the
       preview stayed on the coarse part (a head instead of the mask on it, 2026-12-02). */
    if(restingAt(asked.current,{target:target.id,u,v}))return;
    clearTimeout(pointTimer.current);
    const ask=++pointAsk.current;asked.current={target:target.id,u,v};
    pointTimer.current=setTimeout(()=>{void readPoint(context,target.assetId,u,v).then(map=>{if(map&&ask===pointAsk.current&&map.count)setPoint({target:target.id,u,v,map});});},70);
  }
  /* While carrying: the wheel and Tab widen or narrow the part instead of zooming or moving focus. */
  useEffect(()=>{
    if(!hover)return;
    const step=(by:number)=>setHover(h=>h&&{...h,level:Math.max(0,Math.min(h.level+by,Math.max(0,choices(h).length-1)))});
    const wheel=(event:WheelEvent)=>{event.preventDefault();event.stopPropagation();step(event.deltaY<0?1:-1);};
    const key=(event:KeyboardEvent)=>{if(event.key==="Tab"){event.preventDefault();step(event.shiftKey?-1:1);}};
    window.addEventListener("wheel",wheel,{capture:true,passive:false});window.addEventListener("keydown",key,true);
    return()=>{window.removeEventListener("wheel",wheel,{capture:true});window.removeEventListener("keydown",key,true);};
  },[!!hover,reads,point]); // eslint-disable-line react-hooks/exhaustive-deps -- point: Tab counts the precise levels once they arrive

  /** Send one drop on a picture after the drops already waiting there, and file its result under the picture. */
  function queue(target:MediaItem,mask:string|undefined,prepare:(source:string)=>Promise<PreparedDrop>,material:string,scale:number,owner:MediaItem=target){
    const id=crypto.randomUUID();
    setPending(list=>[...list,{id,target:owner.id,mask}]);
    const previous=chains.current.get(owner.id)??Promise.resolve(target.assetId);
    const next=previous.then(async source=>{
      const prepared=await prepare(source);
      const run=await sendDrop(context,{sourceAssetId:source,prepared,materialAssetId:material,scale});
      const record:DropRecord={source,part:prepared.part??"",mask:prepared.mask,...(prepared.object?{object:prepared.object}:{}),...(prepared.light?{light:prepared.light}:{}),...(prepared.crop?{crop:prepared.crop}:{}),material,scale};
      /* A whole-picture drop's result is its run's own output; a cropped one is placed once it is stitched back, so the
         crop itself never lands on the board. */
      const label=`${title(prepared.part||"Part")}, new material`;
      change(b=>{const current=itemById(b,owner.id);return isMedia(current)?updateItem<MediaItem>(b,owner.id,{...(prepared.crop?{}:{runs:[...current.runs??[],run.id]}),
        labels:{...current.labels,[run.id]:label},drops:{...current.drops,[run.id]:record}}):b;},false);
      const done=await waitForRun(call,workspaceId,run,1500);let made=done.state==="succeeded"?done.output_ids[0]:undefined;
      if(prepared.crop&&!made)onError(done.error||"The material drop did not finish.");
      if(prepared.crop&&made){const stitched=made=await stitchDrop(context,source,prepared,made);
        change(b=>placeResults(b,[{runId:run.id,blockId:owner.id,assetId:stitched,kind:"image",aspect:owner.w/owner.h,name:label}]),false);}
      if(made)inherit(made,reading.current.has(source)?source:owner.assetId);
      /* The edit may have pushed the part model off the GPU: stage it again while the result is looked at. */
      setTimeout(()=>warmParts(context),1500);
      return made??source;
    });
    next.catch(e=>onError((e as Error).message)).finally(()=>setPending(list=>list.filter(p=>p.id!==id)));
    chains.current.set(owner.id,next.catch(()=>owner.assetId));
  }

  /** Let go of a material: a picture on the board (its asset) or a file. True when it landed on a part. */
  /** `material` is an asset, a file, or a function that delivers an asset (a saved material copied in from another
   *  project): the hover is read first, synchronously, because the drop event clears it in the same moment. */
  async function release(material:string|File|(()=>Promise<string>)):Promise<boolean>{
    const h=hover,precise=active(h);setHover(null);clearTimeout(pointTimer.current);pointAsk.current++;asked.current=null;
    const target=targetOf(h?.target);if(!h||!target)return false;
    /* The precise levels when they were lit, otherwise the part map (read now if it was still on its way). */
    const map=precise?.map??await read(target.assetId),list=precise?.list??(map?partsAt(map,h.u,h.v):[]),part=list[Math.min(h.level,list.length-1)];
    if(!map||part===undefined){onError("No part of the picture was found there. Drop the material on the part itself.");return true;}
    try{
      const asset=typeof material==="string"?material:typeof material==="function"?await material():(await uploadAsset(call,workspaceId,projectId,material)).id;
      /* The mask under the key it was lit with: part numbers repeat across precise maps, so the picture id alone showed an older part. */
      queue(target,partMaskUrl(precise?.key??target.assetId,map,part),source=>prepareDrop(context,source,map,part,asset,{crop:true}),asset,1);
    }catch(e){onError((e as Error).message);}
    return true;
  }

  /** The drop that made a picture, with the picture it was dropped on. */
  function dropOf(result:MediaItem){
    if(!board||!result.runId)return undefined;
    for(const item of board.items)if(isMedia(item)&&item.drops?.[result.runId])return {owner:item,record:item.drops[result.runId]};
    return undefined;
  }
  /** Send a drop again with the material finer or larger; the result lands beside the others. */
  function rescale(result:MediaItem,scale:number){
    const found=dropOf(result);if(!found)return;
    const {owner,record}=found;
    const prepared:PreparedDrop={mask:record.mask,...(record.part?{part:record.part}:{}),...(record.object?{object:record.object}:{}),...(record.light?{light:record.light}:{}),...(record.crop?{crop:record.crop}:{})};
    queue({...owner,assetId:record.source},undefined,async()=>prepared,record.material,scale,owner);
  }

  /** What lies over a picture's frame: the lit part (or "Finding the parts"), and every part waiting for its drop. */
  function overlayFor(item:MediaItem):ReactNode{
    if(item.kind!=="image")return null;
    const waiting=pending.filter(p=>p.target===item.id).map(p=><WorkbenchMaskOverlay key={p.id} mask={p.mask} pending/>);
    if(hover?.target!==item.id)return waiting.length?waiting:null;
    const at={x:hover.u,y:hover.v},read=reads[item.assetId],now=active(hover),list=now?.list??[],part=list.length?list[Math.min(hover.level,list.length-1)]:undefined;
    const more=list.length>1&&hover.level<list.length-1?" · Tab for more":"";
    const lit=now&&part!==undefined?<WorkbenchMaskOverlay key="lit" mask={partMaskUrl(now.key,now.map,part)} at={at} label={`Drop on this part${more}`}/>
      :read?.state==="ready"?<WorkbenchMaskOverlay key="lit" at={at} label="No part here" fill={false}/>
      :<WorkbenchMaskOverlay key="lit" at={at} label="Finding the parts"/>;
    return <>{waiting}{lit}</>;
  }
  return {can,hovering:!!hover,prefetch,over,release,cancel:()=>{setHover(null);clearTimeout(pointTimer.current);pointAsk.current++;asked.current=null;},overlayFor,dropOf,rescale};
}
