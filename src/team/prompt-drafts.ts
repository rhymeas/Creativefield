/** Words typed into Image or Create Video and not sent yet, per project and place. They are kept on the server
 *  (server/prompt-drafts.ts), not in the browser: the desktop app may open on another port at its next start, where the
 *  browser's storage is empty. They come back into an empty box without a question; signing out removes them. */
import {useEffect,useRef,useState,type Dispatch,type MutableRefObject,type SetStateAction} from "react";
import type {CapabilityManifestV2} from "../capabilities/types";
import type {ImageDraft} from "../image/image-state";
import {workspacePath,type Call} from "./api";
import {acceptsWork} from "./simple/unsent";

export type PromptPlace={workspaceId:string;projectId:string;/** "video" or "image.<tab>". */place:string};
const WAIT_MS=300,MAX_WAIT_MS=1000,RETRY_MS=1000;
const path=({workspaceId,projectId,place}:PromptPlace)=>workspacePath(workspaceId,`projects/${projectId}/prompt-drafts/${place}`);
const latest=new Map<string,string>(),timers=new Map<string,ReturnType<typeof setTimeout>>(),sending=new Map<string,Promise<unknown>>();
/* `changes` counts what happened on this side, so a late answer is known to be old. `unsaved` holds what the server
   has not confirmed yet, with the time of its first change. */
const changes=new Map<string,number>(),unsaved=new Map<string,{call:Call;since:number}>();

async function put(call:Call,key:string,options?:{keepalive:true}){
  if(!acceptsWork())return;
  const prompt=latest.get(key)??"";
  await call(key,"PUT",{prompt},options);
  if((latest.get(key)??"")===prompt)unsaved.delete(key);
}
/* One write after the other per place, so an older text never lands on a newer one. A failed write is tried once more;
   after that the next key press or leaving the page writes it. */
function write(call:Call,key:string){
  clearTimeout(timers.get(key));timers.delete(key);
  sending.set(key,(sending.get(key)??Promise.resolve()).then(()=>put(call,key))
    .catch(()=>new Promise(resolve=>setTimeout(resolve,RETRY_MS)).then(()=>put(call,key))).catch(()=>{}));
}
function changed(call:Call,key:string,prompt:string,since=Date.now()){
  latest.set(key,prompt);changes.set(key,(changes.get(key)??0)+1);unsaved.set(key,{call,since});
}
export function keepPrompt(call:Call,at:PromptPlace,prompt:string){
  const key=path(at),since=(timers.has(key)?unsaved.get(key)?.since:undefined)??Date.now();
  changed(call,key,prompt,since);clearTimeout(timers.get(key));
  timers.set(key,setTimeout(()=>write(call,key),Math.max(0,Math.min(WAIT_MS,since+MAX_WAIT_MS-Date.now()))));
}
/** A run started with what stood in the box: that is no draft any more. Words typed since are one. */
export function sentPrompt(call:Call,at:PromptPlace,box:string){
  const key=path(at),kept=latest.get(key);
  if(kept!==undefined&&kept.trim()&&kept.trim()===box.trim()){changed(call,key,"");write(call,key);}
  else changes.set(key,(changes.get(key)??0)+1);
}
/** The kept words. Empty when the box was typed in or a run started while the answer was on its way. */
export async function readPrompt(call:Call,at:PromptPlace):Promise<string>{
  const key=path(at),before=changes.get(key)??0;
  await sending.get(key);
  if(timers.has(key)||unsaved.has(key))return latest.get(key)??"";
  const {prompt}=await call<{prompt:string}>(key);
  if((changes.get(key)??0)!==before)return "";
  latest.set(key,prompt);return prompt;
}
/* Closing the window or the tab: what is not confirmed yet goes out at once and outlives the page. */
if(typeof window!=="undefined")window.addEventListener("pagehide",()=>{
  for(const [key,{call}] of unsaved){clearTimeout(timers.get(key));timers.delete(key);void put(call,key,{keepalive:true}).catch(()=>{});}
});
/** A kept prompt fills a box that is empty or still holds the workflow's own words; it never replaces anything else. */
export const fillsBox=(box:unknown,own:unknown)=>{const text=String(box??"");return !text.trim()||text===String(own??"");};

export function useKeptPrompt(call:Call,at:PromptPlace|undefined,workflowId:string|undefined,restore:(prompt:string)=>void){
  const latestRestore=useRef(restore);latestRestore.current=restore;
  useEffect(()=>{
    if(!at||!workflowId)return;let current=true;
    void readPrompt(call,at).then(prompt=>{if(current&&prompt)latestRestore.current(prompt);},()=>{});
    return()=>{current=false;};
  },[at&&path(at),workflowId]);
  return {keep:(prompt:string)=>{if(at)keepPrompt(call,at,prompt);},sent:(prompt:string)=>{if(at)sentPrompt(call,at,prompt);}};
}

/** The same for the Image screen, whose draft lives in the workspace. */
export function useImagePromptDraft(call:Call,at:PromptPlace|undefined,projectId:string|undefined,manifest:CapabilityManifestV2|undefined,setDraft:Dispatch<SetStateAction<ImageDraft>>,memory:MutableRefObject<Record<string,ImageDraft>>){
  /* Another project: its predecessor's words leave before the screen is drawn again, so nothing of the new project
     ever starts from them. */
  const [shown,setShown]=useState(projectId);
  if(projectId&&shown!==projectId){
    setShown(projectId);
    if(shown){
      memory.current={};
      setDraft(draft=>({...draft,controls:{...draft.controls,prompt:String(manifest?.controls.find(control=>control.id==="prompt")?.default??"")}}));
    }
  }
  const kept=useKeptPrompt(call,at,manifest?.id,prompt=>setDraft(draft=>{
    if(!manifest||!fillsBox(draft.controls.prompt,manifest.controls.find(control=>control.id==="prompt")?.default))return draft;
    return memory.current[manifest.id]={...draft,controls:{...draft.controls,prompt}};
  }));
  return {sent:kept.sent,change:(before:ImageDraft,after:ImageDraft)=>{if(after.controls.prompt!==before.controls.prompt)kept.keep(String(after.controls.prompt??""));}};
}
