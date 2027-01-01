// A computer without the film models (2026-12-26): the Film Studio says so above the editor, with the app's one install
// offer (ToolInstallSlot), and tells the editor when the files are there. The film model is judged by what the editor
// itself can render with, as its refusal is (scripts/h3-editor-cf/cf_models.py); the picture model for first frames by
// its tool's files. Both are asked about, and installed on, the one ComfyUI that runs the editor.
import {useEffect,useRef,useState} from "react";
import {Notice} from "../ds";
import type {FilmTools} from "../capabilities/film-tools";
import type {CapabilityManifestV2,Readiness} from "../capabilities/types";
import {workspacePath,type Call,type Worker,type Workspace} from "../team/api";
import {inHiddenScreen} from "../team/kept-screens";
import {workerReadiness} from "../team/state";
import {installTarget,missingFiles} from "../team/tool-gap";
import {ToolInstallSlot} from "../team/ToolInstall";

/** What the open project films with: its own checkpoints, the chosen one (`profile`) and a chosen text encoder. */
export type FilmProject={profile?:string;checkpoints?:readonly {id?:string;unet?:string}[];models?:{clip?:string|null}};
/** The part of the editor's /h3take/api/projects answer that says whether it can film. */
export type EditorModels={profiles?:readonly {id?:string;available:boolean;/** Its prompt-only (fl2va) model, when installed. */unet_text?:string|null;lora?:string|null;missing?:readonly string[]}[];/** The model files ComfyUI lists. */checkpoints?:readonly string[];
  encoders?:{missing?:readonly string[];auto?:{text_encoder?:string|null};/** Small text encoders with an installed projection. */projections?:Record<string,readonly string[]>}};

const slashed=(file:string)=>file.replace(/\\/g,"/");

/** Judged as Render judges it: an own checkpoint or a small text encoder counts only when the project uses it. */
export function filmModelMissing(editor:EditorModels,project:FilmProject={}){
  const files=new Set((editor.checkpoints??[]).map(slashed));
  const own=project.checkpoints?.find(row=>!!row.id&&row.id===project.profile)?.unet;
  const usable=!!editor.profiles?.some(profile=>profile.available)||!!own&&files.has(slashed(own));
  const {missing=[],auto,projections={}}=editor.encoders??{},clip=project.models?.clip;
  // A 4B or 8B encoder with its projection stands in for the big text encoder the editor misses.
  const standIn=auto?.text_encoder===null&&!!clip&&Object.entries(projections).some(([file,list])=>slashed(file)===slashed(clip)&&list.length);
  return !usable||missing.length>(standIn?1:0);
}

/** A clip with only a prompt renders although the studio misses files: its profile has its fl2va, as the editor's
 *  own render picks it (cf_models.prompt_only_profile). */
export function promptOnlyRenders(editor:EditorModels,project:FilmProject={}){
  const takes=(editor.profiles??[]).filter(profile=>!!profile.unet_text&&!(profile.lora&&profile.missing?.includes(profile.lora)));
  const chosen=editor.profiles?.some(profile=>profile.id===project.profile);
  return (chosen?takes.some(profile=>profile.id===project.profile):takes.length>0)&&!filmModelMissing({...editor,profiles:[{available:true}]},project);
}

export type FilmOffer={tool:CapabilityManifestV2;what:string;readiness:Readiness;/** Only clips with a start picture or references wait for these files. */promptOnly?:boolean};
/** What to offer Install for: the film model first, then the picture model. Undefined when nothing is missing. */
export function filmModelOffer(tools:FilmTools,editorMissing:boolean,worker:Worker|undefined,promptOnly=false):FilmOffer|undefined{
  const tool=editorMissing?tools.film:tools.picture;
  if(!worker||!tool)return undefined;
  const readiness=workerReadiness(tool,worker);
  return missingFiles(readiness)?{tool,what:editorMissing?"film model":"picture model for first frames",readiness,...(editorMissing&&promptOnly?{promptOnly}:{})}:undefined;
}

/** What the film model notice adds: what still renders, and the missing files by name behind Details. */
export function filmNotice({what,readiness,promptOnly}:FilmOffer){
  if(what!=="film model")return undefined;
  const files=readiness.missing.filter(need=>need.kind==="model").map(need=>need.name);
  if(!files.length)return undefined;
  return {details:files.join("\n"),...(promptOnly?{title:`Clips with a start picture or references need ${files.length>1?"more files":"one more file"}`,
    text:`Clips with only a prompt render now. The others need the reference model (ref2va).`}:{})};
}

export const ASK_AGAIN_MS=5000,ASK_SLOWLY_MS=60_000;
const PROBE_AFTER_MS=4*60*1000;

/** Asks whether the studio can film until there is nothing left to say: every few seconds while the editor has no
 *  film model, slowly while only the picture model is missing, and not at all while the screen is hidden.
 *  Returns the way to stop. */
export function watchFilmModels({call,workspaceId,workerId,project,tools,hidden,pictureClosed,onFound,onArrived}:{call:Call;workspaceId:string;/** The ComfyUI that runs the editor. */workerId:string;project:string;tools:FilmTools;
  hidden:()=>boolean;pictureClosed:()=>boolean;onFound:(offer:FilmOffer|undefined,worker:Worker|undefined)=>void;/** Files arrived. */onArrived:()=>void}){
  let live=true,timer:ReturnType<typeof setTimeout>|undefined,filmMissing:boolean|undefined,offered:string|undefined;
  const editor=async<T,>(path:string)=>{
    const response=await fetch(`/h3-editor/${workspaceId}/h3take/api/${path}`,{credentials:"same-origin"});
    return response.ok?await response.json() as T:undefined;
  };
  let promptOnly=false;
  const askEditor=async()=>{
    promptOnly=false;
    const models=await editor<EditorModels>("projects");
    if(!models)throw new Error("The editor does not answer.");
    if(!filmModelMissing(models))return false;
    const open=await editor<FilmProject>(`project/${encodeURIComponent(project)}`);
    if(!filmModelMissing(models,open))return false;
    promptOnly=promptOnlyRenders(models,open);
    return true;
  };
  const later=(wait:number)=>{if(live)timer=setTimeout(()=>void ask(),wait);};
  const ask=async()=>{
    if(hidden()){later(ASK_AGAIN_MS);return;}
    try{
      const read=async()=>(await call<Worker[]>(workspacePath(workspaceId,"workers"))).find(worker=>worker.id===workerId);
      let found=await read();
      // Readiness counts only a recent check of ComfyUI.
      if(found&&Date.now()-new Date(found.checked_at??0).getTime()>PROBE_AFTER_MS){
        await call(workspacePath(workspaceId,`workers/${workerId}/probe`),"POST");
        found=await read();
      }
      const worker=found&&installTarget([found]);
      // The editor's project list is costly: once it can film it is not asked again.
      const missing=filmMissing===false?false:await askEditor();
      if(!live)return;
      const offer=filmModelOffer(pictureClosed()?{film:tools.film}:tools,missing,worker,promptOnly);
      onFound(offer,worker);
      if((filmMissing&&!missing)||(offered&&offered!==offer?.tool.id))onArrived();
      filmMissing=missing;offered=offer?.tool.id;
      if(missing)later(ASK_AGAIN_MS);
      else if(tools.picture&&!pictureClosed()&&(!worker||workerReadiness(tools.picture,worker).state!=="ready"))later(ASK_SLOWLY_MS);
    }catch{later(ASK_AGAIN_MS);}
  };
  void ask();
  return()=>{live=false;clearTimeout(timer);};
}

// "Not now" on the picture model is remembered in this browser: many people film without it.
const CLOSED_KEY="creativefield.film.picture-offer";
const wasClosed=()=>{try{return localStorage.getItem(CLOSED_KEY)==="closed";}catch{return false;}};

/** The install offer; on a card that cannot run the film model (`cardNote`) no download, only why. */
export function FilmOfferSlot({call,workspace,offer,worker,cardNote,onDismiss,onDone}:{call:Call;workspace:Workspace;offer:FilmOffer;worker:Worker;cardNote?:string;onDismiss?:()=>void;onDone:()=>void}){
  if(cardNote)return offer.what==="film model"?<Notice inline tone="info" title="Film Studio cannot make clips on this computer">{cardNote}</Notice>:null;
  return <ToolInstallSlot call={call} workspace={workspace} tool={offer.tool} what={offer.what} why={filmNotice(offer)} readiness={offer.readiness} workers={[worker]} onDismiss={onDismiss} onDone={onDone} onLine={()=>{}}/>;
}

export function FilmModels({call,workspace,workerId,project,tools,cardNote,onModels}:{call:Call;workspace:Workspace;workerId?:string;project:string;tools:FilmTools;cardNote?:string;/** Files arrived: the editor reads its models again. */onModels:()=>void}){
  const [found,setFound]=useState<{offer?:FilmOffer;worker?:Worker}>({});
  const [round,setRound]=useState(0);
  const [closed,setClosed]=useState(wasClosed);
  const marker=useRef<HTMLSpanElement>(null);
  const latest=useRef({tools,closed,onModels});
  latest.current={tools,closed,onModels};
  const admin=workspace.role==="admin";
  const ids=[tools.film?.id,tools.picture?.id].join();   // the manifests are new objects on every app render
  useEffect(()=>{
    if(!admin||!workerId)return;
    return watchFilmModels({call,workspaceId:workspace.id,workerId,project,tools:latest.current.tools,
      hidden:()=>document.hidden||inHiddenScreen(marker.current),pictureClosed:()=>latest.current.closed,
      onFound:(offer,worker)=>setFound({offer,worker}),onArrived:()=>latest.current.onModels()});
  },[call,workspace.id,workerId,project,admin,ids,round]);
  const {offer,worker}=found;
  const picture=!!offer&&offer.tool.id===tools.picture?.id;
  const close=()=>{try{localStorage.setItem(CLOSED_KEY,"closed");}catch{/* closed for this visit only */}setClosed(true);};
  return <>
    <span ref={marker} hidden/>
    {offer&&worker&&!(picture&&closed)&&<FilmOfferSlot key={offer.tool.id} call={call} workspace={workspace} offer={offer} worker={worker} cardNote={cardNote} onDismiss={picture?close:undefined} onDone={()=>{onModels();setRound(value=>value+1);}}/>}
  </>;
}
