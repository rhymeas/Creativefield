import { openAsBlob } from "node:fs";
import { readFile } from "node:fs/promises";
import {withVideoAudio} from "./silent-video-audio";
import {onThisComputer} from "./gpu-lane";
import {OPENJUTSU_ADVANCED_FLASH_ID} from "../src/capabilities/openjutsu-advanced";
import {withPaddedOpenJutsuFlashSource} from "./openjutsu-flash-timeline";
import {needsOpenJutsuReferencePreparation,prepareOpenJutsuUpload} from "./openjutsu-reference";
import {extension} from "./run-submission";
import {hyperflowStillReference} from "./hyperflow-reference";
import {squareReference} from "./square-reference";
import type {DiskStore} from "./storage";

export type InputUploadDeps={store:DiskStore;upload:(filename:string,data:Blob,role:string)=>Promise<string>;inspect:Parameters<typeof prepareOpenJutsuUpload>[2]};
export type InputUploadOptions={motion?:{role:string;storageKey:string;filename:string};addSilentAudio?:boolean;padAudioTail?:boolean;workflowId?:string;squareRoles?:ReadonlySet<string>;assetOverrides?:ReadonlyMap<string,{bytes:Buffer;mediaType:string}>};

/** A run's input files on a ComfyUI worker, each under the name its graph loads: prepared where the workflow needs it
 *  (OpenJutsu references, padded clips, silent audio, square references, HyperFlow stills, a sheet's cropped anchor). */
export async function uploadRunInputs(deps:InputUploadDeps,run:any,worker:any,assets:any[],{motion,addSilentAudio=false,padAudioTail=false,workflowId="",squareRoles=new Set(),assetOverrides}:InputUploadOptions={}):Promise<Record<string,string>>{
  const inputs:Record<string,string>={};
  for(const asset of assets){
    const isMotion=motion?.role===asset.role;
    const override=!isMotion?assetOverrides?.get(asset.id):undefined;
    const baseName=isMotion?motion!.filename:`comfyfield-${run.id}-${asset.id}.${extension(asset.content_type)}`;
    const filename=override?baseName.replace(/\.[^.]+$/,"-anchor.png"):baseName;
    if(Object.values(inputs).includes(filename)){inputs[asset.role]=filename;continue;}
    if(override){
      inputs[asset.role]=await deps.upload(filename,new Blob([new Uint8Array(override.bytes)],{type:override.mediaType}),asset.role);
      continue;
    }
    const source=await deps.store.file(run.workspace_id,isMotion?motion!.storageKey:asset.storage_key);
    if(needsOpenJutsuReferencePreparation(workflowId,asset.role)){
      const bytes=await readFile(source);
      const prepared=await prepareOpenJutsuUpload(bytes,asset.content_type,deps.inspect);
      if(prepared.kind==="ambiguous")throw new Error(prepared.reason);
      const uploadName=prepared.kind==="isolated"?filename.replace(/\.[^.]+$/, ".png"):filename;
      inputs[asset.role]=await deps.upload(uploadName,new Blob([new Uint8Array(prepared.bytes)],{type:prepared.mediaType}),asset.role);
    }else if(workflowId===OPENJUTSU_ADVANCED_FLASH_ID&&asset.role==="source_video"&&onThisComputer(worker)){
      inputs[asset.role]=await withPaddedOpenJutsuFlashSource(source,async(file,suffix)=>
        deps.upload(filename.replace(/\.[^.]+$/,suffix),await openAsBlob(file,{type:"video/mp4"}),asset.role));
    }else if(addSilentAudio&&asset.role==="source_video"){
      inputs[asset.role]=await withVideoAudio(source,async file=>{
        const prepared=file!==source;
        const uploadName=prepared?filename.replace(/\.[^.]+$/, ".mkv"):filename;
        return deps.upload(uploadName,await openAsBlob(file,{type:prepared?"video/x-matroska":asset.content_type}),asset.role);
      },{padTail:padAudioTail});
    }else{
      const squared=squareRoles.has(asset.role)&&asset.content_type?.startsWith("image/")?await squareReference(await readFile(source)):undefined;
      if(squared){inputs[asset.role]=await deps.upload(filename.replace(/\.[^.]+$/, "-square.png"),new Blob([new Uint8Array(squared)],{type:"image/png"}),asset.role);continue;}
      const still=await hyperflowStillReference(source,workflowId,asset.role,asset.content_type);
      const uploadName=still?filename.replace(/\.[^.]+$/, "-still.png"):filename;
      inputs[asset.role]=Object.values(inputs).includes(uploadName)?uploadName:await deps.upload(uploadName,
        still?new Blob([new Uint8Array(still)],{type:"image/png"}):await openAsBlob(source,{type:isMotion?"video/mp4":asset.content_type}),asset.role);
    }
  }
  return inputs;
}
