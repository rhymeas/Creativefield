/** Runs that start from a picture or finish over several runs:
 *  - Quick actions and the Smart Dropper send one run from a picture; its result lands right of that picture.
 *  - Continue video grabs the clip's last frame, animates on from it, then joins both clips.
 *  - Key frames with 3-4 pictures send one clip per pair, then join them in order.
 *  Joins follow the block's `chain`: each step is a normal run of the two-clip join, sent once both clips exist and
 *  keyed by block and step, so a repeat never makes a second run. */
import {useCallback,useEffect,useRef} from "react";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {assetUrl,postRun,type Call,type Run,type Worker} from "../api";
import {composerReadyWorker} from "../state";
import {isBlock,isMedia,itemById,placeResults,updateItem,type BlockItem,type Board,type MediaItem} from "./board";
import {blockModel,joinModel,joinRunBody,nextJoin,pictureRunBodies,pictureTask,type PictureAction,type RunScope} from "./blocks";
import {uploadAsset} from "./boards-api";

type Manifest=CapabilityManifestV2;

/** The last frame of a clip as a PNG file (Continue starts there). */
/** One frame of a clip as a PNG: at `seconds`, or the last frame when it is left out (Continue). */
export async function frameAt(src:string,seconds?:number,name="frame.png"):Promise<File>{
  const video=document.createElement("video");video.muted=true;video.preload="auto";video.crossOrigin="anonymous";video.src=src;
  await new Promise<void>((resolve,reject)=>{video.onloadeddata=()=>resolve();video.onerror=()=>reject(new Error("The clip could not be read."));});
  video.currentTime=Math.min(Math.max(0,video.duration-0.04),seconds??Infinity);
  await new Promise<void>(resolve=>{video.onseeked=()=>resolve();});
  const canvas=document.createElement("canvas");canvas.width=video.videoWidth;canvas.height=video.videoHeight;
  canvas.getContext("2d")!.drawImage(video,0,0);
  const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/png"));
  if(!blob)throw new Error("A frame of the clip could not be saved.");
  return new File([blob],name,{type:"image/png"});
}
export const lastFrame=(src:string)=>frameAt(src,undefined,"last-frame.png");
/** A clip's length in seconds (0 when it cannot be read). */
export const clipSeconds=(src:string)=>new Promise<number>(resolve=>{
  const video=document.createElement("video");video.preload="metadata";video.onloadedmetadata=()=>resolve(video.duration||0);video.onerror=()=>resolve(0);video.src=src;
});
const clipSize=(src:string)=>new Promise<{width:number;height:number}>(resolve=>{
  const video=document.createElement("video");video.preload="metadata";video.onloadedmetadata=()=>resolve({width:video.videoWidth||1280,height:video.videoHeight||720});video.onerror=()=>resolve({width:1280,height:720});video.src=src;
});

export function useCanvasActions({board,change,runs,ready,catalogue,workers,call,workspaceId,projectId,boardId,onError}:{
  board:Board|undefined;change:(update:(board:Board)=>Board,record?:boolean)=>void;runs:Run[];ready:readonly Manifest[];catalogue:Manifest[];workers:Worker[];
  call:Call;workspaceId:string;projectId:string;boardId:string;onError:(message:string)=>void;
}){
  const scope=(workerId:string,key:string=crypto.randomUUID()):RunScope=>({projectId,workerId,idempotencyKey:key,threadId:boardId,seed:Math.floor(Math.random()*2147483647)});
  /** The model a picture action would use here, or undefined (then the action is not shown: rule 26). */
  const pictureModel=useCallback((action:PictureAction,inputs:readonly MediaItem[])=>{
    const model=blockModel(pictureTask(action),ready,inputs);
    return model&&composerReadyWorker(model,workers)?model:undefined;
  },[ready,workers]);

  /** The runs it sent (their results land beside the owner); none when no model or a send failed. */
  async function runPicture(action:PictureAction,owner:MediaItem,inputs:readonly MediaItem[],label:string,extra?:Record<string,string|number|boolean>):Promise<Run[]>{
    const model=pictureModel(action,inputs);if(!model)return [];
    const sent:Run[]=[];
    try{
      for(const body of pictureRunBodies(action,inputs,model,scope(composerReadyWorker(model,workers)),extra))sent.push(await postRun(call,workspaceId,body));
      const made=sent.map(run=>run.id);
      change(b=>{const current=itemById(b,owner.id);return isMedia(current)?updateItem<MediaItem>(b,owner.id,{runs:[...current.runs??[],...made],labels:{...current.labels,...Object.fromEntries(made.map(id=>[id,label]))}}):b;},false);
    }catch(e){onError((e as Error).message);}
    return sent;
  }

  /** Continue: the clip's last frame, uploaded, becomes the start picture of the block's own clip model. */
  async function continueFrame(video:MediaItem):Promise<MediaItem>{
    const file=await lastFrame(assetUrl(workspaceId,video.assetId)),asset=await uploadAsset(call,workspaceId,projectId,file);
    return {id:`frame-${asset.id}`,kind:"image",assetId:asset.id,x:0,y:0,w:1,h:1};
  }
  /** A 3D card as a picture: rendered from its saved camera (front when never turned), with its own texture, uploaded. */
  async function cardPicture(card:MediaItem):Promise<string>{
    const {renderOrbitViews}=await import("../../image/orbit-render");
    const [render]=await renderOrbitViews(assetUrl(workspaceId,card.assetId),[{id:"card",azimuth:card.camera?.azimuth??0,elevation:card.camera?.elevation??0}],1024);
    try{return (await uploadAsset(call,workspaceId,projectId,new File([render.blob],"3d-view.png",{type:"image/png"}))).id;}finally{URL.revokeObjectURL(render.url);}
  }
  /** Save frame to canvas: the clip's frame where it stands, as a picture right of the clip. */
  async function saveFrame(clip:MediaItem,seconds:number){
    try{
      const file=await frameAt(assetUrl(workspaceId,clip.assetId),seconds,"frame.png"),asset=await uploadAsset(call,workspaceId,projectId,file);
      const size=await clipSize(assetUrl(workspaceId,clip.assetId));
      change(b=>placeResults(b,[{runId:`frame-${asset.id}`,blockId:clip.id,assetId:asset.id,kind:"image",aspect:size.width/size.height,name:`Frame ${seconds.toFixed(1)} s`}]));
    }catch(e){onError((e as Error).message);}
  }
  /** After a block's clips are sent: remember what to join (Continue joins the source clip first). */
  function startChain(block:BlockItem,parts:string[],labels:Record<string,string>={}){
    if(parts.length<2)return;
    change(b=>{const current=itemById(b,block.id);return isBlock(current)?updateItem<BlockItem>(b,block.id,{chain:{parts,steps:[]},labels:{...current.labels,...labels}}):b;},false);
  }

  /* Joins: whenever runs finish, send each chain's next step once. */
  const sending=useRef(new Set<string>());
  useEffect(()=>{
    if(!board)return;
    const join=joinModel(ready),workerId=join?composerReadyWorker(join,workers):"";
    if(!join||!workerId)return;
    const output=(part:string)=>part.startsWith("asset:")?part.slice(6):runs.find(run=>run.id===part&&run.state==="succeeded")?.output_ids[0];
    for(const item of board.items){
      if(!isBlock(item)||!item.chain)continue;
      const next=nextJoin(item.chain,output),key=`join-${item.id}-${item.chain.steps.length}`;
      if(!next||sending.current.has(key))continue;
      sending.current.add(key);
      void (async()=>{
        try{
          const size=await clipSize(assetUrl(workspaceId,next.first));
          const run=await postRun(call,workspaceId,joinRunBody(join,catalogue,next.first,next.second,size,{...scope(workerId,key)}));
          const last=next.index===item.chain!.parts.length-2;
          change(b=>{const current=itemById(b,item.id);if(!isBlock(current)||!current.chain||current.chain.steps.length!==next.index)return b;
            return updateItem<BlockItem>(b,item.id,{runs:[...current.runs,run.id],chain:{...current.chain,steps:[...current.chain.steps,run.id]},labels:{...current.labels,[run.id]:last?"Joined":"Joined so far"}});},false);
        }catch(e){sending.current.delete(key);onError((e as Error).message);}
      })();
    }
  },[board,runs]); // eslint-disable-line react-hooks/exhaustive-deps

  return {pictureModel,runPicture,continueFrame,cardPicture,saveFrame,startChain,canJoin:!!joinModel(ready)};
}
