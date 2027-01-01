/* The model a person picked in a model menu, remembered per task on this device. The default rule reads it
   (`defaultModel`, src/capabilities/tasks.ts): it holds as long as the model is still offered. */
import {isCreateVideoWorkflow} from "../capabilities/surfaces";
import {isEffectClips,type ModelPrefs,type TaskId} from "../capabilities/tasks";
import type {CapabilityManifestV2} from "../capabilities/types";
import {imageTabFor} from "./navigation";

const KEY="cf.modelChoice";

export function rememberedModels():NonNullable<ModelPrefs["choices"]>{
  try{return JSON.parse(localStorage.getItem(KEY)??"null")??{};}catch{return {};}
}
export function rememberTaskModel(task:TaskId,id:string){
  try{localStorage.setItem(KEY,JSON.stringify({...rememberedModels(),[task]:id}));}catch{/* private window: the choice lasts this page only */}
}
/** A pick on an Image tab: the tab of the model that was showing names the task. */
export function rememberImageModel(showing:string,picked:string){
  const tab=imageTabFor(showing,"image");
  rememberTaskModel(tab==="angles"?"image.angles":tab==="relight"?"image.relight":"image.create",picked);
}
/** A pick in the video panel's model menu; only Create Video keeps one, other video tools have their own setups. */
export function rememberVideoModel(catalogue:readonly CapabilityManifestV2[],picked:string){
  const manifest=catalogue.find(item=>item.id===picked);
  if(manifest&&isCreateVideoWorkflow(manifest)&&!isEffectClips(picked))rememberTaskModel("video.create",picked);
}
