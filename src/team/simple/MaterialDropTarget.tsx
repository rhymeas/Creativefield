/** Material drop in the Simple chat: drag a material picture (a file, or a picture from the Library) over a
 *  result in the chat; the part under the pointer lights up (the picture's part map, then SAM's precise levels where the
 *  pointer rests) and letting go changes only that part. The edit is filed under the chat, so it is the next turn.
 *  The same code as the canvas's material drop (canvas/material-drop.ts); here without Tab levels (the smallest part).
 *  The edit is stitched back with the part's mask as a guide, like the canvas, before its turn shows (finishDrop). */
import {useEffect,useRef,useState,type DragEvent,type ReactNode} from "react";
import {BoundedCache} from "../../bounded-cache";
import {WorkbenchMaskOverlay} from "../../ds";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {assetThumbUrl,assetUrl,type Call,type Worker} from "../api";
import {bakedPartIndexAt,hasSubPartAt} from "../../image/part-bake";
import {firstLevel,firstLevelNow} from "../../image/part-edges";
import {uploadAsset} from "../canvas/boards-api";
import {askAgainLater,bakeParts,bakedPartsOf,dropRoute,partMaskReady,partMaskUrl,partsAt,prepareDrop,readParts,readPoint,restingAt,sendDrop,type DropContext,type PartMap,type PointerSpot} from "../canvas/material-drop";
import {hoverLevels,isWholeLevel} from "../canvas/useMaterialDrop";
import {finishDrop} from "../canvas/drop-resume";

const reads=new BoundedCache<string,Promise<PartMap|undefined>>(8);
const assetOf=(event:DragEvent)=>{try{const data=JSON.parse(event.dataTransfer.getData("application/json")||"null");return data?.type==="asset"&&typeof data.value==="string"?data.value as string:undefined;}catch{return undefined;}};

export function MaterialDropTarget({assetId,children,call,workspaceId,projectId,threadId,ready,workers,onSent,onStitching,onError}:{
  assetId:string;children:ReactNode;call:Call;workspaceId:string;projectId:string;threadId:string;ready:readonly CapabilityManifestV2[];workers:Worker[];
  onSent:()=>void;/** The drop's run is being stitched (true) or done (false): its turn stays hidden until then, the raw frame never shows. */onStitching:(runId:string,stitching:boolean)=>void;onError:(message:string)=>void;
}){
  const context:DropContext={call,workspaceId,projectId,threadId,ready,workers};
  const can=!!dropRoute("parts",ready,workers)&&!!dropRoute("edit",ready,workers);
  const [hover,setHover]=useState<{u:number;v:number;map?:PartMap;point?:PartMap}|null>(null),[busy,setBusy]=useState<string|null>(null);
  /* A picture's edges arrive once (part-edges.ts): the lit part is worked out again then. */
  const [,setEdgesRead]=useState(0);
  const timer=useRef<ReturnType<typeof setTimeout>>(),box=useRef<HTMLDivElement>(null),asked=useRef<PointerSpot|null>(null);
  const lit=useRef<string>();
  useEffect(()=>()=>{clearTimeout(timer.current);asked.current=null;lit.current=undefined;},[assetId,workspaceId,can]);
  if(!can)return <>{children}</>;
  const read=()=>{
    const key=workspaceId+"/"+assetId;
    const existing=reads.get(key);
    if(existing)return existing;
    const made=readParts(context,assetId).then(map=>{
      if(map?.count)void bakeParts(workspaceId,assetId,map).then(()=>setEdgesRead(n=>n+1),()=>{});
      return map;
    }).catch(()=>undefined);
    reads.set(key,made);
    // Drag-over fires every few milliseconds. Match Canvas's cooldown before a failed read retries.
    void made.then(map=>{
      if(!map)setTimeout(()=>{if(reads.get(key)===made)reads.delete(key);},20_000);
    });
    return made;
  };
  const at=(event:DragEvent)=>{const r=box.current!.getBoundingClientRect();return {u:(event.clientX-r.left)/r.width,v:(event.clientY-r.top)/r.height};};
  const over=(event:DragEvent)=>{
    if(!event.dataTransfer.types.includes("Files")&&!event.dataTransfer.types.includes("application/json"))return;
    event.preventDefault();const {u,v}=at(event);
    setHover(h=>({...h,u,v,point:h?.point&&partsAt(h.point,u,v,0).includes(0)?h.point:undefined}));
    void read().then(map=>setHover(h=>h&&{...h,map}));
    if(hover?.map&&hasSubPartAt(hover.map,u,v))return;
    /* Resting (dragover repeats about every 50 ms): keep the question already asked and its answer. */
    if(restingAt(asked.current,{target:assetId,u,v}))return;
    const spot={target:assetId,u,v};clearTimeout(timer.current);asked.current=spot;
    timer.current=setTimeout(()=>void readPoint(context,assetId,u,v).then(point=>{
      if(asked.current!==spot)return;
      if(!point){askAgainLater(asked,spot);return;}
      if(point.count)setHover(h=>h&&{...h,point});
    }),35);
  };
  const drop=async(event:DragEvent)=>{
    event.preventDefault();clearTimeout(timer.current);asked.current=null;
    const {u,v}=at(event),file=[...event.dataTransfer.files].find(f=>f.type.startsWith("image/")),given=assetOf(event),h=hover;setHover(null);
    if(!file&&!given)return;
    const map=h?.point&&partsAt(h.point,u,v,0).includes(0)?h.point:await read(),list=hoverLevels(map?partsAt(map,u,v):[]);
    /* The first real part under the point, as on the canvas (part-level.ts): a blob cut out of a plain surface is skipped. */
    const level=map&&list.length?await firstLevel(assetThumbUrl(workspaceId,assetId),map,list):0,part=list[level];
    if(!map||part===undefined){onError("No part of the picture was found there. Drop the material on the part itself.");return;}
    /* The part glitters while the drop is made (the canvas's placeholder). */
    setBusy(await partMaskReady(`${assetId}@drop`,map,part));
    let runId:string|undefined;
    try{
      /* A saved material is used where it is (a library picture of any project: server/library-assets.ts), never copied. */
      const material=given??(await uploadAsset(call,workspaceId,projectId,file!)).id;
      const prepared=await prepareDrop(context,assetId,map,part,material,{whole:isWholeLevel(list.length,level)});
      const run=await sendDrop(context,{sourceAssetId:assetId,prepared,materialAssetId:material,scale:1});
      runId=run.id;onStitching(run.id,true);onSent();
      await finishDrop(context,assetId,prepared,run);
    }catch(error){onError((error as Error).message);}finally{setBusy(null);if(runId)onStitching(runId,false);onSent();}
  };
  const map=hover?.point&&partsAt(hover.point,hover.u,hover.v,0).includes(0)?hover.point:hover?.map,list=hover&&map?hoverLevels(partsAt(map,hover.u,hover.v)):[];
  /* Lit masks are pre-baked once per picture for < 0.1 ms lookup; the last one stays lit until the next arrives. */
  const baked=bakedPartsOf(assetId);
  const bakedPart=hover&&hover.map&&!hover.point&&baked?bakedPartIndexAt(hover.map,baked,hover.u,hover.v):undefined;
  const part=bakedPart??(map&&list.length?list[firstLevelNow(assetThumbUrl(workspaceId,assetId),map,list,()=>setEdgesRead(n=>n+1))??0]:undefined);
  const maskSrc=bakedPart!==undefined&&hover?.map
    ?(lit.current=baked!.masks[bakedPart]??partMaskUrl(assetId,hover.map,bakedPart,()=>setEdgesRead(n=>n+1))??lit.current)
    :(hover&&map&&part!==undefined?(lit.current=partMaskUrl(`${assetId}@${hover.point===map?`${hover.u.toFixed(3)},${hover.v.toFixed(3)}`:"grid"}`,map,part,()=>setEdgesRead(n=>n+1))??lit.current):undefined);
  return <div ref={box} className="cf-simple__drop" onDragOver={over} onDragLeave={event=>{if(!box.current?.contains(event.relatedTarget as Node)){clearTimeout(timer.current);setHover(null);asked.current=null;}}} onDrop={event=>void drop(event)}>
    {children}
    {hover&&(map&&part!==undefined?<WorkbenchMaskOverlay mask={lit.current=maskSrc??lit.current} at={{x:hover.u,y:hover.v}} label="Drop on this part"/>
      :<WorkbenchMaskOverlay pending stage={{text:"Analyzing image"}}/>)}
    {busy&&<WorkbenchMaskOverlay mask={busy} photo={assetUrl(workspaceId,assetId)} pending/>}
  </div>;
}
