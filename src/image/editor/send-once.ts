/* One request per press until an answer arrived. The editor uploads its pictures anew on every press, so after a lost
   answer a repeat would be a second job under a second key (and on a paid model a second bill). Here the request whose
   answer never came is kept, and the same press (same place, settings and picture bytes) sends exactly it again: the
   server then returns the run it already has. */
import {ApiError,uploadAsset as upload,workspacePath,type Asset,type Call,type Run} from "../../team/api";

type Request={capabilityId:string;routeId:string;projectId:string;workerId:string;idempotencyKey:string;inputs:Record<string,string>;controls:Record<string,unknown>;elementInputs?:unknown;[key:string]:unknown};
const unanswered=new Map<string,Request>();
/* Each upload's own hash, kept from its answer: a later read that fails must not leave the new file id as its name. */
const uploaded=new Map<string,string>();
export async function uploadAsset(...args:Parameters<typeof upload>):Promise<Asset>{
  const asset=await upload(...args);
  if(asset.sha256)uploaded.set(asset.id,asset.sha256);
  return asset;
}

export async function sendRunOnce(call:Call,workspaceId:string,request:Request):Promise<Run>{
  /* What was pressed: the seed is rolled per press and the file ids are new per upload, so neither names it. */
  const files=await Promise.all(Object.entries(request.inputs).map(async([port,id])=>[port,uploaded.get(id)??(await call<Asset>(workspacePath(workspaceId,`assets/${id}`)).catch(()=>undefined))?.sha256??id]));
  const {seed:_seed,...controls}=request.controls;
  const press=JSON.stringify([workspaceId,request.projectId,request.workerId,request.capabilityId,request.routeId,controls,request.elementInputs??null,files]);
  const sent=unanswered.get(press)??request;
  try{
    const run=await call<Run>(workspacePath(workspaceId,"runs"),"POST",sent);
    unanswered.delete(press);return run;
  }catch(error){
    /* A refusal is an answer. No reply, or a server that broke off, leaves it open whether the run exists. */
    if(error instanceof ApiError&&error.status>0&&error.status<500)unanswered.delete(press);else unanswered.set(press,sent);
    throw error;
  }
}
