/** The pipeline steps after a picture, offered wherever a picture stands: New view, Material swatch,
 *  Variations, Make 3D. Each is the canvas block of the same name, run through the same builder (`blockRunBodies`), so
 *  the Simple chat's buttons, Studio's full view (Open in) and the canvas send identical runs. A step is offered only
 *  when its model is ready here (rule 26). */
import {useState,type ReactNode} from "react";
import {Box,FastForward,Palette,RefreshCcw,Rotate3d,Shuffle} from "lucide-react";
import {Button,Tooltip,type MediaAction} from "../../ds";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {assetUrl,postRun,type Call,type Worker} from "../api";
import {composerReadyWorker} from "../state";
import {MODEL_VIEW_SETS,type RunScope,blockModel,blockRunBodies,blockTask,continueVideoModel,joinModel,joinRunBody,pictureRunBodies,turnModel,turnaroundRunBody} from "./blocks";
import {turnaroundPath} from "./turnaround";
import {uploadBlockoutClip} from "../../film-studio/stage/handoff";
import {uploadAsset} from "./boards-api";
import {frameAt,lastFrame} from "./useCanvasActions";
import {subjectForMesh} from "./subject";import {awaitRun} from "../run-poll";
import type {BlockItem,BlockType,MediaItem} from "./board";

type Manifest=CapabilityManifestV2;
const STEPS:Array<{type:BlockType;label:string;note:string;icon:ReactNode;params?:BlockItem["params"]}>=[
  {type:"view",label:"New view",note:"Four views from around it",icon:<Rotate3d size={14}/>},
  {type:"extract",label:"Material",note:"A flat swatch of its main material",icon:<Palette size={14}/>,params:{tab:"material"}},
  {type:"variate",label:"Colourways",note:"Two new colourways",icon:<Shuffle size={14}/>,params:{tab:"color",count:2}},
  {type:"make3d",label:"Make 3D",note:"A textured 3D model",icon:<Box size={14}/>},
];
export type PipelineContext={catalogue:Manifest[];ready:readonly Manifest[];workers:Worker[];call:Call;workspaceId:string;projectId:string;/** File the runs under a chat or board. */threadId?:string};

/** The steps that can run here for a picture, each with its block, model and worker. */
export function pipelineSteps(context:Pick<PipelineContext,"ready"|"workers">){
  const input:MediaItem={id:"picture",kind:"image",assetId:"",x:0,y:0,w:1,h:1};
  return STEPS.map(step=>{
    const block:BlockItem={id:step.type,kind:"block",block:step.type,prompt:"",params:step.params??{},runs:[],x:0,y:0,w:1,h:1};
    const task=blockTask(block,[input]),model=task&&task!=="palette"?blockModel(task,context.ready,[input]):undefined;
    return {...step,block,model,workerId:model?composerReadyWorker(model,context.workers):""};
  }).filter(step=>step.model&&step.workerId);
}
export type PipelineStep=ReturnType<typeof pipelineSteps>[number];
export async function runPipelineStep(step:PipelineStep,assetId:string,context:PipelineContext){
  /* Make 3D gets the subject alone (subject.ts), like the canvas's Make 3D block. */
  const input:MediaItem={id:"picture",kind:"image",assetId:step.type==="make3d"?await subjectForMesh(assetId,context):assetId,x:0,y:0,w:1,h:1};
  const bodies=blockRunBodies(step.block,[input],step.model!,context.catalogue,{projectId:context.projectId,workerId:step.workerId,idempotencyKey:crypto.randomUUID(),threadId:context.threadId??"",seed:Math.floor(Math.random()*2147483647)});
  for(const body of bodies)await postRun(context.call,context.workspaceId,context.threadId?body:{...body,threadId:undefined});
}
/** Studio's full view: the steps as "Open in" choices that run at once; results arrive in the Library. */
export function pipelineChoices(context:PipelineContext&{asset:()=>Promise<string>}){
  return pipelineSteps(context).map(step=>({id:`pipeline-${step.type}`,label:step.label,note:step.note,icon:step.icon,run:async()=>runPipelineStep(step,await context.asset(),context)}));
}

/** The Simple chat's entries under a picture, for its "All actions" menu (MediaToolbar `more`). */
export function pipelineActions({assetId,onSent,onError,...context}:PipelineContext&{assetId:string;onSent:()=>void;onError:(message:string)=>void}):MediaAction[]{
  return pipelineSteps(context).map(step=>({id:`pipeline-${step.type}`,label:step.label,icon:step.icon,
    onSelect:()=>void runPipelineStep(step,assetId,context).then(onSent,(e:Error)=>onError(e.message))}));
}

/** The Simple chat's Extend video under a clip (the canvas's Extend video block; "Continue" alone left people asking
 *  "continue what?", user 2026-12-07): the clip's last frame starts the
 *  ready picture-to-video model with the turn's words, and when that clip is made the two are joined into one. Both
 *  runs are filed under the chat; if the chat is left before the join, the continuation clip is still there. */
export function ContinueClip({assetId,prompt,onSent,onError,...context}:PipelineContext&{assetId:string;prompt:string;onSent:()=>void;onError:(message:string)=>void}){
  const [busy,setBusy]=useState(false);
  const frameInput:MediaItem={id:"frame",kind:"image",assetId:"",x:0,y:0,w:1,h:1};
  const block:BlockItem={id:"continue",kind:"block",block:"extend",prompt,params:{},runs:[],x:0,y:0,w:1,h:1};
  const direct=continueVideoModel(context.ready),directWorker=direct?composerReadyWorker(direct,context.workers):"";
  const model=blockModel("video.from-image",context.ready,[frameInput]),workerId=model?composerReadyWorker(model,context.workers):"";
  const join=joinModel(context.ready),joinWorker=join?composerReadyWorker(join,context.workers):"";
  if(!(direct&&directWorker)&&(!model||!workerId||!join||!joinWorker))return null;
  async function run(){
    if(busy)return;setBusy(true);
    try{
      if(direct&&directWorker){
        const scope={projectId:context.projectId,workerId:directWorker,idempotencyKey:crypto.randomUUID(),threadId:context.threadId??"",seed:Math.floor(Math.random()*2147483647)};
        const videoInput:MediaItem={id:"video",kind:"video",assetId,x:0,y:0,w:1,h:1};
        const [body]=blockRunBodies(block,[videoInput],direct,context.catalogue,scope);
        await postRun(context.call,context.workspaceId,{...body,audioPolicy:"preserve"});
        onSent();
        return;
      }
      const file=await lastFrame(assetUrl(context.workspaceId,assetId)),frame=await uploadAsset(context.call,context.workspaceId,context.projectId,file);
      const scope={projectId:context.projectId,workerId,idempotencyKey:crypto.randomUUID(),threadId:context.threadId??"",seed:Math.floor(Math.random()*2147483647)};
      const [body]=blockRunBodies(block,[{...frameInput,assetId:frame.id}],model!,context.catalogue,scope);
      const clip=await postRun(context.call,context.workspaceId,body);onSent();
      /* Wait for the continuation, then join the source clip and it (the canvas joins the same way). */
      const done=await awaitRun(context.call,context.workspaceId,clip,4000);
      if(done.state!=="succeeded"||!done.output_ids[0])throw new Error("The continuation did not finish, so the clips were not joined.");
      const size=await new Promise<{width:number;height:number}>(resolve=>{const v=document.createElement("video");v.preload="metadata";v.onloadedmetadata=()=>resolve({width:v.videoWidth,height:v.videoHeight});v.onerror=()=>resolve({width:1280,height:720});v.src=assetUrl(context.workspaceId,assetId);});
      await postRun(context.call,context.workspaceId,joinRunBody(join!,context.catalogue,assetId,done.output_ids[0],size,{...scope,workerId:joinWorker,idempotencyKey:`join-${clip.id}`}));onSent();
    }catch(e){onError((e as Error).message);}finally{setBusy(false);}
  }
  return <Tooltip content="Adds the next few seconds, starting where this clip ends"><Button variant="ghost" disabled={busy} onClick={()=>void run()}><FastForward size={14}/>{busy?"Extending video":"Extend video"}</Button></Tooltip>;
}

/** Angles of a 3D element (one place for the canvas's New view of a 3D card and the Simple chat's New views).
 *  With its picture and Grey-block to video ready (turnaround.ts): a clay turnaround clip through the views is rendered
 *  here and turned into the real subject (a clip of its own), then the frame at each view is taken and sent through the
 *  shared Upscale as that view's picture. This keeps a person's face and clothes while the camera really turns.
 *  Otherwise each render is repainted on the image editor (True angles' instruction), or, without a picture, the clay
 *  renders are the result. `later` resolves when a turnaround's pictures have been sent. */
export type Views3D={renders:Array<{assetId:string;label:string}>;runs:Array<{id:string;label:string}>;later?:Promise<{renders:Array<{assetId:string;label:string}>;runs:Array<{id:string;label:string}>}>};
/** How a 3D element's views are made. "repaint" (objects): each clay render is repainted against the picture, clean for
 *  rigid things (a lamp). "turnaround" (people): Grey-block to video follows the clay orbit with the picture's person;
 *  on a lamp it kept a frontal view and turned the shade see-through, so it is the person route only. */
export type ViewsMethod="repaint"|"turnaround";
/** `picked`: the model the New view card has chosen (its picker), else the first ready one. */
export function views3DRoute(context:Pick<PipelineContext,"ready"|"workers">,picture:boolean,method:ViewsMethod="repaint",picked?:string){
  if(!picture)return undefined;
  if(method==="turnaround"){const turn=turnModel(context.ready),turnWorker=turn?composerReadyWorker(turn,context.workers):"";
    return turn&&turnWorker?{kind:"turnaround" as const,model:turn,workerId:turnWorker}:undefined;}
  const painter=blockModel("model.views",context.ready,[],picked),workerId=painter?composerReadyWorker(painter,context.workers):"";
  return painter&&workerId?{kind:"repaint" as const,model:painter,workerId}:undefined;
}
export async function viewsFrom3D({modelUrl,pictureId,viewSet="four",method="repaint",block,context}:{modelUrl:string;pictureId?:string;viewSet?:string;
  method?:ViewsMethod;block?:BlockItem;context:PipelineContext}):Promise<Views3D>{
  const [{renderOrbitViews},{TRUE_VIEWS,PAINT_NOTE}]=await Promise.all([import("../../image/orbit-render"),import("../../image/true-angles")]);
  const ids=MODEL_VIEW_SETS[viewSet]??MODEL_VIEW_SETS.four,views=TRUE_VIEWS.filter(view=>ids.includes(view.id));
  const route=views3DRoute(context,!!pictureId,method,block?.model);
  const scope=(workerId:string,index=0)=>({projectId:context.projectId,workerId,idempotencyKey:crypto.randomUUID(),threadId:context.threadId??"",seed:Math.floor(Math.random()*2147483647)+index});
  const post=async(body:{threadId?:string})=>(await postRun(context.call,context.workspaceId,context.threadId?body:{...body,threadId:undefined})).id;
  if(route?.kind==="turnaround"&&pictureId){
    const path=turnaroundPath(views,{legFrames:10,holdFrames:4});
    const first=await turnClip(modelUrl,path,pictureId,route,context,scope(route.workerId));
    const later=(async()=>{
      const done=await awaitRun(context.call,context.workspaceId,first,4000);
      if(done.state!=="succeeded"||!done.output_ids[0])throw new Error("The turnaround clip did not finish, so no views were taken from it.");
      const src=assetUrl(context.workspaceId,done.output_ids[0]),frames:Array<{assetId:string;label:string}>=[];
      for(const mark of path.marks)frames.push({assetId:(await uploadAsset(context.call,context.workspaceId,context.projectId,await frameAt(src,mark.frame/path.fps,`${mark.id}.png`))).id,label:mark.label});
      const upscaler=blockModel("image.upscale",context.ready,[]),workerId=upscaler?composerReadyWorker(upscaler,context.workers):"";
      if(!upscaler||!workerId)return {renders:frames,runs:[]};
      const runs:Array<{id:string;label:string}>=[];
      for(const [index,frame] of frames.entries())
        for(const body of pictureRunBodies("upscale",[{id:frame.assetId,kind:"image",assetId:frame.assetId,x:0,y:0,w:1,h:1}],upscaler,scope(workerId,index)))runs.push({id:await post(body),label:frame.label});
      return {renders:[],runs};
    })();
    return {renders:[],runs:[{id:first.id,label:"Turnaround"}],later};
  }
  const renders=await renderOrbitViews(modelUrl,views,768,!!route);
  const assets=await Promise.all(renders.map(render=>uploadAsset(context.call,context.workspaceId,context.projectId,new File([render.blob],`${render.id}.png`,{type:"image/png"}))));
  const label=(index:number)=>views[index]?.label??"View";
  if(!pictureId||!route)return {renders:assets.map((asset,index)=>({assetId:asset.id,label:label(index)})),runs:[]};
  const paint:BlockItem={...(block??{id:"views",kind:"block",block:"modify",params:{},runs:[],x:0,y:0,w:1,h:1}),block:"modify",prompt:PAINT_NOTE};
  const picture:MediaItem={id:"picture",kind:"image",assetId:pictureId,x:0,y:0,w:1,h:1},runs:Array<{id:string;label:string}>=[];
  for(const [index,asset] of assets.entries()){
    const render:MediaItem={id:`render-${asset.id}`,kind:"image",assetId:asset.id,x:0,y:0,w:1,h:1};
    for(const body of blockRunBodies(paint,[render,picture],route.model,context.catalogue,scope(route.workerId,index)))runs.push({id:await post(body),label:label(index)});
  }
  return {renders:[],runs};
}

/** A clay clip along `path`, made the real subject by Grey-block to video. Picture 1 is the subject alone on white (as
 *  Make 3D gets it): with a whole scene picture the clip stayed in the room and barely turned (canvas test,). */
async function turnClip(modelUrl:string,path:ReturnType<typeof turnaroundPath>,pictureId:string,route:{model:CapabilityManifestV2;workerId:string},context:PipelineContext,runScope:RunScope){
  const {renderOrbitClip}=await import("../../image/orbit-render");
  const clip=await uploadBlockoutClip(context.workspaceId,context.projectId,{frames:await renderOrbitClip(modelUrl,path.poses,768,768),fps:path.fps,name:"turnaround"});
  const subject=await subjectForMesh(pictureId,context);
  return postRun(context.call,context.workspaceId,turnaroundRunBody(route.model,context.catalogue,clip.id,subject,path.seconds,runScope));
}
/** Animate › Turntable: one full turn around a 3D element at eye level, as the subject of its picture.
 *  Only a person comes out right on Grey-block to video; the block says so in its line. */
export async function turntable({modelUrl,pictureId,context}:{modelUrl:string;pictureId:string;context:PipelineContext}){
  const route=views3DRoute(context,true,"turnaround");
  if(!route)throw new Error("Grey-block to video is not ready here, so no turntable can be made.");
  const quarter=(azimuth:number)=>({id:String(azimuth),label:`${azimuth}°`,azimuth,elevation:0});
  const path=turnaroundPath([quarter(90),quarter(180),quarter(270),quarter(360)],{legFrames:18,holdFrames:0});
  return turnClip(modelUrl,path,pictureId,route,context,{projectId:context.projectId,workerId:route.workerId,idempotencyKey:crypto.randomUUID(),threadId:context.threadId??"",seed:Math.floor(Math.random()*2147483647)});
}

/** The Simple chat's row under a 3D result: New views (repainted renders, for things) and Turn around (a clip that
 *  turns the person, then one picture per angle). Each shows only when its models are ready here. */
export function ViewsFrom3D(props:PipelineContext&{assetId:string;pictureId?:string;onSent:()=>void;onError:(message:string)=>void}){
  return <><ViewsButton {...props} method="repaint"/><ViewsButton {...props} method="turnaround"/></>;
}
function ViewsButton({assetId,pictureId,method,onSent,onError,...context}:PipelineContext&{assetId:string;pictureId?:string;method:ViewsMethod;onSent:()=>void;onError:(message:string)=>void}){
  const [busy,setBusy]=useState(false);
  if(!views3DRoute(context,!!pictureId,method))return null;
  async function run(){
    if(busy)return;setBusy(true);
    try{const made=await viewsFrom3D({modelUrl:assetUrl(context.workspaceId,assetId),pictureId,method,context});onSent();made.later?.then(onSent,e=>onError((e as Error).message));}
    catch(e){onError((e as Error).message);}finally{setBusy(false);}
  }
  const word=method==="turnaround"?"Turn around":"New views";
  return <Button variant="ghost" disabled={busy} onClick={()=>void run()}>{method==="turnaround"?<RefreshCcw size={14}/>:<Rotate3d size={14}/>}{busy?"Rendering views":word}</Button>;
}
