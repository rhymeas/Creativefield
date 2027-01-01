import type {CapabilityManifestV2,Invocation,WorkerInventory} from "../capabilities/types";
import {afterResponse,answerLocally,restoreFor,trackWrite} from "./browser-library";
export type User={id:string;email:string;localSingleUser?:boolean;/** A hosted try-out visitor: their own guest workspace, no password, Comfy Cloud with their own key. */guest?:boolean;/** Hosted: this server offers real accounts (Supabase). */accounts?:boolean;/** Hosted: this guest is a signed-in account. */account?:boolean;/** Studio (tool screens) or Simple (chat),. */workspaceMode?:WorkspaceMode;/** Technical parts (node graph, workers, provider keys) are shown; read only in navigation. */developerMode?:boolean;/** Opt-in: the next picture starts while the last one's faces are searched. */fastNextRun?:boolean;/** Installed app: anonymous totals may be sent (off by default). */helpImprove?:boolean};
export type WorkspaceMode="studio"|"simple"|"canvas";
/** A visitor's own Comfy Cloud key stays in this browser. It goes with every API call in one header and the server only holds it in memory. */
export const CLOUD_KEY_STORAGE="creativefield.comfy-cloud-key";
export function storedCloudKey():string{try{return localStorage.getItem(CLOUD_KEY_STORAGE)??"";}catch{return "";}}
export function storeCloudKey(key:string){try{if(key)localStorage.setItem(CLOUD_KEY_STORAGE,key);else localStorage.removeItem(CLOUD_KEY_STORAGE);}catch{/* storage may be unavailable */}}
/** Whose data this browser holds (browser-owner.ts). The key goes out with this name, so a server never adopts it for anybody else. */
export const OWNER_STORAGE="creativefield.browser-owner";
export type BrowserOwner={id:string;local:boolean};
export function storedOwner():BrowserOwner|null{try{return JSON.parse(localStorage.getItem(OWNER_STORAGE)??"null") as BrowserOwner|null;}catch{return null;}}
/** Keeps a key the server just accepted, unless somebody else signed in to this browser since it was sent by `owner`. */
export function keepCloudKeyOf(owner:string|undefined,key:string):boolean{if(storedOwner()?.id!==owner)return false;storeCloudKey(key);return true;}
export type Workspace={id:string;name:string;role:"admin"|"creator"|"viewer"};
export type Project={id:string;name:string;description?:string};
export type Asset={id:string;project_id:string|null;name:string;media_type:string;content_type:string;sha256?:string;bytes:string;created_at:string;parent_id:string|null;metadata?:Record<string,unknown>};
export type AssetPage={items:Asset[];nextCursor:string|null;pendingDeletion?:{id:string;name:string}};
export type ReusableElement={id:string;name:string;kind:"character"|"product"|"environment"|"voice"|"style"|"material";description:string;created_at:string;asset_ids:string[];assets:Asset[]};
export type CharacterReference={ordinal:number;assetId:string;assetProjectId:string|null;assetSha256:string;assetMediaType:string;assetContentType:string;assetBytes:number|string;assetMetadata:Record<string,unknown>};
export type CharacterVoiceProfile={assetId:string;assetSha256:string;transcript:string;description:string;language:string;engine:string;model:string;updatedAt:string};
export type CharacterRecord={id:string;projectId:string;elementId:string;name:string;description:string;createdAt:string;voice?:CharacterVoiceProfile;usage?:{referenceRuns:number;completedShots:number};referencePack:{version:1;references:CharacterReference[]}};
export type CreatedCharacter=CharacterRecord&{repeated:boolean};
export type Worker={id:string;name:string;enabled:boolean;origin:string;checked_at:string|null;inventory:WorkerInventory|null;can_start?:boolean;/** This app is starting it again (server/worker-revive.ts). */being_started?:boolean;managed_family?:"default"|"hyperflow";breaker?:{state:"closed"|"broken"|"trial"|"unreachable";reason?:string};supervisor?:{state:"starting"|"running"|"restarting"|"given_up"|"silent";at:string;restarts:number;reason?:string}};
export type Run={id:string;project_id:string;/** A chat or board turn's short title from the text model (server/turn-titles.ts); '' when it could not name it. */turn_title?:string|null;worker_id?:string|null;created_by:string;capability_id:string;capability_version:string;state:string;error:string|null;remote_id?:string|null;transport?:string;output_ids:string[];/** Earlier asset IDs superseded by a later refinement or stitch in this run (oldAssetId -> winningAssetId). */replaced_outputs?:Record<string,string>;/** True while a fresh background face-refine is still running after publication. */refining?:boolean;/** After "Try again" (server/retry-run.ts): the run pressed on, and that one with every earlier one, newest first. Run lists and the retry answer. */retryOf?:string|null;retryOfAll?:string[]|null;/** Set when the winning output was produced by a chained follow-up model (e.g. Stage 2 character-sheet rebuild). */output_capability_id?:string|null;output_content_type?:string|null;/** Width / height of the first output, when known: the tile keeps its shape before the media loads. */output_aspect?:number|null;/** The video Finish it asked for ("normal": a draft), in run lists. */quality?:string|null;scene?:number|null;shot?:number|null;take?:number|null;created_at:string;updated_at:string;invocation?:Pick<Invocation,"controls"|"inputs"> & Partial<Omit<Invocation,"controls"|"inputs">>;/** Model files the pinned workflow needs, filled by the run detail. */models?:string[];/** Output files with measured shape and provenance, filled by the run detail. */outputs?:Array<{id:string;content_type?:string|null;bytes?:string|number;width?:number;height?:number;durationSeconds?:number;metadata?:Record<string,unknown>}>};
export class ApiError extends Error {constructor(readonly status:number,message:string){super(message);}}
export type RequestOptions={signal?:AbortSignal;timeoutMs?:number;/** The request outlives the page (closing the window). */keepalive?:boolean};
/** JSON bodies say so; a browser signed in to Comfy Cloud sends its key. Nothing else is added. */
function requestHeaders(body:unknown):Record<string,string>|undefined{
  const key=storedCloudKey(),owner=storedOwner()?.id,headers:Record<string,string>={...(body===undefined||body instanceof FormData?{}:{"Content-Type":"application/json"}),...(key?{"X-Comfy-Cloud-Key":key,...(owner?{"X-Comfy-Cloud-Key-Owner":owner}:{})}:{})};
  return Object.keys(headers).length?headers:undefined;
}
export async function request<T>(path:string,method="GET",body?:unknown,options:AbortSignal|RequestOptions={}):Promise<T>{
  const done=trackWrite(method);
  try{return await send<T>(path,method,body,options);}finally{done();}
}
/* A single-person install has no sign-in, so a stale session (another CreativeField on this computer, a reinstall
   with a new database;, seen 2026-12-10) must never leave writes refused: the app drops the session, gets a
   fresh one and repeats the request once. Never on a hosted or team server, where the session is a guest or a sign-in. */
let renewing:Promise<boolean>|undefined;
function renewLocalSession(){
  renewing??=(async()=>{
    try{
      /* /auth/me itself hands out a fresh session when the cookie is stale. Never sign out here: that deleted the
         session other requests of this page were using at that moment, and they failed in turn (2026-12-10). */
      const me=await fetch("/api/v1/auth/me",{credentials:"same-origin"}).then(r=>r.ok?r.json():null).catch(()=>null);
      return !!me?.localSingleUser;
    }finally{setTimeout(()=>{renewing=undefined;},5000);}
  })();
  return renewing;
}
/** Starting a run may first read the prompt or find an object by name on the server. Giving up earlier here would leave
    a run that starts unseen. */
const RUN_SUBMIT_MS=60_000;
async function send<T>(path:string,method:string,body:unknown,options:AbortSignal|RequestOptions):Promise<T>{
  if(!path.startsWith("/")||path.startsWith("//"))throw new Error("Use a same-origin API path");
  const local=await answerLocally(path,method,body);if(local!==undefined)return local as T;
  ({path,body}=await restoreFor(path,method,body,request));
  const config:RequestOptions=options instanceof AbortSignal?{signal:options}:options;
  const signal=config.signal??AbortSignal.timeout(config.timeoutMs??(method==="POST"&&path.endsWith("/runs")?RUN_SUBMIT_MS:30000));
  const go=async()=>{
    try {return await fetch(`/api/v1${path}`,{method,credentials:"same-origin",headers:requestHeaders(body),body:body instanceof FormData?body:body===undefined?undefined:JSON.stringify(body),signal,keepalive:config.keepalive});}
    catch(e){if(config.signal?.aborted)throw e;throw new ApiError(0,"Team server unavailable. No job is submitted to another service.");}
  };
  let response=await go();
  if(response.status===401&&!path.startsWith("/auth/")&&await renewLocalSession())response=await go();
  const content=await response.json().catch(()=>null);
  if(!response.ok)throw new ApiError(response.status,content?.error??`Request failed (${response.status})`);
  return afterResponse(path,method,body,content as T,request);
}
export const workspacePath=(id:string,tail:string)=>`/workspaces/${encodeURIComponent(id)}/${tail}`;
/** Where AI text runs: ready, needs a key, or needs a Codex sign-in. A key never travels here. */
export type AiTextProviderState="ready"|"needs_key"|"needs_sign_in";
export type AiTextProviderStatus={id:"local-comfy"|"openai-compatible"|"chatgpt";label:string;state:AiTextProviderState;detail:string};
export type AiTextSettings={providers:AiTextProviderStatus[];active?:AiTextProviderStatus["id"]};
export const loadAiText=(call:Call,workspace:string)=>call<AiTextSettings>(workspacePath(workspace,"ai-text"));
export const chooseAiText=(call:Call,workspace:string,providerId:AiTextProviderStatus["id"])=>call<AiTextSettings>(workspacePath(workspace,"ai-text"),"POST",{providerId});
export const aiTextStateLabel=(state:AiTextProviderState)=>state==="ready"?"Ready":state==="needs_key"?"Needs a key":"Sign in needed";
export const assetUrl=(workspace:string,id:string,download=false)=>`/api/v1${workspacePath(workspace,`assets/${encodeURIComponent(id)}/content`)}${download?"?download=1":""}`;
/** A small copy of a picture for tiles; the full file stays at `assetUrl` (the viewer reads it from `data-preview-src`). */
export const assetThumbUrl=(workspace:string,id:string,width:160|320|640=640)=>`${assetUrl(workspace,id)}?w=${width}`;
/** The exact delivery profiles the team server can make. They are fixed, never chosen by the browser. */
export type ExportProfileId="mp4-h264-720p24"|"mp4-h264-1080p24";
/** Makes a new muted MP4 asset from a finished video and returns it. Encoding can take minutes, so this waits longer than a normal call. */
export const exportAssetMp4=(call:Call,workspace:string,assetId:string,profileId:ExportProfileId)=>call<Asset>(workspacePath(workspace,`assets/${encodeURIComponent(assetId)}/exports`),"POST",{profileId},{timeoutMs:5*60_000});
/** Every tool, the free input and the Simple chat post runs here (DOC-1752 R02). */
export const postRun=(call:Call,workspace:string,body:unknown)=>call<Run>(workspacePath(workspace,"runs"),"POST",body);
export type Catalogue=CapabilityManifestV2[];
/** Sent on `window` when this computer renewed an expired session by itself (TeamShell): live feeds that were turned
 *  away while it was expired, such as the jobs stream, connect again. */
export const SESSION_RENEWED="cf-session-renewed";
export type Call=<T>(path:string,method?:string,body?:unknown,options?:RequestOptions)=>Promise<T>;
export function mergeAssets(...groups:Asset[][]):Asset[]{return [...new Map(groups.flat().map(a=>[a.id,a])).values()];}
/** Pin restored references even when they no longer occur on the first page. */
export async function composerAssets(call:Call,workspace:string,project:string,selected:string[]):Promise<AssetPage>{
  const page=await call<AssetPage>(workspacePath(workspace,`assets?projectId=${project}`));
  const absent=[...new Set(selected)].filter(id=>!page.items.some(a=>a.id===id));
  const pinned=await Promise.all(absent.map(async id=>{
    try{const a=await call<Asset>(workspacePath(workspace,`assets/${encodeURIComponent(id)}`));return a.project_id===project?a:null;}
    catch(e){if(e instanceof ApiError&&e.status===404)return null;throw e;}
  }));
  return {...page,items:mergeAssets(page.items,pinned.filter((a):a is Asset=>!!a))};
}
/** Load run outputs in batches, including files beyond the first Library page. */
export async function composerResultAssets(call:Call,workspace:string,project:string,ids:string[]):Promise<Asset[]>{
  const unique=[...new Set(ids)],batches:Array<Promise<{items:Asset[]}>>=[];
  for(let i=0;i<unique.length;i+=200)batches.push(call<{items:Asset[]}>(workspacePath(workspace,'assets/lookup'),'POST',{projectId:project,ids:unique.slice(i,i+200)}));
  return mergeAssets(...(await Promise.all(batches)).map(batch=>batch.items));
}

/** A single multipart field for file and mask-sequence endpoints. */
export function assetForm(file:File){
  const form=new FormData();
  form.append("file",file);
  return form;
}

/** Screens decide which inputs they accept. All ordinary project files use one wire format. */
export function uploadAsset(call:Call,workspace:string,projectId:string,file:File,options:{
  kind?:"image"|"video"|"audio"|"mask"|"layer"|"model3d";
  parentId?:string;
  intermediate?:boolean;
  purpose?:"editor-document";
}={}){
  const query=new URLSearchParams({projectId});
  if(options.kind)query.set("kind",options.kind);
  if(options.parentId)query.set("parentId",options.parentId);
  const purpose=options.intermediate?"intermediate":options.purpose;
  if(purpose)query.set("purpose",purpose);
  return call<Asset>(workspacePath(workspace,`assets?${query}`),"POST",assetForm(file));
}
