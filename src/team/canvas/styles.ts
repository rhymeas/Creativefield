/** Saved styles: a style is a named set of 2 to 30 pictures kept in the workspace's own
 *  elements (kind "style"), so every board and project can use it. The Style block trains its small LoRA on a saved
 *  style's pictures the first time; the run records its LoRA on the style (styleLora), and later uses load it on the
 *  same worker (Style LoRA, trained) instead of training again (src/capabilities/style-lora.ts). */
import {assetUrl,workspacePath,type Call} from "../api";
import {uploadAsset} from "./boards-api";
import {newStyleKey} from "../../capabilities/style-lora";
import type {BlockItem,MediaItem} from "./board";

/** A saved style learns from up to 30 pictures (saved from a selection on the board). */
export const MAX_STYLE_PICTURES=30;
export type StyleLora={key:string;workerId:string|null};
export type SavedStyle={id:string;name:string;assets:Array<{id:string;projectId:string|null}>;trained?:StyleLora};
type ElementRow={id:string;name:string;kind:string;settings?:{styleLora?:StyleLora};assets:Array<{id:string;project_id:string|null}>};

export async function listStyles(call:Call,workspaceId:string):Promise<SavedStyle[]>{
  const rows=await call<ElementRow[]>(workspacePath(workspaceId,"elements"));
  return rows.filter(row=>row.kind==="style"&&row.assets.length>=2)
    .map(row=>({id:row.id,name:row.name,assets:row.assets.map(asset=>({id:asset.id,projectId:asset.project_id})),...(row.settings?.styleLora?{trained:row.settings.styleLora}:{})}));
}
export async function saveStyle(call:Call,workspaceId:string,projectId:string,name:string,assetIds:readonly string[]):Promise<SavedStyle>{
  const made=await call<{id:string;name:string;assetIds:string[]}>(workspacePath(workspaceId,"elements"),"POST",{name,kind:"style",assetIds:[...assetIds]});
  return {id:made.id,name:made.name,assets:made.assetIds.map(id=>({id,projectId}))};
}

/** The pictures a Style block learns from: its saved style's (up to 30), when one is picked, otherwise the ones wired in. */
export function styleInputs(block:Pick<BlockItem,"block"|"params">,inputs:readonly MediaItem[],styles:readonly SavedStyle[]):MediaItem[]{
  if(block.block!=="style"||!block.params.style)return [...inputs];
  const saved=styles.find(style=>style.id===block.params.style);
  if(!saved)return [...inputs];
  return saved.assets.slice(0,MAX_STYLE_PICTURES).map((asset,index)=>({id:`style-${index}`,kind:"image",assetId:asset.id,x:0,y:0,w:1,h:1}));
}

/** A run takes pictures of its own project only, so a style saved in another project is copied in once (per session). */
const copies=new Map<string,string>();
export async function styleAssetsHere(call:Call,workspaceId:string,projectId:string,style:SavedStyle):Promise<string[]>{
  return Promise.all(style.assets.slice(0,MAX_STYLE_PICTURES).map(async(asset,index)=>{
    if(asset.projectId===projectId)return asset.id;
    const key=`${projectId}:${asset.id}`,known=copies.get(key);if(known)return known;
    const response=await fetch(assetUrl(workspaceId,asset.id),{credentials:"same-origin"});
    if(!response.ok)throw new Error(`A picture of the style "${style.name}" could not be read.`);
    const blob=await response.blob(),made=await uploadAsset(call,workspaceId,projectId,new File([blob],`${style.name}-${index+1}.png`,{type:blob.type||"image/png"}));
    copies.set(key,made.id);return made.id;
  }));
}

/** After a style's training run succeeded: the server checks the run and keeps its LoRA key on the style. */
export async function markStyleTrained(call:Call,workspaceId:string,styleId:string,runId:string):Promise<StyleLora|undefined>{
  const settings=await call<{styleLora?:StyleLora}>(workspacePath(workspaceId,`elements/${styleId}/style-lora`),"PUT",{runId});
  return settings.styleLora;
}
/** The workflow that loads a trained style instead of training it: an app-only image workflow whose control turns the
 *  style key into its LoRA file (by its manifest, not its id). */
export function trainedStyleModel<M extends {appOnly?:boolean;controls:Array<{binding?:{transform?:string}}>}>(ready:readonly M[]):M|undefined{
  return ready.find(m=>m.appOnly&&m.controls.some(c=>c.binding?.transform==="style_lora_file"));
}
/** How a Style block with a saved style runs: a trained style loads its LoRA on the worker that trained it (while that
 *  worker is ready for the trained workflow); otherwise it trains, under a fresh key the run then records. */
export function styleRun<M extends Parameters<typeof trainedStyleModel>[0][number]>(saved:SavedStyle|undefined,training:M,ready:readonly M[],readyWorker:(model:M,preferred?:string)=>string){
  if(!saved)return {model:training,workerId:readyWorker(training),trains:false as const};
  const trained=saved.trained&&trainedStyleModel(ready),onWorker=trained&&saved.trained!.workerId?readyWorker(trained,saved.trained!.workerId):"";
  if(trained&&onWorker===saved.trained!.workerId)return {model:trained,workerId:onWorker,styleKey:saved.trained!.key,trains:false as const};
  return {model:training,workerId:readyWorker(training),styleKey:newStyleKey(saved.id),trains:true as const};
}
