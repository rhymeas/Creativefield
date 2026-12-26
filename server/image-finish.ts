/** What happens to a finished still after the worker made it, before it becomes an asset: the H3 tone curve, the
 *  cutout defringe and the small-face refine. Each step replaces the stored file only when it changed something, keeps
 *  its facts in the metadata, and a failed step keeps the still as it was. Moved out of execution.ts (over 1,000 lines). */
import type {FaceRefineMode} from "../src/capabilities/types";
import {createReadStream} from "node:fs";
import type {Pool} from "pg";
import {withTonedStill} from "./still-tone";
import {withDefringedCutout} from "./cutout-defringe";
import {withUpscaleChromaLock} from "./upscale-chroma-lock";
import {withRefinedFaces} from "./face-eye-refine";
import {FACE_REFINE_PENDING} from "./face-refine-later";
import type {ImageMetadata} from "./image-media";
import type {DiskStore} from "./storage";

export type FinishDeps={store:DiskStore;pool:Pool};
export type FinishRun={id?:string;workspace_id:string;worker_id?:string|null;capability_id:string;invocation?:{controls?:Record<string,unknown>}|null;faceRefine?:FaceRefineMode};
type Stored={key:string;contentType?:string;metadata?:unknown};
type Put={key:string;bytes:number;sha256:string};

/** Swap the stored file for a step's result and drop the old one; returns the current file. */
async function replaced(deps:FinishDeps,run:FinishRun,last:Stored,result:Put|undefined,filename:string){
  if(!result)return filename;
  const old=last.key;Object.assign(last,result);await deps.store.remove(run.workspace_id,old).catch(()=>{});
  return deps.store.file(run.workspace_id,last.key);
}
const putter=(deps:FinishDeps,run:FinishRun)=>(output:string)=>deps.store.put(run.workspace_id,createReadStream(output));

/** Small faces and eyes redrawn on an idle worker (face-eye-refine.ts); the decision is kept as `faceEyeRefine`. */
export async function refineStillFaces(deps:FinishDeps,run:FinishRun,last:Stored,filename:string){
  const meta=last.metadata as ImageMetadata&Record<string,unknown>;
  const refined=await withRefinedFaces({pool:deps.pool,workspaceId:run.workspace_id,preferredWorkerId:run.worker_id},filename,last.contentType as ImageMetadata["contentType"],
    {capabilityId:run.capability_id,width:meta.width,height:meta.height,hasAlpha:meta.hasAlpha,seed:Number(run.invocation?.controls?.seed),faceRefine:run.faceRefine},putter(deps,run));
  filename=await replaced(deps,run,last,refined.result,filename);
  last.metadata={...(last.metadata as object),faceEyeRefine:refined.faceEyeRefine};
  return filename;
}

/** Every finishing step of a ComfyUI still, in order; returns the file the asset is made from. */
export async function finishStill(deps:FinishDeps,run:FinishRun,last:Stored,filename:string,o:{stillTone?:string;facesAfterPublish?:boolean}){
  if(o.stillTone==="open_crushed_shadows"&&!(last.metadata as ImageMetadata).hasAlpha){
    /* MiniMax H3-Image crushes its blacks; a fixed tone curve opens them before anything else uses the still.
       A failed tone pass keeps the still as made. */
    const toned=await withTonedStill(filename,last.contentType as ImageMetadata["contentType"],putter(deps,run)).catch(()=>undefined);
    if(toned){filename=await replaced(deps,run,last,toned.result,filename);last.metadata={...(last.metadata as object),stillTone:toned.tone};}
  }
  const preserveSource=o.stillTone==="preserve_source_detail";
  if(run.id&&(preserveSource||run.capability_id==="minimax-h3-refine-upscale")&&!(last.metadata as ImageMetadata).hasAlpha){
    const src=(await deps.pool.query("SELECT a.storage_key FROM run_inputs i JOIN assets a ON a.id=i.asset_id AND a.workspace_id=i.workspace_id WHERE i.workspace_id=$1 AND i.run_id=$2 AND i.role='source_image'",[run.workspace_id,run.id]).catch(()=>({rows:[]}))).rows[0] as {storage_key?:string}|undefined;
    if(src?.storage_key){
      const locked=await withUpscaleChromaLock(await deps.store.file(run.workspace_id,src.storage_key),filename,last.contentType as ImageMetadata["contentType"],putter(deps,run),preserveSource).catch(error=>{
        if(preserveSource)throw error;
        return undefined;
      });
      if(locked){filename=await replaced(deps,run,last,locked.result,filename);last.metadata={...(last.metadata as object),upscaleChromaLock:locked.chromaLock};}
    }else if(preserveSource)throw new Error("The original picture is missing. Choose the source again.");
  }
  if((last.metadata as ImageMetadata).hasAlpha&&/(cutout|bg-remove|rembg)/i.test(run.capability_id)){
    const defringed=await withDefringedCutout(filename,putter(deps,run)).catch(()=>undefined);
    if(defringed){filename=await replaced(deps,run,last,defringed.result,filename);last.metadata={...(last.metadata as object),cutoutDefringe:defringed.defringe};}
  }
  /* The face refine takes 30 to 45 s on another worker: it runs after the still is published (face-refine-later.ts,). */
  if(o.facesAfterPublish){if(run.faceRefine)last.metadata={...(last.metadata as object),faceEyeRefine:FACE_REFINE_PENDING};return filename;}
  return refineStillFaces(deps,run,last,filename);
}
