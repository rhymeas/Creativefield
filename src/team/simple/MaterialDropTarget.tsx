/** Material drop in the Simple chat: drag a material picture (a file, or a picture from the Library) over a
 *  result in the chat; the part under the pointer lights up (the picture's part map, then SAM's precise levels where the
 *  pointer rests) and letting go changes only that part. The edit is filed under the chat, so it is the next turn.
 *  The same code as the canvas's material drop (canvas/material-drop.ts); here without Tab levels (the smallest part). */
import {useRef,useState,type DragEvent,type ReactNode} from "react";
import {WorkbenchMaskOverlay} from "../../ds";
import type {CapabilityManifestV2} from "../../capabilities/types";
import type {Call,Worker} from "../api";
import {uploadAsset} from "../canvas/boards-api";
import {dropRoute,partMaskUrl,partsAt,prepareDrop,readParts,readPoint,restingAt,sendDrop,type DropContext,type PartMap,type PointerSpot} from "../canvas/material-drop";

const reads=new Map<string,Promise<PartMap|undefined>>();
const assetOf=(event:DragEvent)=>{try{const data=JSON.parse(event.dataTransfer.getData("application/json")||"null");return data?.type==="asset"&&typeof data.value==="string"?data.value as string:undefined;}catch{return undefined;}};

export function MaterialDropTarget({assetId,children,call,workspaceId,projectId,threadId,ready,workers,onSent,onError}:{
  assetId:string;children:ReactNode;call:Call;workspaceId:string;projectId:string;threadId:string;ready:readonly CapabilityManifestV2[];workers:Worker[];
  onSent:()=>void;onError:(message:string)=>void;
}){
  const context:DropContext={call,workspaceId,projectId,threadId,ready,workers};
  const can=!!dropRoute("parts",ready,workers)&&!!dropRoute("edit",ready,workers);
  const [hover,setHover]=useState<{u:number;v:number;map?:PartMap;point?:PartMap}|null>(null),[busy,setBusy]=useState(false);
  const timer=useRef<ReturnType<typeof setTimeout>>(),box=useRef<HTMLDivElement>(null),asked=useRef<PointerSpot|null>(null);
  if(!can)return <>{children}</>;
  const read=()=>{let made=reads.get(assetId);if(!made){made=readParts(context,assetId).catch(()=>undefined);reads.set(assetId,made);}return made;};
  const at=(event:DragEvent)=>{const r=box.current!.getBoundingClientRect();return {u:(event.clientX-r.left)/r.width,v:(event.clientY-r.top)/r.height};};
  const over=(event:DragEvent)=>{
    if(!event.dataTransfer.types.includes("Files")&&!event.dataTransfer.types.includes("application/json"))return;
    event.preventDefault();const {u,v}=at(event);
    setHover(h=>({...h,u,v,point:h?.point&&partsAt(h.point,u,v,0).includes(0)?h.point:undefined}));
    void read().then(map=>setHover(h=>h&&{...h,map}));
    /* Resting (dragover repeats about every 50 ms): keep the question already asked and its answer. */
    if(restingAt(asked.current,{target:assetId,u,v}))return;
    clearTimeout(timer.current);asked.current={target:assetId,u,v};
    timer.current=setTimeout(()=>void readPoint(context,assetId,u,v).then(point=>{if(point?.count)setHover(h=>h&&{...h,point});}),70);
  };
  const drop=async(event:DragEvent)=>{
    event.preventDefault();clearTimeout(timer.current);asked.current=null;
    const {u,v}=at(event),file=[...event.dataTransfer.files].find(f=>f.type.startsWith("image/")),given=assetOf(event),h=hover;setHover(null);
    if(!file&&!given)return;
    const map=h?.point&&partsAt(h.point,u,v,0).includes(0)?h.point:await read(),part=map?partsAt(map,u,v)[0]:undefined;
    if(!map||part===undefined){onError("No part of the picture was found there. Drop the material on the part itself.");return;}
    setBusy(true);
    try{
      /* A saved material is used where it is (a library picture of any project: server/library-assets.ts), never copied. */
      const material=given??(await uploadAsset(call,workspaceId,projectId,file!)).id;
      await sendDrop(context,{sourceAssetId:assetId,prepared:await prepareDrop(context,assetId,map,part,material),materialAssetId:material,scale:1});
      onSent();
    }catch(error){onError((error as Error).message);}finally{setBusy(false);}
  };
  const map=hover?.point&&partsAt(hover.point,hover.u,hover.v,0).includes(0)?hover.point:hover?.map,part=hover&&map?partsAt(map,hover.u,hover.v)[0]:undefined;
  return <div ref={box} className="cf-simple__drop" onDragOver={over} onDragLeave={event=>{if(!box.current?.contains(event.relatedTarget as Node)){setHover(null);asked.current=null;}}} onDrop={event=>void drop(event)}>
    {children}
    {hover&&(map&&part!==undefined?<WorkbenchMaskOverlay mask={partMaskUrl(`${assetId}@${hover.point===map?`${hover.u.toFixed(3)},${hover.v.toFixed(3)}`:"grid"}`,map,part)} at={{x:hover.u,y:hover.v}} label="Drop on this part"/>
      :<WorkbenchMaskOverlay at={{x:hover.u,y:hover.v}} label="Finding the parts"/>)}
    {busy&&<WorkbenchMaskOverlay pending/>}
  </div>;
}
