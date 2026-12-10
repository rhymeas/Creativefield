/** Make 3D takes the subject alone. Hunyuan3D and TRELLIS build whatever the picture shows, so a person in a
 *  room became a relief of the whole room. Before a 3D run the picture goes through the shared Remove background task
 *  (`image.cutout`, BiRefNet), and the cut-out is laid on white, centred in a square with a 15 % border, as Hunyuan3D's
 *  own preprocessor does. The canvas's Make 3D block and the Simple chat's Make 3D both call this, so they send the same
 *  picture. Without a ready cut-out model the picture is used as it is. */
import {assetUrl,postRun,workspacePath,type Call,type Run} from "../api";
import {composerReadyWorker} from "../state";
import {RUN_POLL_MS} from "../run-poll";
import {blockModel,pictureRunBodies} from "./blocks";
import {uploadAsset} from "./boards-api";
import type {MediaItem} from "./board";
import type {PipelineContext} from "./PipelineActions";

/** Wait for a run to end; the chat's Continue and the cut-out before Make 3D use it. */
/** `onPoll` hears each state read on the way (a drop's stage chip). */
export async function waitForRun(call:Call,workspaceId:string,run:Run,interval=3000,onPoll?:(run:Run)=>void):Promise<Run>{
  let done=run;
  onPoll?.(done);
  while(!["succeeded","failed","canceled"].includes(done.state)){await new Promise(r=>setTimeout(r,interval));done=await call<Run>(workspacePath(workspaceId,`runs/${run.id}`));onPoll?.(done);}
  return done;
}

/** The box of the pixels that are not see-through, or undefined when the whole picture is the subject. */
export function alphaBounds(alpha:ArrayLike<number>,width:number,height:number,threshold=16){
  let left=width,top=height,right=-1,bottom=-1;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(alpha[(y*width+x)*4+3]>threshold){if(x<left)left=x;if(x>right)right=x;if(y<top)top=y;if(y>bottom)bottom=y;}
  if(right<0)return undefined;
  return {x:left,y:top,w:right-left+1,h:bottom-top+1};
}
/** Where the subject goes in the square: the longer side fills 70 % (15 % border each side), centred. */
export function subjectPlacement(box:{w:number;h:number},size:number,border=.15){
  const scale=size*(1-2*border)/Math.max(box.w,box.h),w=box.w*scale,h=box.h*scale;
  return {x:(size-w)/2,y:(size-h)/2,w,h};
}

async function flatten(src:string,size=1024):Promise<File|undefined>{
  const image=new Image();image.crossOrigin="anonymous";image.src=src;await image.decode();
  const read=document.createElement("canvas");read.width=image.naturalWidth;read.height=image.naturalHeight;
  const rc=read.getContext("2d",{willReadFrequently:true})!;rc.drawImage(image,0,0);
  const box=alphaBounds(rc.getImageData(0,0,read.width,read.height).data,read.width,read.height);
  if(!box)return undefined;
  const out=document.createElement("canvas");out.width=out.height=size;
  const oc=out.getContext("2d")!;oc.fillStyle="#fff";oc.fillRect(0,0,size,size);
  const spot=subjectPlacement(box,size);oc.drawImage(read,box.x,box.y,box.w,box.h,spot.x,spot.y,spot.w,spot.h);
  const blob=await new Promise<Blob|null>(resolve=>out.toBlob(resolve,"image/png"));
  return blob?new File([blob],"subject.png",{type:"image/png"}):undefined;
}

/** The asset to give a 3D model: the picture's subject on white, or the picture itself when no cut-out can run. */
export async function subjectForMesh(assetId:string,context:Pick<PipelineContext,"ready"|"workers"|"call"|"workspaceId"|"projectId">):Promise<string>{
  const input:MediaItem={id:"picture",kind:"image",assetId,x:0,y:0,w:1,h:1};
  const model=blockModel("image.cutout",context.ready,[input]),workerId=model?composerReadyWorker(model,context.workers):"";
  if(!model||!workerId)return assetId;
  /* Filed in the Library only, so the chat or board does not show the in-between cut-out as a result of its own. */
  const [body]=pictureRunBodies("cutout",[input],model,{projectId:context.projectId,workerId,idempotencyKey:crypto.randomUUID(),threadId:"",seed:0});
  const done=await waitForRun(context.call,context.workspaceId,await postRun(context.call,context.workspaceId,{...body,threadId:undefined}),RUN_POLL_MS);
  if(done.state!=="succeeded"||!done.output_ids[0])throw new Error("The subject could not be cut out of the picture, so no 3D model was started.");
  const file=await flatten(assetUrl(context.workspaceId,done.output_ids[0]));
  if(!file)throw new Error("No subject was found in the picture, so no 3D model was started.");
  return (await uploadAsset(context.call,context.workspaceId,context.projectId,file)).id;
}
