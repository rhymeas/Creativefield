/** What a free-input request becomes (, CONVE-2707).
 *  Studio's free input and the Simple chat decide here which model takes a request and with which draft;
 *  the request body then comes from the same builders the tool tiles use (`imageRunBodies`, `videoRunBody`).
 *  Pure: no storage, network, navigation or React state. */
import {assetMatchesPort} from "../../capabilities/assets";
import {isCreateVideoWorkflow} from "../../capabilities/surfaces";
import {isFlashVideoCreate,routeImageToVideo,routeTask} from "../../capabilities/tasks";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {defaultImageDraft,imageRunBodies,type ImageDraft} from "../../image/image-state";
import type {Asset} from "../api";
import {isMaskedEdit} from "../masked-state";
import {imageTabTarget} from "../navigation";
import {defaultDraft,submissionIntent,type Draft} from "../state";
import {isMotionTransfer} from "../transform-video-state";
import {videoManifest,videoRunBody,type VideoRunRequest} from "../video-request";
import {intentImageReferenceTarget,intentMoreReferences,intentPromptDraft,intentReferenceDraft} from "./reference";
import type {IntentTarget} from "./router";
import {modelName} from "../../capabilities/model-names";

type Manifest=CapabilityManifestV2;
type Reference=Pick<Asset,"id"|"media_type"|"content_type">;

/** The models a request can go to, as the screen knows them. */
export type IntentModels={
  /** Ready image capabilities. */
  images:readonly Manifest[];
  /** Every ready capability. */
  ready:readonly Manifest[];
  /** The workflow open on screen, kept when it can take the request. */
  active?:Manifest;
  /** Whether the open workflow is ready to run. */
  activeReady?:boolean;
  /** The model the person picked in the free input; used whenever it can take the request. */
  preferred?:string;
};

export type IntentChoice=
  | {kind:"image";capability:Manifest}
  | {kind:"image-reference";capability:Manifest;port:string}
  | {kind:"image-edit";capability:Manifest}
  | {kind:"video";capability:Manifest}
  | {kind:"video-reference";capability:Manifest;port:string}
  | {kind:"motion";capability:Manifest}
  | {kind:"edit";capability?:Manifest}
  | {kind:"open";target:"trim"|"storyboard"|"audio"|"3d"}
  | {kind:"missing";reason?:string};

const imageCreate=(models:IntentModels)=>imageTabTarget("create",[...models.images]);
const videoCreate=(models:IntentModels)=>routeTask("video.create",models.ready.filter(m=>isFlashVideoCreate(m.id)))?.pack;
const needsPicture=(m:Manifest)=>m.inputs.some(port=>port.required&&port.type==="image");

/** The ready models that can take a request for `target` (the free input's model menu), read from the manifests:
 *  a picture model without a required picture, an edit model with a source picture, a create-video model without or
 *  with a start picture. The first is the one the app would choose on its own. */
export function intentCandidates(target:IntentTarget,models:IntentModels,reference?:Reference):Manifest[]{
  const first=(fallback:Manifest|undefined,list:Manifest[])=>fallback?[fallback,...list.filter(m=>m.id!==fallback.id)]:list;
  if(target==="image"&&!reference)return first(imageCreate(models),models.images.filter(m=>!needsPicture(m)));
  if(target==="image"&&reference)return first(intentImageReferenceTarget(models.images,models.active?.id),models.images.filter(m=>m.inputs.some(p=>p.id==="source_image"&&assetMatchesPort(reference,p))));
  if(target==="video"&&!reference)return first(videoCreate(models),models.ready.filter(m=>isFlashVideoCreate(m.id)&&!needsPicture(m)));
  if(target==="video"&&reference)return first(routeImageToVideo(models.ready.filter(isCreateVideoWorkflow))?.pack,models.ready.filter(m=>isCreateVideoWorkflow(m)&&m.inputs.some(p=>p.id==="start_image"&&assetMatchesPort(reference,p))));
  return [];
}
/** The free input's model menu for a request: the candidates by their short catalogue names. */
export const intentModelItems=(models:IntentModels,reference?:Reference)=>(target:IntentTarget)=>intentCandidates(target,models,reference).map(m=>({id:m.id,label:modelName(m.title)}));
const picked=(target:IntentTarget,models:IntentModels,reference?:Reference)=>models.preferred?intentCandidates(target,models,reference).find(m=>m.id===models.preferred):undefined;

/** Which model takes a request for `target`, given an optional image reference. */
export function chooseIntent(target:Exclude<IntentTarget,"unknown">,models:IntentModels,reference?:Reference):IntentChoice{
  if(target==="storyboard"||target==="3d")return {kind:"open",target};
  if(reference){
    if(target==="image"){
      const selected=picked(target,models,reference)??intentImageReferenceTarget(models.images,models.active?.id);
      const port=selected?.inputs.find(p=>p.id==="source_image"&&assetMatchesPort(reference,p));
      return selected&&port?{kind:"image-reference",capability:selected,port:port.id}:{kind:"missing",reason:"A ready compatible image edit model is needed."};
    }
    if(target==="video"){
      const active=models.active&&isCreateVideoWorkflow(models.active)&&models.activeReady?routeImageToVideo([models.active]):undefined;
      const chosen=picked(target,models,reference),selected=chosen?{pack:chosen,inputId:"start_image"}:active??routeImageToVideo(models.ready.filter(isCreateVideoWorkflow));
      if(!selected)return {kind:"missing",reason:"A ready image-to-video workflow is needed."};
      const port=selected.pack.inputs.find(p=>p.id===selected.inputId);
      return port&&assetMatchesPort(reference,port)?{kind:"video-reference",capability:selected.pack,port:port.id}:{kind:"missing",reason:"The reference is incompatible with this video model."};
    }
    return {kind:"missing",reason:"Choose Image or Video to use this image reference."};
  }
  if(target==="image-edit"){const selected=intentImageReferenceTarget(models.images,models.active?.id);return selected?{kind:"image-edit",capability:selected}:{kind:"missing"};}
  if(target==="image"){const selected=picked(target,models)??imageCreate(models);return selected?{kind:"image",capability:selected}:{kind:"missing"};}
  if(target==="video"){const selected=picked(target,models)??videoCreate(models);return selected?{kind:"video",capability:selected}:{kind:"missing"};}
  if(target==="motion"){const selected=models.ready.find(isMotionTransfer);return selected?{kind:"motion",capability:selected}:{kind:"missing"};}
  if(target==="edit")return {kind:"edit",capability:models.ready.find(isMaskedEdit)};
  return {kind:"open",target};
}

/** Whether the model-backed targets have a ready model; the free input shows its action only then. */
export function intentModelsReady(models:IntentModels,hasReference:boolean){
  return {
    image:hasReference?!!intentImageReferenceTarget(models.images):!!imageCreate(models),
    "image-edit":!!intentImageReferenceTarget(models.images,models.active?.id),
    video:hasReference?!!routeImageToVideo(models.ready.filter(isCreateVideoWorkflow)):!!videoCreate(models),
    motion:!!models.ready.find(isMotionTransfer),
  };
}

/** The request's draft: the text as prompt and the reference in its port, on top of `base`.
 *  Throws when `base` already holds another prompt or source, so a draft in progress is never overwritten. */
export function intentDraft<T extends ImageDraft|Draft>(base:T,text:string,defaultPrompt:string,reference?:{port:string;assetId:string}):T{
  return reference?intentReferenceDraft(base,reference.port,reference.assetId,text,defaultPrompt):intentPromptDraft(base,text,defaultPrompt);
}

export type IntentRunScope={projectId:string;workerId:string;routeId:string;idempotencyKey:string};

/** Settings a person changed from a model's defaults (controls by id, and the quality tier of a tiered video model). */
export type RunSettings={controls?:Record<string,string|number|boolean>;tier?:string};

/** The `/runs` bodies a request makes when it runs at once (the Simple chat; Studio runs plain images this way).
 *  Image and video bodies come from the tool tiles' own builders, so a chat run and a tile run are the same run. */
export function intentRunBodies(choice:IntentChoice,request:{text:string;referenceId?:string;moreReferenceIds?:string[];catalogue:Manifest[];scope:IntentRunScope;/** What the person picked in the Simple panel's chips. */settings?:RunSettings}&Pick<VideoRunRequest,"seed"|"finish">){
  const {text,referenceId,catalogue,scope}=request;
  const reference=(port?:string)=>port&&referenceId?{port,assetId:referenceId}:undefined;
  if(choice.kind==="image"||choice.kind==="image-reference"){
    /* A fresh picture seed per send, as the Studio panel draws one; the manifest's default would repeat the picture. */
    const seeded=request.seed!==undefined&&choice.capability.controls.some(control=>control.id==="seed");
    const plain=defaultImageDraft(choice.capability),base:ImageDraft={...plain,controls:{...plain.controls,...(seeded?{seed:request.seed!}:{}),...request.settings?.controls}};
    const first=intentDraft(base,text,String(base.controls.prompt??""),reference(choice.kind==="image-reference"?choice.port:undefined));
    /* Pictures 2..n (the Simple chat) fill the edit model's reference ports, so @Image 2 is the second picture it gets. */
    const draft=choice.kind==="image-reference"&&request.moreReferenceIds?.length?intentMoreReferences(first,choice.capability.inputs,choice.port,request.moreReferenceIds):first;
    return imageRunBodies(scope,choice.capability,draft);
  }
  if(choice.kind==="video"||choice.kind==="video-reference"){
    const base=defaultDraft(videoManifest(choice.capability,catalogue).manifest);
    const made=intentDraft(base,text,String(base.controls.prompt??""),reference(choice.kind==="video-reference"?choice.port:undefined));
    const draft={...made,tier:request.settings?.tier??made.tier,controls:{...made.controls,...request.settings?.controls}};
    return [submissionIntent(videoRunBody({chosen:choice.capability,catalogue,draft,projectId:scope.projectId,workerId:scope.workerId,promptOn:true,seed:request.seed,finish:request.finish}),scope.idempotencyKey)];
  }
  throw new Error("This request opens a tool; it does not run on its own.");
}
