import {HttpError} from "../auth";
import {ownJob,ownPrompt} from "../comfy-prompt";
import type {AiTextProvider,AiTextRequest,AiTextResult} from "../ai-text";

export type Worker={origin:string;api_prefix:string};

/** The one local text model (user 2026-12-02: as few parallel language models as possible): the prompt expander's
 *  Qwen3.5 9B (server/prompt-expander.ts). Every local text task uses it on any worker that has it. */
export const SHARED_TEXT_MODEL={clip:"qwen3.5_9b_prompt_upsampler_w4a8.safetensors",type:"flux3"};
/** ComfyUI's own TextGenerate node with a Qwen3 text model the worker already has: the shared model first; the smaller
 *  ones only on a computer where no worker has it. */
export const COMFY_PLANNERS=[SHARED_TEXT_MODEL,{clip:"qwen_3_4b.safetensors",type:"flux2"},{clip:"qwen3vl_8b_int8_convrot.safetensors",type:"qwen_image"}];
const NO_TEXT_MODEL="Local text needs ComfyUI's TextGenerate node and a Qwen3 text model (qwen_3_4b.safetensors).";
const DEFAULT_MAX_TOKENS=1400;

/** TextGenerate has one prompt slot, so the system instruction and the user turn travel together. */
export function textGraph(pick:{clip:string;type:string},prompt:string,maxTokens:number){
  return {
    "1":{class_type:"CLIPLoader",inputs:{clip_name:pick.clip,type:pick.type,device:"default"}},
    "2":{class_type:"TextGenerate",inputs:{clip:["1",0],prompt,max_length:maxTokens,sampling_mode:"off",thinking:false}},
    "3":{class_type:"PreviewAny",inputs:{source:["2",0]}},
  };
}

/** Asks a local ComfyUI worker to write text. The only text path that needs no key and no network. */
export async function comfyGenerate(worker:Worker,prompt:string,maxTokens=DEFAULT_MAX_TOKENS,/** Use only this text model. */only?:string):Promise<{model:string;text:string}>{
  const api=`${worker.origin}${worker.api_prefix??""}`;
  const json=async(path:string,init?:RequestInit)=>{
    const response=await fetch(`${api}${path}`,{...init,signal:AbortSignal.timeout(30000),redirect:"error"});
    if(!response.ok)throw new HttpError(503,`ComfyUI answered ${response.status}.`);
    return await response.json() as any;
  };
  const loader=await json("/object_info/CLIPLoader").catch(()=>null),generator=await json("/object_info/TextGenerate").catch(()=>null);
  const names:string[]=loader?.CLIPLoader?.input?.required?.clip_name?.[0]??[];
  const pick=COMFY_PLANNERS.find(candidate=>(!only||candidate.clip===only)&&names.includes(candidate.clip));
  if(!generator?.TextGenerate||!pick)throw new HttpError(503,NO_TEXT_MODEL);
  const queued=await json("/prompt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(ownPrompt(textGraph(pick,prompt,maxTokens),"text"))});
  if(!queued?.prompt_id)throw new HttpError(503,"ComfyUI did not accept the text request.");
  return ownJob(api,queued.prompt_id,fetch,async over=>{
    const until=Date.now()+180000;
    while(Date.now()<until){
      await new Promise(resolve=>setTimeout(resolve,1500));
      const entry=(await json(`/history/${encodeURIComponent(queued.prompt_id)}`))?.[queued.prompt_id];
      if(entry?.status?.status_str==="error"){over();throw new HttpError(503,"ComfyUI failed while writing text.");}
      const text=entry?.outputs?.["3"]?.text?.[0];
      if(typeof text==="string"){over();return {model:`ComfyUI TextGenerate · ${pick.clip.replace(/\.safetensors$/,"")}`,text};}
    }
    throw new HttpError(503,"Local text took longer than three minutes. Nothing was changed.");
  });
}

export const localComfyProvider:AiTextProvider={
  id:"local-comfy",
  async generate(request:AiTextRequest,context):Promise<AiTextResult>{
    if(request.images?.length)throw new HttpError(503,"Local ComfyUI text cannot read images yet.");
    /* The first local worker that has a Qwen text model writes the text; one without it, or offline, is skipped. */
    const workers=(await context.pool.query("SELECT origin,api_prefix FROM workers WHERE workspace_id=$1 AND enabled=true AND kind='local' ORDER BY checked_at DESC NULLS LAST,id",[request.workspaceId])).rows as Worker[];
    if(!workers.length)throw new HttpError(503,"Local text needs an enabled ComfyUI worker.");
    let reason=NO_TEXT_MODEL;
    /* First the shared model on whichever worker has it, then any Qwen text model, so one model serves every task. */
    for(const only of [SHARED_TEXT_MODEL.clip,undefined])for(const worker of workers){
      try{const answer=await comfyGenerate(worker,`${request.system}\n\n${request.prompt}`,request.maxTokens,only);return {provider:"local-comfy",model:answer.model,text:answer.text};}
      catch(error){reason=(error as Error).message;if(reason!==NO_TEXT_MODEL&&!/fetch failed|ECONNREFUSED|answered 5\d\d|aborted|timeout/i.test(reason))throw error;}
    }
    throw new HttpError(503,reason);
  },
};
