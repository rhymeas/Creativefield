/* Short titles for chat and board turns (user direction 2026-12-04: "use our internal LLM to auto create titles of the
   sections instead of using the prompt as the title"). A server loop, so every run filed under a chat or board gets
   one, whoever sent it and whether or not a tab stays open.

   Stall rule (Nothing stays stuck, CONVE-2997): sign of life = the text model's answer; limit = 25 s per title and two
   tries per prompt; when exceeded the turn gets '' (no title) and keeps the screen's short cut of its prompt. The loop
   waits while any run is queued, submitting or running. No local text model writes titles: the 9B model stayed loaded on
   the HyperFlow worker and the next video upscale failed for memory (user 2026-12-04, runs d7bcae79 and 8363c22d; "do we
   have something smaller ... with super little memory?"). A local workspace's turns get '' and the screen's rule title. */
import type {Pool} from 'pg';
import {aiTextSettings,generateText} from './ai-text';

const TICK_MS=15_000,ANSWER_MS=25_000,MAX_TRIES=2,PER_TICK=6;
const SYSTEM=`You name one step of a person's picture or video work. Read what they asked and answer with a short title of 2 to 5 words that says what was made or changed, like "Navy wool jacket", "Rainy cafe portrait" or "Jacket in forest green". Sentence case, no quotes, no full stop, no emoji, no model names. Answer with the title only.`;

/** Small words a cut leaves hanging ("photograph of the"). */
const HANGING=/^(a|an|the|of|in|on|at|to|with|and|or|by|for|from|inside|into|while|keeping|preserving)$/i;

/** The model's answer as a title: its first phrase on one line (models often go on: "Navy jacket, preserving the
 *  folds"), no quotes or end punctuation, at most 6 words and 60 characters, never ending on a small word. */
export function cleanTitle(answer:string):string{
  const line=(answer.split(/\r?\n/).map(part=>part.trim()).find(Boolean)??'').replace(/^(title\s*:\s*)/i,'').replace(/^["'“”‘’*\s]+/,'');
  const phrase=(line.split(/[,;:.!?](?:\s|$)|\s[-–—]\s/)[0]??'').replace(/["'“”‘’*.!?\s]+$/,'');
  const words=phrase.split(/\s+/).filter(Boolean).slice(0,6);
  while(words.length>1&&HANGING.test(words.at(-1)!))words.pop();
  const title=words.join(' ');
  if(!title||title.length>60)return '';
  return title[0].toUpperCase()+title.slice(1);
}

type Pending={workspace_id:string;thread_id:string;prompt:string};

export function startTurnTitles(pool:Pool,{name=generateText,tick=TICK_MS}:{name?:typeof generateText;tick?:number}={}){
  const tries=new Map<string,number>();
  let busy=false,stopped=false;
  /* Only a text provider that holds no memory here (an API) writes titles; a workspace on its local ComfyUI keeps the
     screen's rule title (shortTitle in src/team/simple/threads.ts): no model, no memory, under a millisecond. */
  const title=async(row:Pending,chosen:Parameters<typeof generateText>[0]):Promise<string|undefined>=>{
    try{
      const answer=await Promise.race([name(chosen,{workspaceId:row.workspace_id,system:SYSTEM,prompt:row.prompt.slice(0,2000),maxTokens:24},{pool}),
        new Promise<never>((_,reject)=>setTimeout(()=>reject(new Error('The text model took too long.')),ANSWER_MS))]);
      return cleanTitle(answer.text)||undefined;
    }catch{return undefined;/* a later tick */}
  };
  const once=async()=>{
    if(busy||stopped)return;busy=true;
    try{
      const working=(await pool.query("SELECT 1 FROM runs WHERE state IN ('queued','submitting','running') LIMIT 1")).rowCount;
      if(working)return;
      const rows=(await pool.query<Pending>(`SELECT workspace_id,thread_id,invocation->'controls'->>'prompt' AS prompt FROM runs
        WHERE thread_id IS NOT NULL AND turn_title IS NULL AND deleted_at IS NULL AND length(trim(coalesce(invocation->'controls'->>'prompt','')))>0
        GROUP BY workspace_id,thread_id,invocation->'controls'->>'prompt' ORDER BY max(created_at) DESC LIMIT ${PER_TICK}`)).rows;
      for(const row of rows){
        if(stopped)return;
        const chosen=(await aiTextSettings(pool,row.workspace_id)).active,local=!chosen||chosen==='local-comfy';
        const key=`${row.thread_id}:${row.prompt}`,made=local?undefined:await title(row,chosen!);
        const tried=(tries.get(key)??0)+1;tries.set(key,tried);
        if(made===undefined&&!local&&tried<MAX_TRIES)continue;
        await pool.query(`UPDATE runs SET turn_title=$4 WHERE workspace_id=$1 AND thread_id=$2 AND invocation->'controls'->>'prompt'=$3 AND turn_title IS NULL`,[row.workspace_id,row.thread_id,row.prompt,made??'']);
        tries.delete(key);
        if(made===undefined&&!local)console.warn(`turn-titles: no title for a turn in chat ${row.thread_id}; it keeps the short cut of its prompt.`);
      }
    }catch(error){console.warn(`turn-titles: ${(error as Error).message}`);}
    finally{busy=false;}
  };
  const timer=setInterval(()=>void once(),tick);timer.unref?.();
  return {once,stop:()=>{stopped=true;clearInterval(timer);}};
}
