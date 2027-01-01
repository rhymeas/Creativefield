/** Material drop in the Simple chat: drag a material picture (a file, or a picture from the Library) over a
 *  result in the chat; the part under the pointer lights up (the picture's part map, then SAM's precise levels where the
 *  pointer rests) and letting go changes only that part. The edit is filed under the chat, so it is the next turn.
 *  The same code as the canvas's material drop (canvas/material-drop.ts); here without Tab levels (the smallest part).
 *  The edit is stitched back with the part's mask as a guide, like the canvas, before its turn shows (finishDrop). */
import {useEffect,useRef,useState,type DragEvent,type ReactNode} from "react";
import {PartReads} from "../canvas/part-reads";
import {WorkbenchMaskOverlay} from "../../ds";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {assetThumbUrl,assetUrl,type Call,type Worker} from "../api";
import {bakedPartIndexAt,resolvedAt} from "../../image/part-bake";
import {firstLevelNow} from "../../image/part-edges";
import {uploadAsset} from "../canvas/boards-api";
import {askAgainLater,bakeParts,bakedPartsOf,dropRoute,partMaskReady,partsAt,readParts,readPoint,restingAt,type DropContext,type PartMap,type PointerSpot} from "../canvas/material-drop";
import {dropMaterialAt,dropPartAt,NO_PART_THERE} from "../canvas/drop-at";
import {useInitialPreview,useHoverPreview} from "../canvas/part-preview";
import {dragPreview} from "../../image/drop-preview";
import {predictPhoto} from "../../image/part-photo-read";
import {openPartGrid} from "../../image/editor/part-select";
import {hoverLevels,insideLarger,isWholeLevel} from "../canvas/useMaterialDrop";

const reads=new PartReads();
const assetOf=(event:DragEvent)=>{try{const data=JSON.parse(event.dataTransfer.getData("application/json")||"null");return data?.type==="asset"&&typeof data.value==="string"?data.value as string:undefined;}catch{return undefined;}};

export function MaterialDropTarget({assetId,children,call,workspaceId,projectId,threadId,ready,workers,onSent,onStitching,onError}:{
  assetId:string;children:ReactNode;call:Call;workspaceId:string;projectId:string;threadId:string;ready:readonly CapabilityManifestV2[];workers:Worker[];
  onSent:()=>void;/** The drop's run is being stitched (true) or done (false): its turn stays hidden until then, the raw frame never shows. */onStitching:(runId:string,stitching:boolean)=>void;onError:(message:string)=>void;
}){
  const context:DropContext={call,workspaceId,projectId,threadId,ready,workers};
  const partWorker=dropRoute("parts",ready,workers)?.workerId;
  const canProbe=!!partWorker;
  const can=(canProbe||typeof OffscreenCanvas!=="undefined")&&!!dropRoute("edit",ready,workers);
  const [hover,setHover]=useState<{u:number;v:number;map?:PartMap;point?:PartMap}|null>(null),[busy,setBusy]=useState<string|null>(null);
  /* A picture's edges arrive once (part-edges.ts): the lit part is worked out again then. */
  const [,setEdgesRead]=useState(0);
  const timer=useRef<ReturnType<typeof setTimeout>>(),box=useRef<HTMLDivElement>(null),asked=useRef<PointerSpot|null>(null);
  const request=useRef<AbortController>();
  const stopPoint=()=>{
    clearTimeout(timer.current);asked.current=null;
    request.current?.abort();request.current=undefined;
  };
  const prediction=useRef<()=>void>();
  const leave=()=>{prediction.current?.();prediction.current=undefined;};
  useEffect(()=>{setHover(null);return ()=>{stopPoint();leave();};},[assetId,workspaceId,can]);
  const read=()=>{
    const key=workspaceId+"/"+assetId;
    const existing=reads.get(key);
    if(existing)return existing;
    const made=readParts(context,assetId).then(map=>{
      if(map?.count&&reads.peek(key)?.job===made)void bakeParts(workspaceId,assetId,map).then(()=>setEdgesRead(n=>n+1),()=>{});
      return map;
    }).catch(()=>undefined);
    reads.set(key,made);
    // Drag-over fires every few milliseconds. Match Canvas's cooldown before a failed read retries.
    void made.then(map=>{
      if(!map)setTimeout(()=>reads.delete(key,made),20_000);
    });
    return made;
  };
  const at=(event:DragEvent)=>{const r=box.current!.getBoundingClientRect();return {u:(event.clientX-r.left)/r.width,v:(event.clientY-r.top)/r.height};};
  const over=(event:DragEvent)=>{
    if(!event.dataTransfer.types.includes("Files")&&!event.dataTransfer.types.includes("application/json"))return;
    event.preventDefault();const {u,v}=at(event);
    setHover(h=>({...h,u,v,point:h?.point&&partsAt(h.point,u,v,0).includes(0)?h.point:undefined}));
    const pending=read();
    void pending.then(map=>{
      if(reads.peek(workspaceId+"/"+assetId)?.job!==pending)return;
      setHover(h=>h&&h.map!==map?{...h,map}:h);
    });
    if(!canProbe||hover?.map&&resolvedAt(hover.map,u,v)||hover?.point&&partsAt(hover.point,u,v,0).includes(0)){stopPoint();return;}
    /* Resting (dragover repeats about every 50 ms): keep the question already asked and its answer. */
    if(restingAt(asked.current,{target:assetId,u,v}))return;
    const spot={target:assetId,u,v};stopPoint();asked.current=spot;
    timer.current=setTimeout(()=>{
      const map=reads.peek(workspaceId+"/"+assetId)?.map;
      if(map&&resolvedAt(map,u,v)){stopPoint();return;}
      request.current=new AbortController();
      void readPoint(context,assetId,u,v,fetch,request.current.signal).then(point=>{
      if(asked.current!==spot)return;
      if(!point){askAgainLater(asked,spot);return;}
      if(point.count)setHover(h=>h&&{...h,point});
      }).catch(()=>{if(asked.current===spot)askAgainLater(asked,spot);});
    },35);
  };
  const drop=async(event:DragEvent)=>{
    event.preventDefault();stopPoint();
    const {u,v}=at(event),file=[...event.dataTransfer.files].find(f=>f.type.startsWith("image/")),given=assetOf(event),h=hover;setHover(null);
    if(!file&&!given)return;
    /* The same drop as FotoField's (canvas/drop-at.ts): the first real part under the point, its names, the edit, the paste. */
    const index=part===undefined?-1:list.indexOf(part);
    const picked=map&&part!==undefined&&index>=0&&partsAt(map,u,v).includes(part)
      ?{map,part,whole:isWholeLevel(partsAt(map,u,v).length,index,insideLarger(h?.map,map.areas[part],u,v))}
      :await dropPartAt(context,assetId,u,v,h?.point??(await read()));
    if(!picked){onError(NO_PART_THERE);return;}
    const {map:chosen,part:selection}=picked;
    /* The part glitters while the drop is made (the canvas's placeholder). */
    let runId:string|undefined;
    try{
      setBusy(await partMaskReady(assetId,chosen,selection));
      /* A saved material is used where it is (a library picture of any project: server/library-assets.ts), never copied. */
      await dropMaterialAt(context,{assetId,map:chosen,part:selection,whole:picked.whole,material:async()=>given??(await uploadAsset(call,workspaceId,projectId,file!)).id,
        onRun:run=>{runId=run.id;onStitching(run.id,true);onSent();}});
    }catch(error){onError((error as Error).message);}finally{setBusy(null);if(runId)onStitching(runId,false);onSent();}
  };
  const map=hover?.point&&partsAt(hover.point,hover.u,hover.v,0).includes(0)?hover.point:hover?.map,list=hover&&map?hoverLevels(partsAt(map,hover.u,hover.v)):[];
  // Never borrow an adjacent part while the new mask loads.
  const baked=bakedPartsOf(assetId,map);
  const bakedPart=hover&&hover.map&&!hover.point&&baked?bakedPartIndexAt(hover.map,baked,hover.u,hover.v):undefined;
  const part=bakedPart??(map&&list.length?list[firstLevelNow(assetThumbUrl(workspaceId,assetId),map,list,()=>setEdgesRead(n=>n+1))??0]:undefined);
  const maskSrc=useHoverPreview(assetId,map,part);
  const initialMask=useInitialPreview({workspaceId,projectId,workerId:partWorker??""},
    can&&hover&&!map?assetId:undefined,hover);
  if(!can)return <>{children}</>;
  const approach=()=>{
    leave();
    prediction.current=predictPhoto(assetUrl(workspaceId,assetId),undefined,()=>{
      if(partWorker)void openPartGrid({workspaceId,projectId,workerId:partWorker},assetId);
    });
  };
  return <div ref={box} className="cf-simple__drop" onPointerEnter={approach} onPointerLeave={leave}
    onDragOver={over} onDragLeave={event=>{if(!box.current?.contains(event.relatedTarget as Node)){stopPoint();setHover(null);}}} onDrop={event=>void drop(event)}>
    {children}
    {hover&&(maskSrc?<WorkbenchMaskOverlay mask={maskSrc} preview={dragPreview()} at={dragPreview()?{x:.5,y:.92}:{x:hover.u,y:hover.v}} label={dragPreview()?"Preview · Drop on this part":"Drop on this part"}/>
      :initialMask?<WorkbenchMaskOverlay mask={initialMask} preview={dragPreview()} at={{x:.5,y:.92}} label="Preview · Checking edges"/>
      :<WorkbenchMaskOverlay pending stage={{text:"Analyzing image"}}/>)}
    {busy&&<WorkbenchMaskOverlay mask={busy} photo={assetUrl(workspaceId,assetId)} pending/>}
  </div>;
}
