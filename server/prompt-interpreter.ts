import {ownJob,ownPrompt} from "./comfy-prompt";
import {INTERPRETER,interpreterGraph,interpreterLines,interpreterSource,parseInterpreterAnswer,shotOf,type Said} from "../src/capabilities/prompt-interpreter";
import type {ApiGraph} from "../src/workflow/build";

/** Create Video's call of the prompt interpreter (src/capabilities/prompt-interpreter.ts) on the run's own ComfyUI
 *  worker, with the local writer the definition names. Like the Film Studio (cf_interpret.ensure) it reads only while
 *  the worker's queue is empty, so a submit never waits behind a running render; then the run goes on with the
 *  user's words alone. Readings are kept per workspace, worker and text, so the same text is read once. Submission
 *  calls it inside its transaction, so it waits at most SUBMIT_WAIT_MS there. Never throws. */

const READ=new Map<string,Said>();
const KEEP=200;
export const SUBMIT_WAIT_MS=20000;

type Fetch=typeof fetch;

async function json(fetcher:Fetch,url:string,init?:RequestInit,timeoutMs=5000):Promise<any>{
  const response=await fetcher(url,{...init,signal:AbortSignal.timeout(timeoutMs),redirect:"error"});
  if(!response.ok)throw new Error(`${response.status}`);
  return await response.json();
}

/** The reading for the graph's shot text, from the cache or the worker; undefined when there is nothing to read, the
 *  worker is busy or has no writer model, or no usable answer came in time. */
export async function readShot(origin:string,graph:ApiGraph,options:{fetcher?:Fetch;waitMs?:number;scope?:string}={}):Promise<Said|undefined>{
  const shot=shotOf(graph);
  if(!shot)return undefined;
  /* Kept per workspace and worker: one workspace's reading is never handed to another. */
  const source=interpreterSource(shot.text),key=[options.scope??"",origin,shot.first?1:0,source].join("\u0000");
  const kept=READ.get(key);
  if(kept)return kept;
  const fetcher=options.fetcher??fetch,base=origin.replace(/\/+$/,"");
  try{
    const queue=await json(fetcher,`${base}/queue`);
    if((queue?.queue_running?.length??0)>0||(queue?.queue_pending?.length??0)>0)return undefined;
    const names:string[]=(await json(fetcher,`${base}/object_info/CLIPLoader`))?.CLIPLoader?.input?.required?.clip_name?.[0]??[];
    const model=INTERPRETER.models.find(name=>names.includes(name));
    if(!model)return undefined;
    const queued=await json(fetcher,`${base}/prompt`,{method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify(ownPrompt(interpreterGraph(model,shot.text,shot.first),"prompt-interpreter"))});
    if(!queued?.prompt_id)return undefined;
    return await ownJob<Said|undefined>(base,queued.prompt_id,fetcher,async over=>{
    const until=Date.now()+(options.waitMs??90000);
    while(Date.now()<until){
      await new Promise(resolve=>setTimeout(resolve,500));
      const entry=(await json(fetcher,`${base}/history/${encodeURIComponent(queued.prompt_id)}`).catch(()=>({})))?.[queued.prompt_id];
      if(!entry)continue;
      if(entry.status?.status_str==="error"){over();return undefined;}
      const text=entry.outputs?.["4"]?.text?.[0];
      if(typeof text!=="string")continue;
      over();
      const data=parseInterpreterAnswer(text);
      if(!data)return undefined;
      const said:Said={for:source,lines:interpreterLines(data),model,version:INTERPRETER.version};
      READ.set(key,said);
      if(READ.size>KEEP)READ.delete(READ.keys().next().value!);
      return said;
    }
    return undefined;
    });
  }catch{
    return undefined;
  }
  return undefined;
}
