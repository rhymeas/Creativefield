/** The material drop gesture on the board (material-drop.ts does the work):
 *  - carrying a picture (or a file from the desktop) over another picture lights the part under the pointer from that
 *    picture's part map: one array lookup per move, no model call. The wheel or Tab widens it (part → the parts around
 *    it → the whole object), Shift+Tab narrows it; a pointer just off a thin part takes the nearest one;
 *  - letting go names the part and the material (vision model, once) and sends the drop; drops on one picture queue and
 *    build on each other (each uses the last result), and every waiting part pulses until its picture is made;
 *  A picture's part map is made before anyone waits on it: a picture that lands on the board is read shortly after, and
 *  every picture in view as soon as a picture or a file is carried (nearest first, one after another). A drop's result
 *  keeps the part map of the picture it was made from (same shapes).
 *  States of a picture: unread → reading → ready (a failed read is ready with no parts). */
import type {Say} from "./CanvasProblems";
import {useLayoutEffect,useEffect,useMemo,useRef,useState,type ReactNode} from "react";
import {Button,SegmentedTabs,WorkbenchMaskOverlay} from "../../ds";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {assetThumbUrl,assetUrl,workspacePath,type Call,type Run,type Worker} from "../api";
import {firstLevel,firstLevelNow} from "../../image/part-edges";
import {bakedPartIndexAt,resolvedAt,wordAt} from "../../image/part-bake";
import {PartReads,PART_READ_LIMIT} from "./part-reads";
import {loadPartMap,savePartMap} from "../../image/part-cache";
import {isBackdropPart} from "../../image/part-map";
import {openCanvasParts} from "../../image/editor/part-select";

import {forgetRun,isMedia,itemById,placeResults,sideBySideSpot,updateItem,type Board,type DropRecord,type MediaItem} from "./board";
import {uploadAsset} from "./boards-api";
import {maskPreparation,usesExactMask,applySwatchToPart,askAgainLater,POINT_RETRY_MS,bakeParts,bakedPartsOf,dropRoute,partMaskReady,partsAt,prepareDrop,readParts,readPoint,readPointFast,restingAt,sendDrop,warmParts,type DropContext,type PartMap,type PointerSpot,type PreparedDrop} from "./material-drop";
import {markedDrops,preparedOf,stitchRun,unmarkDrop} from "./drop-resume";
import {stopRepeat} from "./drop-repeat";
import {dropLevels,type Level} from "./drop-levels";
import {awaitRun} from "../run-poll";
import {dropStageText,stageOfRun,type DropStage} from "./drop-stage";

import {useInitialPreview,usePartPreview,useHoverPreview} from "./part-preview";
import {predictPhoto} from "../../image/part-photo-read";
import {dragPreview,type DropPreview} from "../../image/drop-preview";
type Hover={target:string;u:number;v:number;level:number;/** The person stepped through the levels (wheel, Tab); until then the first real part is lit (part-level.ts). */stepped?:boolean};

/** A drop on its way: its part pulses on the picture, and until its result lands (stitched) a "Generating" placeholder
 *  holds the spot beside it (`ghost`; a drop whose run is filed under the picture has the run's own placeholder). */
type Pending={id:string;target:string;mask?:string;ghost:boolean;/** What it is doing now (drop-stage.ts). */stage:DropStage;/** The run submitted for this drop, if any. */runId?:string;/** Locked side-by-side spot matching the owner's size so ghost and final variant match with zero jump. */spot?:{x:number;y:number;w:number;h:number}};
/** Pre-decode an output picture before swapping out the drop ghost so the preview never flashes blank on landing. */
const preDecodeImage=(src:string,maxMs=1500)=>typeof Image==="undefined"?Promise.resolve():new Promise<void>(resolve=>{
  let settled=false;
  const done=()=>{if(!settled){settled=true;clearTimeout(timer);resolve();}};
  const timer=setTimeout(done,maxMs);
  const img=new Image();
  img.decoding="async";
  img.onerror=done;
  if(typeof img.decode==="function"){
    img.src=src;
    void img.decode().then(done,()=>{if(img.complete&&img.naturalWidth>0)done();});
  }else{
    img.onload=done;
    img.src=src;
  }
});
/** A material let go on a part, waiting for Apply (user 2026-12-02: drops happened by accident). `list` holds SAM's levels
 *  under the point, smallest first; `level` is the one lit, and the Apply bar or Tab widens it to the whole object (a
 *  tray tile is a native drag, which gets no Tab or wheel while it is carried). */
type Proposal={dropY:number;file?:File;prepared:ReturnType<typeof maskPreparation>;target:string;assetId:string;preview?:DropPreview;levels:Level[];level:number;/** The level that is the whole object (drop-levels.ts). */object?:number;/** A lone level inside a larger part of the picture (insideLarger). */inside?:boolean;kind?:"material"|"swatch";apply:(level:Level,initialMask:string|undefined,maskReady:Promise<string>,whole:boolean)=>void};
/** A level's name in the Apply bar: SAM sends detail, part and whole; a part map can have more or fewer. */
export const levelNames=(count:number,object=count-1):string[]=>{
  /* With the whole object below the top level, what lies above it is more than the object (three stacked mugs). */
  const names=Math.min(count,object+1);
  return Array.from({length:count},(_,i)=>i>=names?"All":i===names-1?"Whole":i===0&&names>2?"Detail":names>3?`Part ${i}`:"Part");
}
/** Levels offered while dragging a material over a picture: parts only (excludes the top Whole level whenever smaller parts exist). */
export const hoverLevels=(list:readonly number[])=>list.length>1?list.slice(0,-1):[...list];
/** Minimum time the quiet "Analyzing image" hint stays visible on a fresh read so fast bakes never flicker. */
export const MIN_ANALYZE_HINT_MS=250;
/** How long a drop waits for SAM's levels at its point before it goes with what the hover had. */
const PRECISE_WAIT_MS=4000;
/** Remaining milliseconds to hold the "Analyzing image" hint after work finishes (0 once minimum elapsed). */
export const analyzeHintRemaining=(startedAt:number,now:number,minMs=MIN_ANALYZE_HINT_MS)=>Math.max(0,minMs-Math.max(0,now-startedAt));
/** The top level is the whole object, even when it is the only one (then it is lit and named as the whole thing:
 *  asked for a part, the namer called a lit whole mug "handle" and only the handle changed, 2026-12-02). */
export const isWholeLevel=(count:number,level:number,inside=false)=>count>0&&level===count-1&&!(count===1&&inside);
/** A lone level is one part, not the whole object, when the picture's part map holds a much larger part around it: SAM
 *  answered only the green chair's leg at a point on it, and the drop gilded the whole chair (2026-12-14). */
export const insideLarger=(grid:PartMap|undefined,area:number,u:number,v:number)=>!!grid&&partsAt(grid,u,v,0).some(k=>grid.areas[k]>=area*1.6);
/** SAM's levels at the point the pointer rested on (precise, 1024 px), for one picture. */
type Point={target:string;assetId:string;u:number;v:number;map:PartMap};
/** A precise answer holds while the pointer stays inside the part it lights (user 2026-12-03: hovering inside one area
 *  jumped to the next; the answer held only inside its smallest level, so the pointer left a tiny Detail while still on
 *  the lit Part, the coarse map took over and the next answer lit something else). */
export const preciseHolds=(map:PartMap,lit:number,u:number,v:number)=>{
  const hits=partsAt(map,u,v,0);
  // Whole already exists in the photo grid. A precise Whole may stay lit
  // over its own detail, but must release the next detail or narrow branch.
  if(map.photo?.channels[lit]===1)return hits.includes(lit)&&hits.some(k=>map.photo!.channels[k]!==1);
  return hits.includes(lit);
};
const title=(text:string)=>text.charAt(0).toUpperCase()+text.slice(1);

const FAILED="The material was not applied";
export function useMaterialDrop({board,change,ready,workers,call,workspaceId,projectId,boardId,onError,shownSrc,hidden}:{
  board:Board|undefined;change:(update:(board:Board)=>Board,record?:boolean)=>void;ready:readonly CapabilityManifestV2[];workers:Worker[];
  /** True while the board is a kept screen behind another one: its keys then mean nothing. */
  hidden:()=>boolean;
  call:Call;workspaceId:string;projectId:string;boardId:string;onError:Say;
  /** The address the board shows a picture at, `width` wide on the board: a result is decoded at that address before it
   *  lands, so its placeholder never gives way to an empty frame (2026-12-11: the original was decoded, the board drew a
   *  smaller copy and blinked). */
  shownSrc?:(assetId:string,width:number)=>string;
}){
  const shown=(assetId:string,width:number)=>shownSrc?shownSrc(assetId,width):assetUrl(workspaceId,assetId);
  const context:DropContext=useMemo(()=>({call,workspaceId,projectId,threadId:boardId,ready,workers}),[call,workspaceId,projectId,boardId,ready,workers]);
  /** Rule 26: material drop needs part map + edit model; instant swatch recolour needs only the part map. */
  const partWorker=dropRoute("parts",ready,workers)?.workerId;
  const canProbe=!!partWorker;
  function opening(assetId:string){
    if(partWorker&&!hidden())openCanvasParts({workspaceId,projectId,workerId:partWorker},assetId);
  }
  const canParts=canProbe||typeof OffscreenCanvas!=="undefined";
  const can=canParts&&!!dropRoute("edit",ready,workers);
  const canColor=canParts;
  const [reads,refresh]=useState(0),[hover,setHover]=useState<Hover|null>(null),[pending,setPending]=useState<Pending[]>([]);
  const changed=()=>refresh(n=>n+1);
  const boardRef=useRef(board);boardRef.current=board;
  const pendingRef=useRef(pending);pendingRef.current=pending;
  const hoverRef=useRef<Hover|null>(null),carry=useRef<DropPreview>();
  const generation=useRef(0);
  const [analyzing,setAnalyzing]=useState<Record<string,boolean>>({});
  const analyzeTimers=useRef(new Map<string,ReturnType<typeof setTimeout>>()),retryTimers=useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(()=>()=>{for(const t of analyzeTimers.current.values())clearTimeout(t);analyzeTimers.current.clear();for(const t of retryTimers.current)clearTimeout(t);retryTimers.current.clear();},[]);
  function startHint(assetId:string){
    if(bakedPartsOf(assetId))return 0;
    const prev=analyzeTimers.current.get(assetId);if(prev){clearTimeout(prev);analyzeTimers.current.delete(assetId);}
    setAnalyzing(a=>a[assetId]?a:{...a,[assetId]:true});
    return Date.now();
  }
  function finishHint(assetId:string,startedAt:number,immediate=false){
    if(!startedAt)return;
    const delay=immediate?0:analyzeHintRemaining(startedAt,Date.now());
    const clear=()=>setAnalyzing(a=>{if(!a[assetId])return a;const {[assetId]:_done,...rest}=a;return rest;});
    const prev=analyzeTimers.current.get(assetId);if(prev){clearTimeout(prev);analyzeTimers.current.delete(assetId);}
    if(delay<=0){clear();return;}
    analyzeTimers.current.set(assetId,setTimeout(()=>{analyzeTimers.current.delete(assetId);clear();},delay));
  }
  const reading=useRef(new PartReads()),chains=useRef(new Map<string,Promise<string>>());
  const coldProbing=useRef(new Set<string>()),coldProbed=useRef(new Set<string>());
  const [proposal,setProposal]=useState<Proposal|null>(null);
  /* Drops the person stopped (Cancel on the placeholder), and the run each sent drop became. */
  const stopped=useRef(new Set<string>()),sent=useRef(new Map<string,string>());
  const cancelRun=(runId:string):Promise<unknown>=>call(workspacePath(workspaceId,`runs/${encodeURIComponent(runId)}/cancel`),"POST",{}).catch(e=>onError((e as Error).message,"The run was not stopped",()=>cancelRun(runId)));
  /** Stop a drop at whatever it is doing (drop-stage.ts): unsent it is never sent, a sent run is cancelled. A drop that
   *  already has its answer and is being tried once more keeps that answer (drop-repeat.ts). */
  function stop(id:string){
    if(stopped.current.has(id))return;
    const runId=sent.current.get(id);
    if(runId&&stopRepeat(runId))return;
    stopped.current.add(id);
    /* Nothing sent yet (waiting its turn, or the part and light still being read): its placeholder goes at once. */
    if(!runId){setPending(list=>list.filter(p=>p.id!==id));return;}
    setPending(list=>list.map(p=>p.id===id?{...p,stage:{kind:"stopping"}}:p));
    change(b=>forgetRun(b,runId),false);
    void cancelRun(runId);
  }
  const [point,setPoint]=useState<Point|null>(null),pointTimer=useRef<ReturnType<typeof setTimeout>>(),pointAsk=useRef(0),asked=useRef<PointerSpot|null>(null);
  const request=useRef<AbortController>();
  const stopPoint=()=>{
    clearTimeout(pointTimer.current);pointAsk.current++;asked.current=null;
    request.current?.abort();request.current=undefined;
  };
  const hoverSnap=useRef<{target:string;u:number;v:number;word:number}|null>(null),hoverRaf=useRef<number|null>(null),pendingHover=useRef<{target:string;u:number;v:number;word:number}|null>(null);
  const clearHoverRaf=()=>{if(hoverRaf.current!==null){cancelAnimationFrame(hoverRaf.current);hoverRaf.current=null;}pendingHover.current=null;};
  useEffect(()=>()=>{generation.current++;clearHoverRaf();stopPoint();},[]);
  const line=useRef<Promise<unknown>>(Promise.resolve()),lined=useRef(new Set<string>()),seen=useRef<Set<string>|null>(null),foregroundRead=useRef<Promise<unknown>|null>(null);

  /** A read that failed (the worker was down) is forgotten after 20 s, so the picture is read again later (every
   *  pointer move asks for it: not at once); the background line stops at the first failure instead of filing a failed
   *  run for every picture on the board (2026-12-02: nine in a row while ComfyUI restarted). */
  const lineStopped=useRef(false);
  // A swatch under the pointer is the same intent as entering the shelf.
  // Keep a single direct read. A real drop joins it or retries normally.
  const anticipated=useRef<{assetId:string;job:Promise<PartMap|undefined>}>();
  const session=useRef(0);
  useEffect(()=>{if(canProbe)reading.current.forgetMisses();},[canProbe]);
  useEffect(()=>{if(!hover)setPoint(null);},[hover]);
  useEffect(()=>()=>{
    session.current++;
    anticipated.current=undefined;
    reading.current.clear();
  },[]);
  const present=(assetId:string)=>boardRef.current?.items.some(item=>isMedia(item)&&item.assetId===assetId);
  const activeAsset=()=>targetOf(hoverRef.current?.target)?.assetId;
  function anticipate(target?:MediaItem){
    if(!target||!canProbe||foregroundRead.current||lined.current.size||coldProbing.current.size)return;
    const {assetId}=target;
    if(reading.current.has(assetId)||anticipated.current)return;
    const job=readParts(context,assetId,{directOnly:true,hidden}).catch(()=>undefined);
    anticipated.current={assetId,job};
    void job.then(map=>{
      if(anticipated.current?.job!==job)return;
      anticipated.current=undefined;
      if(map?.count&&!reading.current.has(assetId)){
        reading.current.set(assetId,job,activeAsset());
        void job.then(changed);
        void bakeParts(workspaceId,assetId,map).then(()=>setEdgesRead(n=>n+1));
      }
    });
  }
  function read(assetId:string,quiet=false,primePoint=false){
    let made=reading.current.get(assetId);
    if(!made){
      /* Only the picture a material is carried over says "Analyzing image"; background reads stay silent (user 2026-12-04:
         every picture on the board showed it, again after each reload). */
      const startedAt=quiet?0:startHint(assetId);
      const fetchMap=()=>readParts(context,assetId,{primePoint,hidden:quiet?hidden:undefined});
      const pending=anticipated.current;
      made=(pending?.assetId===assetId?pending.job.then(map=>map?.count?map:fetchMap()):fetchMap()).catch(e=>{
        if(reading.current.peek(assetId)?.job!==made)return;
        lineStopped.current=true;
        finishHint(assetId,startedAt,true);
        const timer=setTimeout(()=>{retryTimers.current.delete(timer);reading.current.delete(assetId,made!);changed();},20_000);
        retryTimers.current.add(timer);
        if(!quiet)onError((e as Error).message,"The picture could not be read",()=>{reading.current.delete(assetId,made!);return read(assetId);});return undefined;});
      reading.current.set(assetId,made,activeAsset());
      changed();
      void made.then(map=>{
        if(reading.current.peek(assetId)?.job!==made){finishHint(assetId,startedAt,true);return;}
        if(!map&&quiet&&hidden()){
          reading.current.delete(assetId,made!);
          finishHint(assetId,startedAt,true);
          changed();
          return;
        }
        changed();
        if(map?.count)void bakeParts(workspaceId,assetId,map).then(()=>setEdgesRead(n=>n+1)).finally(()=>finishHint(assetId,startedAt));
        else finishHint(assetId,startedAt,true);
      });
      if(!quiet){
        const held:Promise<unknown>=made.finally(()=>{if(foregroundRead.current===held)foregroundRead.current=null;});
        foregroundRead.current=held;
      }
    }else if(!quiet&&reading.current.peek(assetId)?.state!=="ready"&&!analyzing[assetId]){
      const startedAt=startHint(assetId);
      void made.then(map=>finishHint(assetId,startedAt,!map?.count),()=>finishHint(assetId,startedAt,true));
    }
    return made;
  }
  /** Read these pictures in the background, one after another (the GPU is one lane), yielding to any active hover read. */
  function prefetch(items:readonly MediaItem[],primePoint=false){
    if(!canProbe)return;
    // A grid miss loads and encodes the picture itself. A second speculative
    // warm request competes for the same inference lock.
    lineStopped.current=false;
    const owner=session.current;
    for(const item of items.slice(0,PART_READ_LIMIT)){
      if(item.kind!=="image"||coldProbing.current.has(item.assetId)||reading.current.has(item.assetId)||lined.current.has(item.assetId))continue;
      lined.current.add(item.assetId);
      line.current=line.current.then(async()=>{
        if(foregroundRead.current)await foregroundRead.current;
        if(session.current!==owner||lineStopped.current||!present(item.assetId))return;
        if(!coldProbing.current.has(item.assetId))await read(item.assetId,true,primePoint&&item===items[0]);
      }).catch(()=>undefined).finally(()=>lined.current.delete(item.assetId));
    }
  }
  /** A drop's result has the shapes of the picture it changed: it keeps that picture's part map (and persists it). */
  function inherit(result:string,from:string){
    const map=reading.current.get(from);if(!map||reading.current.has(result))return;
    reading.current.set(result,map,activeAsset());void map.then(found=>{
      if(reading.current.peek(result)?.job!==map)return;
      changed();
      if(found){void savePartMap(result,found);void bakeParts(workspaceId,result,found).then(()=>setEdgesRead(n=>n+1));}
    });
  }
  /* A picture that lands on the board (uploaded, dropped in, made) is read shortly after; the board as it opened is read
     when a carry starts. */
  useEffect(()=>{
    if(!board)return;
    const images=board.items.filter((item):item is MediaItem=>isMedia(item)&&item.kind==="image");
    const assets=new Set(images.map(item=>item.assetId)),items=new Set(images.map(item=>item.id));
    reading.current.retain(assets);
    if(anticipated.current&&!assets.has(anticipated.current.assetId))anticipated.current=undefined;
    for(const id of coldProbed.current)if(!assets.has(id))coldProbed.current.delete(id);
    for(const id of chains.current.keys())if(!items.has(id))chains.current.delete(id);
    if(seen.current)for(const id of seen.current)if(!items.has(id))seen.current.delete(id);
    if(!seen.current){seen.current=new Set(images.map(item=>item.id));return;}
    const fresh=images.filter(item=>!seen.current!.has(item.id));if(!fresh.length)return;
    // A layout or upload update can replace the board before the debounce
    // fires. Mark these seen only when they actually enter the queue.
    if(!canProbe)return;
    const timer=setTimeout(()=>{
      fresh.forEach(item=>seen.current!.add(item.id));
      prefetch(fresh);
    },100);
    return()=>clearTimeout(timer);
  },[board,canProbe]); // eslint-disable-line react-hooks/exhaustive-deps

  const targetOf=(id:string|undefined)=>{const item=id&&boardRef.current?itemById(boardRef.current,id):undefined;return isMedia(item)&&item.kind==="image"?item:undefined;};
  /** The parts to offer under the pointer: SAM's precise levels while the pointer stays inside the smallest of them,
   *  otherwise the part map's (they light at once while the precise ones are asked for). */
  const active=(h:Hover|null):{map:PartMap;list:number[];key:string}|undefined=>{
    const target=targetOf(h?.target);if(!h||!target)return undefined;
    if(point&&point.target===h.target&&point.assetId===target.assetId&&preciseHolds(point.map,preciseLit(h,point),h.u,h.v))
      return {map:point.map,list:Array.from({length:point.map.count},(_,k)=>k),key:`${target.assetId}@${point.u.toFixed(4)},${point.v.toFixed(4)}`};
    const map=reading.current.peek(target.assetId)?.map;return map?{map,list:partsAt(map,h.u,h.v),key:target.assetId}:undefined;
  };

  /** The level a precise answer lights: the one stepped to, else its first real part (excluding Whole when parts exist). */
  const preciseLit=(h:Hover,p:Point)=>{
    const list=hoverLevels(Array.from({length:p.map.count},(_,k)=>k));
    const last=Math.max(0,list.length-1),target=targetOf(p.target);
    if(h.stepped||!target)return list[Math.min(h.level,last)]??0;
    return list[firstLevelNow(assetThumbUrl(workspaceId,target.assetId),p.map,list,()=>setEdgesRead(n=>n+1))??0]??0;
  };
  /* A picture's edges arrive once (part-edges.ts): the lit level is worked out again then. */
  const [,setEdgesRead]=useState(0);
  /** The level lit under the pointer during drag-drop: parts only, the stepped one or the first real part. */
  const levelOf=(h:Hover,now:{map:PartMap;list:number[];key:string}|undefined)=>{
    const list=hoverLevels(now?.list??[]);
    const last=Math.max(0,list.length-1),target=targetOf(h.target);
    if(h.stepped||!now||!target)return Math.min(h.level,last);
    const baked=now.key===target.assetId?bakedPartsOf(target.assetId,now.map):undefined;
    const hit=baked&&bakedPartIndexAt(now.map,baked,h.u,h.v);
    if(hit!==undefined&&list.includes(hit))return list.indexOf(hit);
    return firstLevelNow(assetThumbUrl(workspaceId,target.assetId),now.map,list,()=>setEdgesRead(n=>n+1))??0;
  };

  // A release uses the last committed choice, even if an edge read finishes in the same event.
  const current=active(hover);
  const picked=hover&&current?.list.length?{...current,level:levelOf(hover,current),hover}:undefined;
  const hoverMask=useHoverPreview(picked?.key,picked?.map,picked?.list[picked.level]);
  const hoveredAsset=targetOf(hover?.target)?.assetId;
  const initialMask=useInitialPreview({workspaceId,projectId,workerId:partWorker??""},
    hoveredAsset&&!picked&&reading.current.peek(hoveredAsset)?.state!=="ready"?hoveredAsset:undefined,hover);
  const displayed=useRef<typeof picked>();
  useLayoutEffect(()=>{displayed.current=picked;});
  const warm=()=>{if(canProbe&&!foregroundRead.current&&!coldProbing.current.size&&!lined.current.size)warmParts(context);};
  // Re-entering a picture after a pause is an opportunity to restore the
  // sessions before a double click. Never poll or read assets on board load.
  const lastVisit=useRef(0);
  const prediction=useRef<()=>void>();
  const leavePicture=()=>{prediction.current?.();prediction.current=undefined;};
  useEffect(()=>leavePicture,[workspaceId,projectId]);
  function approach(assetId:string,preloadEditor:()=>void){
    leavePicture();
    if(canParts&&!hidden()&&!document.hidden)prediction.current=predictPhoto(assetUrl(workspaceId,assetId),()=>{
      if(!hidden())preloadEditor();
    },()=>{
      if(partWorker&&!hidden()&&!foregroundRead.current&&!coldProbing.current.size&&!lined.current.size)
        openCanvasParts({workspaceId,projectId,workerId:partWorker},assetId,true);
    });
    const now=Date.now(),paused=now-lastVisit.current>90_000;
    lastVisit.current=now;
    if(paused&&!hidden()&&!document.hidden){
      warm();
    }
  }
  /** Selecting an image or reaching the shelf primes the nearest target.
   * Never analyse an entire board just because it opened. */
  const prime=(items:readonly MediaItem[])=>{
    if(!canParts)return;
    if(items.length)prefetch(items,true);
    else warm();
  };
  function coldProbe(target:MediaItem,pu:number,pv:number){
    const owner=session.current;
    const current=()=>owner===session.current&&present(target.assetId);
    coldProbing.current.add(target.assetId);
    const startedAt=startHint(target.assetId);
    /* The picture under the pointer goes first: background reads wait for it (the part finder is one lane; a read of
       another picture beside it made the lit part take 2.6 s instead of about 1 s, 2026-12-07). */
    let probeDone:()=>void=()=>undefined;
    const probe=new Promise<void>(resolve=>{probeDone=resolve;});
    const held:Promise<unknown>=probe.finally(()=>{if(foregroundRead.current===held)foregroundRead.current=null;});
    foregroundRead.current=held;
    void (async()=>{
      try{
        const cached=await loadPartMap(target.assetId);
        if(!current())return;
        if(cached){await read(target.assetId,false);return;}
        const fast=await readPointFast(context,target.assetId,pu,pv);
        if(!current())return;
        if(fast?.kind==="grid"&&fast.map.count){
          const resolved=Promise.resolve(fast.map);
          reading.current.set(target.assetId,resolved,activeAsset());
          void resolved.then(changed);
          void savePartMap(target.assetId,fast.map);
          void bakeParts(workspaceId,target.assetId,fast.map).then(()=>setEdgesRead(n=>n+1)).finally(()=>finishHint(target.assetId,startedAt));
          return;
        }
        if(fast?.kind==="point"&&fast.map.count){
          const at=hoverRef.current;
          if(at?.target===target.id&&preciseHolds(fast.map,0,at.u,at.v))setPoint({target:target.id,assetId:target.assetId,u:pu,v:pv,map:fast.map});
          finishHint(target.assetId,startedAt,true);
          void read(target.assetId,true);
          return;
        }
        finishHint(target.assetId,startedAt,true);
        await read(target.assetId,false);
      }catch{
        if(!current())return;
        finishHint(target.assetId,startedAt,true);
        await read(target.assetId,false);
      }finally{
        coldProbing.current.delete(target.assetId);
        if(current())coldProbed.current.add(target.assetId);
        else finishHint(target.assetId,startedAt,true);
        probeDone();
      }
    })();
  }
  /** The pointer (world) is over `target` while a material is carried; undefined when it is over no picture. */
  function over(target:MediaItem|undefined,world:{x:number;y:number},preview?:DropPreview){
    if(!hoverRef.current&&target)generation.current++;
    carry.current=preview??dragPreview();
    if(!canParts||!target||target.kind!=="image"||(!canProbe&&!preview?.color&&!can)){
      clearHoverRaf();hoverSnap.current=null;hoverRef.current=null;setHover(h=>h?null:h);stopPoint();return;
    }
    const u=(world.x-target.x)/target.w,v=(world.y-target.y)/target.h;
    const pu=Math.min(0.9999,Math.max(0,u)),pv=Math.min(0.9999,Math.max(0,v));
    if(!reading.current.get(target.assetId)&&!coldProbing.current.has(target.assetId)){
      if(!canProbe||anticipated.current?.assetId===target.assetId||coldProbed.current.has(target.assetId))void read(target.assetId);
      else coldProbe(target,pu,pv);
    }
    const readyMap=reading.current.peek(target.assetId)?.map;
    const word=readyMap?wordAt(readyMap,u,v):-1;
    const prev=hoverSnap.current,prevHover=hoverRef.current;
    const inDetail=point?.target===target.id&&point.assetId===target.assetId?
      wordAt(point.map,u,v,0):0;
    hoverRef.current={target:target.id,u,v,level:prevHover?.target===target.id?prevHover.level:0,stepped:prevHover?.target===target.id&&prevHover.stepped};
    const commit=(next:{target:string;u:number;v:number;word:number})=>{
      hoverSnap.current=next;
      const last=hoverRef.current;
      if(last?.target===next.target)setHover(last);
    };
    /* Immediate state update when entering a picture or crossing into a different part; otherwise throttle micro-moves
       so dragging across one part does not re-render the entire CanvasBoard tree 60-120 times per second. */
    const leftDetail=prev&&point?.target===target.id&&point.assetId===target.assetId&&
      inDetail!==wordAt(point.map,prev.u,prev.v,0);
    if(!prev||prev.target!==target.id||prev.word!==word||leftDetail){
      clearHoverRaf();
      commit({target:target.id,u,v,word});
    }else if(Math.hypot(u-prev.u,v-prev.v)>=0.008){
      pendingHover.current={target:target.id,u,v,word};
      if(hoverRaf.current===null){
        hoverRaf.current=requestAnimationFrame(()=>{
          hoverRaf.current=null;
          if(pendingHover.current){const p=pendingHover.current;pendingHover.current=null;commit(p);}
        });
      }
    }
    /* Fast pure-memory path: wait for the picture's part grid to arrive first, then once the grid covers a genuine
       sub-part at `(u, v)`, baked lookup answers in < 0.1 ms with zero network calls. Query `/part-grid/point` only
       when the ready grid has no part or only a coarse whole mask at `(u, v)`. */
    if(!canProbe||(readyMap?resolvedAt(readyMap,u,v):!coldProbed.current.has(target.assetId))){
      if(asked.current)stopPoint();
      return;
    }
    // A fresh drag may enter the previous selection before React commits
    // its first hover. Test the new pointer, not the previous render.
    if(point?.target===target.id&&point.assetId===target.assetId&&
       preciseHolds(point.map,preciseLit(hoverRef.current,point),u,v)){
      if(asked.current)stopPoint();
      return;
    }
    if(restingAt(asked.current,{target:target.id,u,v}))return;
    stopPoint();
    const ask=pointAsk.current,spot={target:target.id,u,v};asked.current=spot;
    pointTimer.current=setTimeout(()=>{request.current=new AbortController();void readPoint(context,target.assetId,u,v,fetch,request.current.signal).then(map=>{
      if(!map){if(ask===pointAsk.current)askAgainLater(asked,spot);return;}
      if(ask===pointAsk.current&&map.count)setPoint({target:target.id,assetId:target.assetId,u,v,map});}).catch(()=>{if(ask===pointAsk.current)askAgainLater(asked,spot);});},35);
  }
  /* While carrying: the wheel and Tab widen or narrow the part instead of zooming or moving focus. */
  useEffect(()=>{
    if(!hover)return;
    const step=(by:number)=>{
      const h=hoverRef.current;
      if(!h)return;
      const now=active(h),last=Math.max(0,hoverLevels(now?.list??[]).length-1);
      const next={...h,stepped:true,level:Math.max(0,Math.min(levelOf(h,now)+by,last))};
      hoverRef.current=next;setHover(next);
    };
    const wheel=(event:WheelEvent)=>{event.preventDefault();event.stopPropagation();step(event.deltaY<0?1:-1);};
    const key=(event:KeyboardEvent)=>{if(hidden?.())return;if(event.key==="Tab"){event.preventDefault();step(event.shiftKey?-1:1);}};
    window.addEventListener("wheel",wheel,{capture:true,passive:false});window.addEventListener("keydown",key,true);
    return()=>{window.removeEventListener("wheel",wheel,{capture:true});window.removeEventListener("keydown",key,true);};
  },[!!hover,reads,point]); // eslint-disable-line react-hooks/exhaustive-deps -- point: Tab counts the precise levels once they arrive

  /** The usual time of a drop's run (run-estimate), into its stage once known. */
  function estimate(runId:string,stage:(next:(old:DropStage)=>DropStage)=>void,heard:(seconds:number)=>void){
    void call<{estimate:{seconds:number}|null}>(workspacePath(workspaceId,`run-estimate?runId=${encodeURIComponent(runId)}`)).then(body=>{const usual=body.estimate?.seconds;if(!usual)return;heard(usual);
      stage(old=>old.kind==="applying"&&!old.usual?{...old,usual}:old);},()=>{});
  }
  /** Wait for a sent drop's run, stitch its frame into the picture and land it beside its owner; the record's stitching
   *  mark goes in the same change (or when it failed or was stopped), so a board opened later finishes only what is left
   *  (drop-resume.ts,). Resolves with the stitched picture. */
  async function land(id:string,ownerId:string,run:Run|string,record:DropRecord,label:string,stage:(next:(old:DropStage)=>DropStage)=>void,material:string|undefined,usual:()=>number|undefined,lockedSpot?:{x:number;y:number;w:number;h:number}){
    const runId=typeof run==="string"?run:run.id;
    const outcome=await stitchRun(context,run,record.source,preparedOf(record),polled=>stage(old=>stageOfRun(polled.state,old,material,usual())));
    /* A cancelled drop lands nothing and reports nothing; its picture stays as it was. */
    if(stopped.current.has(id)||outcome.state!=="succeeded"){
      if(outcome.state==="failed"&&!stopped.current.has(id))onError(outcome.error,FAILED);
      change(b=>unmarkDrop(b,ownerId,runId),false);return undefined;
    }
    const landsOn=boardRef.current?itemById(boardRef.current,ownerId):undefined;
    await preDecodeImage(shown(outcome.stitched,lockedSpot?.w??(isMedia(landsOn)?landsOn.w:600)));
    change(b=>{
      const owner=itemById(b,ownerId);
      if(!isMedia(owner))return b;
      const base=unmarkDrop(b,ownerId,runId);
      /* Another tab on this board finished the same drop first: its result is here, nothing lands twice. */
      if(base.items.some(item=>isMedia(item)&&item.runId===runId))return base;
      const next=lockedSpot&&!base.spots?.[runId]?{...base,spots:{...base.spots,[runId]:{x:lockedSpot.x,y:lockedSpot.y}}}:base;
      return placeResults(next,[{runId,blockId:ownerId,assetId:outcome.stitched,kind:"image",aspect:owner.w/owner.h,size:lockedSpot?{w:lockedSpot.w,h:lockedSpot.h}:{w:owner.w,h:owner.h},name:label}]);
    },false);
    return outcome.stitched;
  }
  /* Drops sent before this board was last left (or in another tab) whose result never landed: finished now, each with
     its placeholder and Cancel, as if it had just been sent. */
  const resumed=useRef(new Set<string>());
  useEffect(()=>{
    if(!board)return;
    const live=new Set(sent.current.values());
    for(const {ownerId,runId,record} of markedDrops(board)){
      if(live.has(runId)||resumed.current.has(runId))continue;
      resumed.current.add(runId);
      /* It landed (a tab that closed before saving the mark's removal): only the mark goes. */
      if(board.items.some(item=>isMedia(item)&&item.runId===runId)){change(b=>unmarkDrop(b,ownerId,runId),false);continue;}
      const id=crypto.randomUUID(),owner=itemById(board,ownerId),saved=board.spots?.[runId];
      const lockedSpot=isMedia(owner)&&saved?{x:saved.x,y:saved.y,w:owner.w,h:owner.h}:undefined;
      const stage=(next:DropStage|((old:DropStage)=>DropStage))=>setPending(list=>list.map(p=>p.id===id?{...p,stage:typeof next==="function"?next(p.stage):next}:p));
      sent.current.set(id,runId);
      setPending(list=>[...list,{id,target:ownerId,ghost:true,spot:lockedSpot,stage:{kind:"waiting"}}]);
      let usual:number|undefined;
      estimate(runId,stage,seconds=>{usual=seconds;});
      void land(id,ownerId,runId,record,(isMedia(owner)?owner.labels?.[runId]:undefined)??"Part, new material",stage,undefined,()=>usual,lockedSpot)
        .then(made=>{if(made&&isMedia(owner))inherit(made,owner.assetId);},e=>{if(!stopped.current.has(id))onError((e as Error).message,FAILED);})
        .finally(()=>{setPending(list=>list.filter(p=>p.id!==id));stopped.current.delete(id);sent.current.delete(id);});
    }
  },[board]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Compute the next collision-free side-by-side spot using the latest board and pending drop ghosts. */
  const nextDropSpot=(ownerId:string,fallbackSize:{w:number;h:number})=>{
    const currentBoard=boardRef.current;
    if(!currentBoard)return undefined;
    const fresh=itemById(currentBoard,ownerId);
    const size=isMedia(fresh)?{w:fresh.w,h:fresh.h}:fallbackSize;
    const virtualBoard={...currentBoard,items:[...currentBoard.items,...pendingRef.current.filter(p=>p.spot).map(p=>({id:`pending-slot-${p.id}`,kind:"image" as const,assetId:"",...p.spot!}))]};
    return sideBySideSpot(virtualBoard,ownerId,size);
  };
  /** Send one drop on a picture after the drops already waiting there, and file its result under the picture. */
  function queue(target:MediaItem,initialMask:string|undefined,prepare:(source:string)=>Promise<{prepared:PreparedDrop;mask:string;material:string}>,scale:number,owner:MediaItem=target){
    const id=crypto.randomUUID(),behind=chains.current.has(owner.id);
    const lockedSpot=nextDropSpot(owner.id,{w:owner.w,h:owner.h});
    const stage=(next:DropStage|((old:DropStage)=>DropStage))=>setPending(list=>list.map(p=>p.id===id?{...p,stage:typeof next==="function"?next(p.stage):next}:p));
    setPending(list=>[...list,{id,target:owner.id,mask:initialMask,ghost:true,spot:lockedSpot,stage:{kind:behind?"waiting":"reading"}}]);
    const previous=chains.current.get(owner.id)??Promise.resolve(target.assetId);
    const next=previous.then(async source=>{
      /* Cancelled while it waited its turn: nothing is sent. */
      if(stopped.current.has(id))return source;
      stage({kind:"reading"});
      const {prepared,mask,material}=await prepare(source);
      if(stopped.current.has(id))return source;
      setPending(list=>list.map(p=>p.id===id?{...p,mask}:p));
      const willStitch=!!(prepared.crop||prepared.partMask);
      const run=await sendDrop(context,{sourceAssetId:source,prepared,materialAssetId:material,scale});
      sent.current.set(id,run.id);
      /* Cancel pressed while the run was being sent: stop it now. */
      if(stopped.current.has(id))void cancelRun(run.id);
      let usual:number|undefined;
      estimate(run.id,stage,seconds=>{usual=seconds;});
      setPending(list=>list.map(p=>p.id===id?{...p,runId:run.id}:p));
      const record:DropRecord={source,part:prepared.part??"",mask:prepared.mask,...(prepared.partMask?{partMask:prepared.partMask}:{}),...(prepared.object?{object:prepared.object}:{}),...(prepared.light?{light:prepared.light}:{}),...(prepared.crop?{crop:prepared.crop}:{}),...(prepared.strict?{strict:true}:{}),material,scale,...(willStitch?{stitching:true}:{})};
      /* A drop stitched client-side (cropped or full-frame Canvas drop) lands once stitched, so the raw model frame never lands on the board. */
      const label=`${title(prepared.part||"Part")}, new material`;
      change(b=>{const current=itemById(b,owner.id);return isMedia(current)?{...updateItem<MediaItem>(b,owner.id,{...(willStitch?{}:{runs:[...current.runs??[],run.id]}),
        labels:{...current.labels,[run.id]:label},drops:{...current.drops,[run.id]:record}}),...(lockedSpot?{spots:{...b.spots,[run.id]:{x:lockedSpot.x,y:lockedSpot.y}}}:{})}:b;},false);
      let made:string|undefined;
      if(willStitch)made=await land(id,owner.id,run,record,label,stage,prepared.material,()=>usual,lockedSpot);
      else{
        const done=await awaitRun(call,workspaceId,run,1500,polled=>stage(old=>stageOfRun(polled.state,old,prepared.material,usual)));
        /* A cancelled drop lands nothing and reports nothing; its picture stays as it was. A failed drop always explains why. */
        if(!stopped.current.has(id)&&done.state==="failed")onError(done.error||"The material drop did not finish.",FAILED,()=>queue(target,initialMask,prepare,scale,owner));
        made=!stopped.current.has(id)&&done.state==="succeeded"?done.output_ids[0]:undefined;
        if(made){
          await preDecodeImage(shown(made,lockedSpot?.w??owner.w));
          change(b=>{
            const current=itemById(b,owner.id);
            if(!isMedia(current))return b;
            const withSpot=lockedSpot&&!b.spots?.[run.id]?{...b,spots:{...b.spots,[run.id]:{x:lockedSpot.x,y:lockedSpot.y}}}:b;
            return placeResults(withSpot,[{runId:run.id,blockId:owner.id,assetId:made!,kind:"image",aspect:current.w/Math.max(1,current.h),size:lockedSpot?{w:lockedSpot.w,h:lockedSpot.h}:{w:current.w,h:current.h},name:label}]);
          },false);
        }
      }
      if(stopped.current.has(id))return source;
      if(made)inherit(made,reading.current.has(source)?source:owner.assetId);
      /* The edit may have pushed the part model off the GPU: stage it again while the result is looked at. */
      setTimeout(()=>warmParts(context),1500);
      return made??source;
    });
    /* "Try again" is the same drop again: the same part, material and picture. */
    next.catch(e=>{if(!stopped.current.has(id))onError((e as Error).message,FAILED,()=>queue(target,initialMask,prepare,scale,owner));}).finally(()=>{setPending(list=>list.filter(p=>p.id!==id));stopped.current.delete(id);sent.current.delete(id);});
    chains.current.set(owner.id,next.catch(()=>owner.assetId));
  }

  /** SAM's levels at the point a material was let go on; nothing when the part finder is busy or slow. */
  async function preciseLevels(assetId:string,u:number,v:number):Promise<{map:PartMap;levels:Level[]}|undefined>{
    const asked=(async()=>{
      /* The part finder is one lane: busy with the part map, it is asked again. */
      for(const until=Date.now()+PRECISE_WAIT_MS;;){
        const found=await readPoint(context,assetId,u,v).catch(()=>undefined);
        if(found||Date.now()+POINT_RETRY_MS>until)return found;
        await new Promise(resolve=>setTimeout(resolve,POINT_RETRY_MS));
      }
    })();
    const map=await Promise.race([asked,new Promise<undefined>(resolve=>setTimeout(resolve,PRECISE_WAIT_MS))]);
    const key=`${assetId}@${u.toFixed(4)},${v.toFixed(4)}`;
    return map&&{map,levels:partsAt(map,u,v).map(part=>({map,part,key}))};
  }
  /** Resolve the dropped part and its levels once for either material drops or instant swatch recolours. */
  async function resolveDroppedPart():Promise<{target:MediaItem;levels:Level[];level:number;object?:number;inside?:boolean}|undefined>{
    clearHoverRaf();hoverSnap.current=null;
    const h=hoverRef.current;hoverRef.current=null;
    const lit=displayed.current;setHover(null);stopPoint();
    const target=targetOf(h?.target);if(!h||!target)return undefined;
    /* The precise levels when they were lit, otherwise the part map (read now if it was still on its way). */
    const now=active(h),sharp=!!now&&now.key!==target.assetId;
    let map=now?.map??await read(target.assetId),list=now?.list??(map?partsAt(map,h.u,h.v):[]),key=now?.key??target.assetId;
    /* A pointer that came to rest before the part map arrived asked for no precise read: the drop asks itself, or a
       piece (a mug without its handle) was all it could offer. */
    const point=sharp||!canProbe?undefined:await preciseLevels(target.assetId,h.u,h.v);
    if(!list.length&&point){map=point.map;list=point.levels.map(l=>l.part);key=point.levels[0]?.key??key;}
    const dragList=hoverLevels(list);
    const same=lit&&lit.hover.target===h.target&&lit.map===map&&lit.key===now?.key&&
      lit.list.length===list.length&&lit.list.every((part,i)=>part===list[i]);
    /* During drag-drop only parts are picked; the confirmation bar offers the wider levels. */
    const bakedPart=map&&!now&&!h.stepped?bakedPartsOf(target.assetId,map)?.bestByWord.get(wordAt(map,h.u,h.v)):undefined;
    const bakedIdx=bakedPart!==undefined?dragList.indexOf(bakedPart):-1;
    const current=!map||!dragList.length?-1:h.stepped?Math.min(h.level,dragList.length-1):same?lit.level:
      now?.list.length?levelOf(h,now):bakedIdx>=0?bakedIdx:await firstLevel(assetThumbUrl(workspaceId,target.assetId),map,dragList);
    if(!map||current<0)return undefined;
    const inside=list.length===1&&insideLarger(reading.current.peek(target.assetId)?.map,map.areas[list[0]],h.u,h.v);
    const own=map,levels=list.map(part=>({map:own,part,key}));
    return {target,...dropLevels(levels,current,point&&point.map!==own?point.levels:[],h.stepped),inside};
  }

  /** Let go of a material: a picture on the board (its asset) or a file. True when it landed on a part. */
  /** `material` is an asset, a file, or a function that delivers an asset (a saved material copied in from another
   *  project): the hover is read first, synchronously, because the drop event clears it in the same moment. */
  async function release(material:string|File|(()=>Promise<string>)):Promise<boolean>{
    const hadHover=hoverRef.current&&targetOf(hoverRef.current.target);
    const dropY=hoverRef.current?.v??.5;
    const ticket=++generation.current;
    const resolved=await resolveDroppedPart();
    if(ticket!==generation.current)return true;
    if(!resolved){
      if(hadHover)onError("No part of the picture was found there. Drop the material on the part itself.",FAILED);
      return !!hadHover;
    }
    const {target,levels,level,object,inside}=resolved;
    /* Keep the exact levels (part numbers repeat across precise maps). Only Apply may upload the carried material. */
    const preview=typeof material==="string"?{texture:assetThumbUrl(workspaceId,material)}:carry.current;
    const prepared=maskPreparation(context,target.assetId,levels[level].map);
    setProposal({dropY,prepared,file:material instanceof File?material:undefined,target:target.id,assetId:target.assetId,preview,levels,level,object,inside,apply:({map,part}:Level,initialMask:string|undefined,maskReady:Promise<string>,whole:boolean)=>{
      queue(target,initialMask,async source=>{
        const [mask,asset]=await Promise.all([maskReady,typeof material==="string"?material:typeof material==="function"?material():uploadAsset(call,workspaceId,projectId,material,{intermediate:true}).then(uploaded=>uploaded.id)]);
        return {prepared:await prepareDrop(context,source,map,part,asset,{whole,prepared}),mask,material:asset};
      },1);
    }});
    return true;
  }

  /** Drop a colour swatch onto a SAM part: instant 60 fps OKLab chromatic transfer (zero GPU run). */
  async function releaseColor(colorHex:string):Promise<boolean>{
    const hadHover=canColor&&hoverRef.current&&targetOf(hoverRef.current.target);
    if(!hadHover)return false;
    const dropY=hoverRef.current?.v??.5;
    const ticket=++generation.current;
    const resolved=await resolveDroppedPart();
    if(ticket!==generation.current)return true;
    if(!resolved){
      onError("No part of the picture was found there. Drop the swatch on the part itself.","The colour was not applied");
      return true;
    }
    const {target,levels,level,object}=resolved;
    const prepared=maskPreparation(context,target.assetId,levels[level].map);
    setProposal({dropY,prepared,target:target.id,assetId:target.assetId,preview:{color:colorHex},levels,level,object,kind:"swatch",apply:({map,part}:Level,initialMask:string|undefined)=>void (async()=>{
      const id=crypto.randomUUID(),lockedSpot=nextDropSpot(target.id,{w:target.w,h:target.h});
      setPending(prev=>[...prev,{id,target:target.id,mask:initialMask,ghost:true,spot:lockedSpot,stage:{kind:"applying",since:Date.now()}}]);
      try{
        const assetId=await applySwatchToPart(context,target.assetId,map,part,colorHex,prepared);
        inherit(assetId,target.assetId);
        const runId=`swatch-${assetId}`;
        change(b=>{
          const withSpot=lockedSpot&&!b.spots?.[runId]?{...b,spots:{...b.spots,[runId]:{x:lockedSpot.x,y:lockedSpot.y}}}:b;
          return placeResults(withSpot,[{runId,blockId:target.id,assetId,kind:"image",aspect:target.w/Math.max(1,target.h),size:lockedSpot?{w:lockedSpot.w,h:lockedSpot.h}:{w:target.w,h:target.h},name:`${colorHex} on part`}]);
        });
      }catch(e){onError((e as Error).message,"The colour was not applied");}
      finally{setPending(prev=>prev.filter(p=>p.id!==id));}
    })()});
    return true;
  }

  /** The drop that made a picture, with the picture it was dropped on. */
  function dropOf(result:MediaItem){
    if(!board||!result.runId)return undefined;
    for(const item of board.items)if(isMedia(item)&&item.drops?.[result.runId])return {owner:item,record:item.drops[result.runId]};
    return undefined;
  }

  /* A waiting drop: Enter applies it, Escape cancels it, Tab and Shift+Tab widen and narrow it, another carry replaces it. */
  useEffect(()=>{
    const file=proposal?.file;
    if(!file)return;
    const texture=URL.createObjectURL(file);
    setProposal(p=>p?.file===file?{...p,preview:{texture}}:p);
    return()=>URL.revokeObjectURL(texture);
  },[proposal?.file]);
  // Only a stable proposal merits a full mask. Rapid Tab steps collapse to the last one.
  useEffect(()=>{
    if(!proposal)return;
    const {map,part}=proposal.levels[proposal.level];
    if(proposal.kind!=="swatch"&&!usesExactMask(context,isBackdropPart(map,part)))return;
    const timer=setTimeout(()=>{
      if(proposal.preview?.color)void proposal.prepared.colorFile(part,proposal.preview.color,map);
      else void proposal.prepared.prepare(part,map);
    },24);
    return()=>clearTimeout(timer);
  },[proposal,context]);
  const chosen=proposal?.levels[proposal.level];
  const confirmedMask=usePartPreview(chosen?.key,chosen?.map,chosen?.part);
  const dismiss=()=>{proposal?.prepared.cancel();setProposal(null);};
  const apply=()=>{if(!proposal)return;const p=proposal,picked=p.levels[p.level],initialMask=confirmedMask;
    if(p.kind!=="swatch"&&!dropRoute("edit",ready,workers)){setProposal(null);onError("No material edit workflow is ready on a worker.",FAILED,apply);return;}
    if(targetOf(p.target)?.assetId!==p.assetId){setProposal(null);onError("The picture changed. Drop again to select a part.",FAILED);return;}
    setProposal(null);
    p.apply(picked,initialMask,partMaskReady(picked.key,picked.map,picked.part),p.level===p.object||isWholeLevel(p.levels.length,p.level,p.inside));};
  const widen=(level:number)=>setProposal(p=>p&&{...p,level:Math.max(0,Math.min(level,p.levels.length-1))});
  useEffect(()=>{
    if(!proposal)return;
    const key=(event:KeyboardEvent)=>{if(hidden?.())return;if(event.key==="Enter"){event.preventDefault();apply();}else if(event.key==="Escape"){event.preventDefault();dismiss();}
      else if(event.key==="Tab"){event.preventDefault();widen(proposal.level+(event.shiftKey?-1:1));}};
    window.addEventListener("keydown",key,true);return()=>window.removeEventListener("keydown",key,true);
  },[proposal]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{if(hover)dismiss();},[!!hover]); // eslint-disable-line react-hooks/exhaustive-deps

  /** What lies over a picture's frame: the lit part (or "Finding the parts"), the drop waiting for Apply, and every part
   *  waiting for its result. */
  function overlayFor(item:MediaItem):ReactNode{
    if(item.kind!=="image")return null;
    /* A drop with its own placeholder glitters there, on the copy of this picture; the others glitter here. */
    const waiting=pending.filter(p=>p.target===item.id&&!p.ghost).map(p=><WorkbenchMaskOverlay key={p.id} mask={p.mask} photo={assetUrl(workspaceId,item.assetId)} pending stage={{text:dropStageText(p.stage),onCancel:()=>stop(p.id)}}/>);
    if(proposal?.target===item.id){
      const names=levelNames(proposal.levels.length,proposal.object);
      const isSwatch=proposal.kind==="swatch";
      waiting.push(<WorkbenchMaskOverlay key="ask" at={{x:.5,y:proposal.dropY}} mask={confirmedMask} preview={proposal.preview} dim label={isSwatch?"Recolour this part?":"Apply the material here?"}
        actions={<>{names.length>1&&<SegmentedTabs quiet label="Size of the part" value={String(proposal.level)} items={names.map((name,i)=>({id:String(i),label:name}))} onChange={id=>widen(Number(id))}/>}
          <Button variant="secondary" onClick={dismiss}>Cancel</Button><Button variant="accent" glitter="auto" onClick={apply}>{isSwatch?"Apply (instant)":"Apply"}</Button></>}/>);
    }
    if(hover?.target!==item.id){
      if(waiting.length)return waiting;
      return analyzing[item.assetId]?<WorkbenchMaskOverlay key="analyzing" pending stage={{text:"Analyzing image"}}/>:null;
    }
    const at={x:hover.u,y:hover.v},read=reading.current.peek(item.assetId),now=picked;
    const part=now?.list[now.level];
    const readyMask=hoverMask;
    const lit=now&&part!==undefined&&readyMask?<WorkbenchMaskOverlay key="lit" mask={readyMask} preview={carry.current} at={carry.current?{x:.5,y:.92}:at} label={carry.current?"Preview · Drop on this part":"Drop on this part"}/>
      :initialMask?<WorkbenchMaskOverlay key="initial" mask={initialMask} preview={carry.current} at={carry.current?{x:.5,y:.92}:at} label="Preview · Checking edges"/>
      :read?.state==="ready"&&!(now&&part!==undefined)?<WorkbenchMaskOverlay key="lit" at={at} label="No part here" fill={false}/>
      :<WorkbenchMaskOverlay key="analyzing" pending stage={{text:"Analyzing image"}}/>;
    return <>{waiting}{lit}</>;
  }
  return {can,canParts,canColor,hovering:!!hover,isHovering:()=>!!hoverRef.current,waiting:pending.filter(p=>p.ghost),stop,warm,prime,opening,approach,leavePicture,anticipate,prefetch,over,release,releaseColor,cancel:()=>{clearHoverRaf();hoverRef.current=null;hoverSnap.current=null;setHover(null);stopPoint();},overlayFor,dropOf};
}
