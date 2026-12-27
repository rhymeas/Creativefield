/** Runs that start from a picture or finish over several runs:
 *  - Quick actions and the Smart Dropper send one run from a picture; its result lands right of that picture.
 *  - Continue video grabs the clip's last frame, animates on from it, then joins both clips.
 *  - Key frames with 3-4 pictures send one clip per pair, then join them in order.
 *  Joins follow the block's `chain`: each step is a normal run of the two-clip join, sent once both clips exist and
 *  keyed by block and step, so a repeat never makes a second run. */
import type {Say} from "./CanvasProblems";
import {canSplit,layerBlocks,layerRunner,readyBlockPacks,usesWordSearch,type LayerBlocks} from "../../image/layer-blocks";
import {takeCompare} from "../../image/layer-block-choice";
import {compareSplit} from "./decompose-compare";
import {conceptAsker} from "../../image/concepts-client";
import {quickEditor} from "../../image/quick-edit-client";
import {canvasToPngFile,decomposeImageToCanvases} from "../../image/layer-decompose-dom";
import {makeSeamlessTile} from "../../image/seamless-tile";
import {RUN_POLL_MS,awaitRun} from "../run-poll";
import {useCallback,useEffect,useRef} from "react";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {assetUrl,postRun,type Call,type Run,type Worker} from "../api";
import {composerReadyWorker} from "../state";
import {addRuns,forgetRun,isBlock,isMedia,itemById,placeResults,reserveRow,updateItem,type BlockItem,type Board,type MediaItem} from "./board";
import {blockModel,joinModel,joinRunBody,nextJoin,pictureRunBodies,pictureTask,type PictureAction,type RunScope} from "./blocks";
import {uploadAsset} from "./boards-api";
import {photoSheetFile} from "../../image/useSheetSource";
import {clipViews,viewTimes} from "./clip-views";
import {sendAll,stoppedAt,type Job} from "./send";
import type {BeginStarting} from "./starting";

type Manifest=CapabilityManifestV2;

/** The last frame of a clip as a PNG file (Continue starts there). */
/** One frame of a clip as a PNG: at `seconds`, or the last frame when it is left out (Continue). */
/** Where a clip stands now: its player on the board when it is drawn, else where it was last stopped, else its start. */
export const clipTime=(clip:Pick<MediaItem,"id"|"at">)=>document.querySelector<HTMLVideoElement>(`[data-item="${clip.id}"] video`)?.currentTime??clip.at??0;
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

export function useCanvasActions({board,change,runs,ready,catalogue,workers,call,workspaceId,projectId,boardId,onError,begin,canEdit=true}:{
  board:Board|undefined;change:(update:(board:Board)=>Board,record?:boolean)=>void;runs:Run[];ready:readonly Manifest[];catalogue:Manifest[];workers:Worker[];
  call:Call;workspaceId:string;projectId:string;boardId:string;onError:Say;/** A viewer's board sends nothing. */canEdit?:boolean;
  /** Shows placeholders beside the owner the moment an action is pressed (starting.ts). */begin?:BeginStarting;
}){
  const scope=(workerId:string,key:string=crypto.randomUUID()):RunScope=>({projectId,workerId,idempotencyKey:key,threadId:boardId,seed:Math.floor(Math.random()*2147483647)});
  /** The model a picture action would use here, or undefined (then the action is not shown: rule 26). */
  const pictureModel=useCallback((action:PictureAction,inputs:readonly MediaItem[])=>{
    const model=blockModel(pictureTask(action),ready,inputs);
    return model&&composerReadyWorker(model,workers)?model:undefined;
  },[ready,workers]);

  /** The runs it sent (their results land beside the owner). One turned down keeps those before it; Try again sends
   *  only `rest`. */
  async function runPicture(action:PictureAction,owner:MediaItem,inputs:readonly MediaItem[],label:string,extra?:Record<string,string|number|boolean>,finishInPlace=false,selected?:CapabilityManifestV2,rest?:Job<Run>[]):Promise<Run[]>{
    const model=selected??pictureModel(action,inputs);if(!model)return [];
    let sent:Run[]=[],end:(()=>void)|undefined;
    const land=()=>{
      if(!sent.length)return;
      const made=sent.map(run=>run.id);
      const finish=finishInPlace&&owner.runId&&made.length===1?{runId:made[0],draftRun:owner.runId,draftAsset:owner.assetId}:undefined;
      change(b=>{const current=itemById(b,owner.id);return isMedia(current)?updateItem<MediaItem>(b,owner.id,{
        runs:[...current.runs??[],...made],labels:{...current.labels,...Object.fromEntries(made.map(id=>[id,label]))},
        ...(finish?{finish}:{}),
      }):b;},false);
    };
    try{
      const worker= composerReadyWorker(model,workers);
      if(!worker)throw new Error("The selected model is no longer ready.");
      // Reopening the same draft in another tab must reuse its automatic finish.
      const automatic=finishInPlace&&selected?.manualUpscale?.restoration&&owner.runId;
      const context=automatic
        ?{...scope(worker,`restore-${automatic}-${owner.assetId}`),seed:parseInt(owner.assetId.slice(0,7),16)||1}
        :scope(worker);
      const jobs=rest??pictureRunBodies(action,inputs,model,context,extra).map(body=>()=>postRun(call,workspaceId,body));
      if(!finishInPlace)end=begin?.(owner.id,jobs.length,"image",action==="sheet"?16/9:owner.w/Math.max(1,owner.h));
      sent=await sendAll(jobs);
      land();
    }catch(e){
      const part=stoppedAt<Run>(e);
      if(part){sent=part.made;land();}
      onError((e as Error).message,`${label} did not start`,()=>runPicture(action,owner,inputs,label,extra,finishInPlace,selected,part?.rest));
    }
    finally{end?.();}
    return sent;
  }

  /** Character sheet, "Keep the photo as it is": the pictures on the sheet's grey backdrop, unchanged, placed
   *  right of the owner like a run's result. */
  async function photoSheet(owner:MediaItem,inputs:readonly MediaItem[]){
    const end=begin?.(owner.id,1,"image",16/9);
    try{
      const asset=await uploadAsset(call,workspaceId,projectId,await photoSheetFile(workspaceId,inputs.map(item=>item.assetId)));
      change(b=>placeResults(b,[{runId:`photo-sheet-${asset.id}`,blockId:owner.id,assetId:asset.id,kind:"image",aspect:16/9,name:"Character sheet (photo)"}]));
    }catch(e){onError((e as Error).message,"The character sheet was not made",()=>photoSheet(owner,inputs));}
    finally{end?.();}
  }
  /** Continue: the clip's last frame, uploaded, becomes the start picture of the block's own clip model. */
  async function continueFrame(video:MediaItem):Promise<MediaItem>{
    const file=await lastFrame(assetUrl(workspaceId,video.assetId)),asset=await uploadAsset(call,workspaceId,projectId,file);
    return {id:`frame-${asset.id}`,kind:"image",assetId:asset.id,x:0,y:0,w:1,h:1};
  }
  /** A 3D card as a picture: rendered from its saved camera (projection, lens & angle), with its own texture, uploaded. */
  async function cardPicture(card:MediaItem):Promise<string>{
    const {renderOrbitViews}=await import("../../image/orbit-render");
    const [render]=await renderOrbitViews(
      assetUrl(workspaceId,card.assetId),
      [{id:"card",azimuth:card.camera?.azimuth??0,elevation:card.camera?.elevation??0}],
      1024,
      false,
      {projection:card.camera?.projection,lensMm:card.camera?.lens},
    );
    try{return (await uploadAsset(call,workspaceId,projectId,new File([render.blob],"3d-view.png",{type:"image/png"}))).id;}finally{URL.revokeObjectURL(render.url);}
  }
  /** A clip as a picture: the frame where it is stopped, uploaded (a picture block wired to a clip, blocks.ts pictureInputs). */
  async function clipPicture(clip:MediaItem):Promise<string>{
    return (await uploadAsset(call,workspaceId,projectId,await frameAt(assetUrl(workspaceId,clip.assetId),clipTime(clip),"frame.png"))).id;
  }
  /** Zero-inference WebGL 3D multi-pass export (Z-depth, world normals, dihedral crease edges, or 4-view ortho sheet). */
  async function export3dPasses(card:MediaItem,mode:"depth"|"normal"|"edges"|"all"|"ortho-sheet"){
    if(card.kind!=="model")return;
    try{
      const orbit=await import("../../image/orbit-render");
      const outputs:Array<{runId:string;blockId:string;assetId:string;kind:"image";aspect:number;name:string}>=[];
      const src=assetUrl(workspaceId,card.assetId);
      if(mode==="ortho-sheet"){
        const views=await orbit.renderOrbitViews(src,orbit.ORTHO_SHEET_VIEWS,1024,false,{projection:"orthographic"});
        try{
          for(const v of views){
            const asset=await uploadAsset(call,workspaceId,projectId,new File([v.blob],`ortho-${v.id}.png`,{type:"image/png"}));
            outputs.push({runId:`render-${asset.id}`,blockId:card.id,assetId:asset.id,kind:"image",aspect:1,name:`Ortho ${v.id}`});
          }
        }finally{views.forEach(v=>URL.revokeObjectURL(v.url));}
      }else{
        const passes=mode==="all"?(["depth","normal","edges"] as const):([mode] as const);
        const renders=await orbit.renderOrbitPasses(src,{azimuth:card.camera?.azimuth??0,elevation:card.camera?.elevation??0,projection:card.camera?.projection,lensMm:card.camera?.lens},passes,1024);
        const names={rgb:"RGB",clay:"Clay",depth:"Z-Depth",normal:"World normals",edges:"Crease edges"} as const;
        try{
          for(const r of renders){
            const asset=await uploadAsset(call,workspaceId,projectId,new File([r.blob],`pass-${r.pass}.png`,{type:"image/png"}));
            outputs.push({runId:`render-${asset.id}`,blockId:card.id,assetId:asset.id,kind:"image",aspect:1,name:names[r.pass]});
          }
        }finally{renders.forEach(r=>URL.revokeObjectURL(r.url));}
      }
      if(outputs.length)change(b=>placeResults(b,outputs));
    }catch(e){onError((e as Error).message,"The render pass was not made",()=>export3dPasses(card,mode));}
  }
  /** Save frame to canvas: the clip's frame where it stands, as a picture right of the clip. */
  async function saveFrame(clip:MediaItem,seconds:number){
    try{
      const file=await frameAt(assetUrl(workspaceId,clip.assetId),seconds,"frame.png"),asset=await uploadAsset(call,workspaceId,projectId,file);
      const size=await clipSize(assetUrl(workspaceId,clip.assetId));
      change(b=>placeResults(b,[{runId:`frame-${asset.id}`,blockId:clip.id,assetId:asset.id,kind:"image",aspect:size.width/size.height,name:`Frame ${seconds.toFixed(1)} s`}]));
    }catch(e){onError((e as Error).message,"The frame was not saved",()=>saveFrame(clip,seconds));}
  }
  /** Results that land beside their owner (a picture, clip or block): its runs, with their labels. */
  function own(ownerId:string,made:Array<{id:string;label:string}>){
    change(b=>addRuns(b,ownerId,made.map(run=>run.id),Object.fromEntries(made.map(run=>[run.id,run.label]))),false);
  }
  const viewContext=()=>({catalogue,ready,workers,call,workspaceId,projectId,threadId:boardId});
  /** Render this frame: the clip's frame where it stands, redrawn sharp and large (clip-views.ts). */
  async function renderFrame(clip:MediaItem,seconds:number){
    try{own(clip.id,await clipViews({clip,times:[seconds],context:viewContext()}));}
    catch(e){onError((e as Error).message,"The frame was not rendered",()=>renderFrame(clip,seconds));}
  }
  /** New view from a clip: four moments across it, each redrawn sharp and large. The block records its runs. */
  async function viewsFromClip(block:BlockItem,inputs:readonly MediaItem[]){
    const clip=inputs.find(item=>item.kind==="video")!;
    const times=viewTimes(await clipSeconds(assetUrl(workspaceId,clip.assetId)));
    return clipViews({clip,times,context:viewContext(),model:block.model});
  }
  /** After a block's clips are sent: remember what to join (Continue joins the source clip first). */
  function startChain(block:BlockItem,parts:string[],labels:Record<string,string>={}){
    if(parts.length<2)return;
    change(b=>{const current=itemById(b,block.id);return isBlock(current)?updateItem<BlockItem>(b,block.id,{chain:{parts,steps:[]},labels:{...current.labels,...labels}}):b;},false);
  }

  /* Joins: whenever runs finish, send each chain's next step once. */
  const sending=useRef(new Set<string>());
  useEffect(()=>{
    if(!board||!canEdit)return;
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
        }catch(e){onError((e as Error).message,"The clips were not joined",()=>{sending.current.delete(key);change(b=>({...b}),false);});}
      })();
    }
  },[board,runs]); // eslint-disable-line react-hooks/exhaustive-deps

  /* The shared layer blocks (src/image/layer-blocks.ts): the same models FotoField's Decompose uses. */
  const splitRoute=(id:string)=>{
    const manifest=ready.find(m=>m.id===id),workerId=manifest?composerReadyWorker(manifest,workers):"";
    return manifest&&workerId?{manifest,workerId}:undefined;
  };
  const splitBlocks=layerBlocks(ready,splitRoute);
  const canDecompose=canSplit(splitBlocks);

  /** Split one flat Canvas image into Clean plate, Foreground cutout, and optional Text layer via shared AI + math. */
  async function decomposePicture(owner:MediaItem){
    if(!canSplit(splitBlocks)){onError("Layer decomposition needs both a segmentation model and an image edit model.","The picture was not split");return;}
    try{
      const img=await new Promise<HTMLImageElement>((resolve,reject)=>{
        const el=new Image();el.crossOrigin="anonymous";el.onload=()=>resolve(el);el.onerror=()=>reject(new Error("Could not load picture."));el.src=assetUrl(workspaceId,owner.assetId);
      });
      const flat=document.createElement("canvas");flat.width=img.naturalWidth||img.width;flat.height=img.naturalHeight||img.height;
      flat.getContext("2d")!.drawImage(img,0,0,flat.width,flat.height);

      const loadRgba=async(assetId:string,w:number,h:number)=>{
        const im=await new Promise<HTMLImageElement>((resolve,reject)=>{
          const el=new Image();el.crossOrigin="anonymous";el.onload=()=>resolve(el);el.onerror=()=>reject(new Error("Could not load generated layer."));el.src=assetUrl(workspaceId,assetId);
        });
        const c=document.createElement("canvas");c.width=w;c.height=h;const cx=c.getContext("2d")!;
        cx.drawImage(im,0,0,w,h);return new Uint8ClampedArray(cx.getImageData(0,0,w,h).data);
      };
      const runAndWait=async({manifest,workerId}:{manifest:Manifest;workerId:string},inputs:Record<string,string>,controls:Record<string,unknown>)=>{
        const sent=await postRun(call,workspaceId,{
          projectId,workerId,capabilityId:manifest.id,version:manifest.version,routeId:"local",
          idempotencyKey:crypto.randomUUID(),inputs,controls:{...Object.fromEntries(manifest.controls.map(c=>[c.id,c.default])),...controls},audioPolicy:"mute",
        });
        return awaitRun(call,workspaceId,sent,RUN_POLL_MS);
      };
      /* A mask goes up as a mask: the fill block's edit_mask input takes nothing else. */
      const uploadPng=async(canvas:HTMLCanvasElement,kind:"image"|"mask",name:string)=>uploadAsset(call,workspaceId,projectId,await canvasToPngFile(canvas,name),{kind});
      const aspect=flat.width/Math.max(1,flat.height);
      /* Developer Mode asked to compare one block's models: one split per ready model, each result named on the board. */
      const compare=takeCompare(),candidates=compare?readyBlockPacks(compare,ready,splitRoute).map(id=>splitRoute(id)!):[];
      if(compare&&candidates.length>1){
        const runId=`compare-${owner.id}-${Date.now()}`;
        change(b=>reserveRow(b,runId,owner.id,aspect,candidates.length));
        const failed=await compareSplit({block:compare,blocks:splitBlocks,candidates,
          split:async(blocks:LayerBlocks<{manifest:Manifest;workerId:string}>,polish)=>{
            const words=compare!=="objects"&&usesWordSearch()?conceptAsker(workspaceId,blocks.objects?.workerId):undefined;
            const models=layerRunner({blocks,runAndWait,workspaceId,call,concepts:words,quick:quickEditor(workspaceId,blocks.objects?.workerId)});
            if(!models)throw new Error("This model cannot split a picture.");
            return decomposeImageToCanvases(flat,{...models,uploadPng,loadRgba},{objects:false,sourceId:owner.assetId,polish});
          },
          place:async(picture,label)=>{
            const asset=await uploadAsset(call,workspaceId,projectId,await canvasToPngFile(picture,"compare.png"));
            change(b=>placeResults(b,[{runId,blockId:owner.id,assetId:asset.id,kind:"image",aspect,name:label}]));
          }});
        change(b=>forgetRun(b,runId));
        if(failed.length)onError(`These models did not finish the comparison: ${failed.join(", ")}.`,"The comparison is not complete");
        return;
      }
      const models=layerRunner({blocks:splitBlocks,runAndWait,workspaceId,call,concepts:usesWordSearch()?conceptAsker(workspaceId,splitBlocks.objects?.workerId):undefined,
        quick:quickEditor(workspaceId,splitBlocks.objects?.workerId)});
      if(!models)return;
      const out=await decomposeImageToCanvases(flat,{...models,uploadPng,loadRgba},
        {objects:false,sourceId:owner.assetId}); /* The board gets the plate, the foreground and the text: no object edges, names or completions. */

      const uploaded:Array<{assetId:string;label:string}>=[];
      const plateAsset=await uploadAsset(call,workspaceId,projectId,await canvasToPngFile(out.cleanPlate,"clean-plate.png"));
      uploaded.push({assetId:plateAsset.id,label:"Clean plate"});
      const fgAsset=await uploadAsset(call,workspaceId,projectId,await canvasToPngFile(out.foreground,"foreground-cutout.png"));
      uploaded.push({assetId:fgAsset.id,label:"Foreground cutout"});
      let txtAsset:{id:string}|null=null;
      if(out.text){
        txtAsset=await uploadAsset(call,workspaceId,projectId,await canvasToPngFile(out.text,"text-layer.png"));
        uploaded.push({assetId:txtAsset.id,label:"Text layer"});
      }
      change(b=>placeResults(b,uploaded.map(u=>({runId:`decompose-${u.assetId}`,blockId:owner.id,assetId:u.assetId,kind:"image" as const,aspect,name:u.label}))));
      /* A tile's picture replaced when a better one is ready, the tile staying where it is. */
      const swapTile=async(from:{id:string},to:HTMLCanvasElement,name:string)=>{
        const redrawn=await uploadAsset(call,workspaceId,projectId,await canvasToPngFile(to,name));
        const runId=`decompose-${from.id}`;
        change(b=>({...b,items:b.items.map(item=>"runId" in item&&item.runId===runId?{...item,assetId:redrawn.id}:item)}));
      };
      /* A text tile stands on its own on the board: the part a person covered is drawn now, in the background. */
      const textCover=out.covered?.find(one=>one.layer==="text");
      const textDone=out.text&&txtAsset&&textCover?textCover.complete().then(async part=>{
        if(!part||!out.text||!txtAsset)return;
        const whole=document.createElement("canvas");whole.width=out.text.width;whole.height=out.text.height;
        const cx=whole.getContext("2d")!;cx.drawImage(out.text,0,0);cx.globalCompositeOperation="destination-over";cx.drawImage(part,0,0);
        await swapTile(txtAsset,whole,"text-layer.png");
      }).catch(()=>undefined):undefined;
      /* The layers came back with the fast fill: the redrawn background replaces that tile's picture when it is ready. */
      const better=await out.improvedPlate;
      if(better)await swapTile(plateAsset,better,"clean-plate.png");
      await textDone;
    }catch(e){onError((e as Error).message,"The picture was not split",()=>decomposePicture(owner));}
  }

  /** Quilt a material or texture photo in pure JS/DP so its borders wrap seamlessly without visible grid seams. */
  async function makeTileable(owner:MediaItem){
    if(owner.kind!=="image")return;
    try{
      const img=await new Promise<HTMLImageElement>((resolve,reject)=>{
        const el=new Image();el.crossOrigin="anonymous";el.onload=()=>resolve(el);el.onerror=()=>reject(new Error("Could not load picture."));el.src=assetUrl(workspaceId,owner.assetId);
      });
      const w=img.naturalWidth||img.width,h=img.naturalHeight||img.height;
      const c=document.createElement("canvas");c.width=w;c.height=h;
      const cx=c.getContext("2d",{willReadFrequently:true})!;cx.drawImage(img,0,0,w,h);
      const quilted=makeSeamlessTile(cx.getImageData(0,0,w,h).data,w,h);
      cx.putImageData(new ImageData(new Uint8ClampedArray(quilted),w,h),0,0);
      const asset=await uploadAsset(call,workspaceId,projectId,await canvasToPngFile(c,"seamless-tile.png"));
      change(b=>placeResults(b,[{runId:`tile-${asset.id}`,blockId:owner.id,assetId:asset.id,kind:"image",aspect:w/Math.max(1,h),name:`${owner.name??"Material"} (tileable)`}]));
    }catch(e){onError((e as Error).message,"The tile was not made",()=>makeTileable(owner));}
  }

  /** Clean a 3D card locally in-browser (weld, feature-QEM decimate, crease normals, non-overlapping UVs) and place the cleaned copy beside it. */
  async function clean3dCard(owner:MediaItem,mode:"low-15k"|"clean-40k"|"uv-only"){
    if(owner.kind!=="model")return;
    try{
      const response=await fetch(assetUrl(workspaceId,owner.assetId),{credentials:"same-origin"});
      if(!response.ok)throw new Error("Could not read 3D model.");
      const {cleanGlb}=await import("../three-d/mesh-pipeline");
      const res=await cleanGlb(new Uint8Array(await response.arrayBuffer()),{preset:mode,smooth:mode!=="uv-only",unwrapUvs:true,creaseAngle:45});
      const base=(owner.name??"model").replace(/\.glb$/i,"");
      const tag=mode==="low-15k"?"clean-15k":mode==="uv-only"?"clean-uv":"clean-40k";
      const file=new File([new Uint8Array(res.bytes)],`${base}-${tag}.glb`,{type:"model/gltf-binary"});
      const asset=await uploadAsset(call,workspaceId,projectId,file);
      change(b=>placeResults(b,[{runId:`clean3d-${asset.id}`,blockId:owner.id,assetId:asset.id,kind:"model",aspect:owner.w/Math.max(1,owner.h),name:`${base} (${tag})`}]));
    }catch(e){onError((e as Error).message,"The 3D model was not cleaned",()=>clean3dCard(owner,mode));}
  }

  return {pictureModel,runPicture,photoSheet,continueFrame,cardPicture,clipPicture,export3dPasses,clean3dCard,saveFrame,renderFrame,viewsFromClip,startChain,canJoin:!!joinModel(ready),canDecompose,decomposePicture,makeTileable};
}
