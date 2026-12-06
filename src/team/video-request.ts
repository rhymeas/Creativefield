/** The one place a video run's request is built (, CONVE-2707).
 *  Create Video (`TeamComposer`) and the Simple chat call the same functions, so a prompt sent from either
 *  produces the same `/runs` body and therefore the same graph. Everything here is pure: no storage, no
 *  network, no random numbers (the caller passes the new seed). */
import type {CapabilityManifestV2,FinishStepRequest} from "../capabilities/types";
import {isOpenJutsuAdvanced,isOpenJutsuFlash,OPENJUTSU_SCENE_GUIDE} from "../capabilities/openjutsu-advanced";
import {endFrameControls,endFrameFinishPair,endFramePair,endFrameRoute,withOptionalEndImage} from "./end-frame";
import {CAMERA_MOVES,cameraPair,cameraRoute as cameraPathRoute,cameraSentence,supportsH3PromptCamera} from "./camera-route";
import {describeEndFrameMention,modelPromptReferences,usesH3Prompt} from "./prompt-reference";
import {promptOptional,type Draft} from "./state";
import {currentTier,offersTiers,tierUpscaleStep} from "../capabilities/video-tiers";
import {finishRoleOf} from "../capabilities/roles";

type Manifest=CapabilityManifestV2;
type Controls=Draft["controls"];
export type VideoConsent={webcam?:boolean;voice?:boolean};

/** What the composer shows for a chosen model: the optional end image of a start/end pair, and H3 text's
 *  quality row with its Deno finishes when that pack is installed. */
export function videoManifest(chosen:Manifest,catalogue:Manifest[]){
  const endPair=endFramePair(chosen,catalogue);
  const textDeno=chosen.id==="hyperflow-h3-flash-t2v"?catalogue.find(m=>m.id==="hyperflow-h3-flash-t2v-deno"&&m.coverage.local==="implemented"):undefined;
  const display=withOptionalEndImage(chosen,endPair);
  if(!textDeno)return {manifest:display,endPair,textDeno};
  const finishes=textDeno.controls.find(control=>control.id==="quality")?.options??[];
  return {manifest:{...display,controls:display.controls.map(control=>control.id==="quality"?{...control,default:"upscale",options:["normal",...finishes]}:control)},endPair,textDeno};
}

/** Which graph a draft really runs on: the start/end pair's finish, H3 text's Deno finish, or the model itself. */
export function videoRoute(manifest:Manifest,catalogue:Manifest[],endPair:Manifest|undefined,textDeno:Manifest|undefined,draft:Draft){
  const combinedVideoReferences=manifest.id==="hyperflow-h3-flash-i2v"&&!!draft.inputs.end_image&&["reference_image","reference_image_2","reference_image_3"].some(id=>draft.inputs[id]||draft.elementInputs[id]);
  const renderEndPair=combinedVideoReferences?undefined:endFrameFinishPair(manifest,endPair,catalogue,draft.controls.quality??"upscale");
  const usesTextFinish=manifest.id==="hyperflow-h3-flash-t2v"&&["upscale","hd-upscale"].includes(String(draft.controls.quality));
  const textFinish=usesTextFinish?textDeno:undefined;
  const executionManifest=manifest.id==="hyperflow-h3-flash-i2v"&&draft.inputs.end_image&&renderEndPair?renderEndPair:textFinish??manifest;
  return {combinedVideoReferences,renderEndPair,usesTextFinish,textFinish,executionManifest};
}

/** The camera move a draft asks for, said either as a camera-path graph or as a sentence in the prompt. */
export function videoCamera(chosen:Manifest,manifest:Manifest,catalogue:Manifest[],draft:Draft){
  const cameraRoute=(manifest.id==="wan22-i2v-14b"&&manifest.controls.some(c=>c.id==="prompt"))||supportsH3PromptCamera(manifest);
  const cameraMoves=supportsH3PromptCamera(manifest)?CAMERA_MOVES:CAMERA_MOVES.filter(move=>move.id!=="static");
  const cameraMove=draft.cameraMove??"";
  const cameraMoveInfo=cameraMoves.find(move=>move.id===cameraMove);
  const cameraPathModel=cameraRoute?cameraPair(chosen,catalogue):undefined;
  const cameraInstruction=cameraRoute&&draft.cameraPose?cameraSentence(draft.cameraPose):cameraRoute&&cameraMoveInfo?`Camera move: ${cameraMoveInfo.instruction}`:"";
  return {cameraRoute,cameraMoves,cameraMove,cameraMoveInfo,cameraPathModel,cameraInstruction};
}

/** Picture inputs in @Image order: the OpenJutsu scene guide is not a numbered picture. */
export function videoImagePorts(manifest:Manifest){
  const sceneGuide=isOpenJutsuFlash(manifest.id)?manifest.inputs.find(port=>port.id===OPENJUTSU_SCENE_GUIDE):undefined;
  return {sceneGuide,imagePorts:manifest.inputs.filter(port=>port.type==="image"&&port!==sceneGuide)};
}

export type VideoRunRequest={
  /** The model the person picked (before the composer adds the end image or Deno quality). */
  chosen:Manifest;
  catalogue:Manifest[];
  draft:Draft;
  projectId:string;
  workerId:string;
  /** false when an optional prompt is switched off: then no words are sent. */
  promptOn:boolean;
  /** The new request's seed; a retried request keeps its saved body instead of calling this. */
  seed?:number;
  consent?:VideoConsent;
  /** Enhance steps that run on the made clip (Create Video's after rows). */
  finish?:Array<{capabilityId:string;controls:FinishStepRequest["controls"]}>;
};

/** The `/runs` body (without its idempotency key) for one video request. */
export function videoRunBody(request:VideoRunRequest){
  const {chosen,catalogue,draft,projectId,workerId,promptOn,seed,consent,finish}=request;
  const {manifest,endPair,textDeno}=videoManifest(chosen,catalogue);
  const {renderEndPair,textFinish}=videoRoute(manifest,catalogue,endPair,textDeno,draft);
  const {cameraMove,cameraPathModel,cameraInstruction}=videoCamera(chosen,manifest,catalogue,draft);
  const {imagePorts}=videoImagePorts(manifest);
  /* A switched-off prompt is not sent: an empty text is a run without words, not an example prompt. */
  const rawControls:Controls=promptOptional(manifest)&&!promptOn?{...draft.controls,prompt:""}:draft.controls;
  const endSlot=imagePorts.findIndex(port=>port.id==="end_image")+1;
  const writtenControls=manifest.id==="hyperflow-h3-flash-i2v"&&typeof rawControls.prompt==="string"?{...rawControls,prompt:describeEndFrameMention(rawControls.prompt,endSlot,!!draft.inputs.end_image)}:rawControls;
  const availableImages=imagePorts.flatMap((port,index)=>draft.inputs[port.id]||draft.elementInputs?.[port.id]?[index+1]:[]);
  const referenceControls=!isOpenJutsuAdvanced(manifest.id)&&typeof writtenControls.prompt==="string"&&/@Image\s*\d/i.test(writtenControls.prompt)?{...writtenControls,prompt:modelPromptReferences(writtenControls.prompt,usesH3Prompt(manifest)?"h3":"plain",availableImages)}:writtenControls;
  const controls=endFrameControls(manifest,renderEndPair,draft.inputs,referenceControls);
  const seedControl=manifest.controls.find(c=>c.id==="seed");
  if(seedControl&&seed!==undefined)controls[seedControl.id]=seed;
  const path=cameraMove&&cameraPathModel&&!draft.inputs.end_image&&!imagePorts.some(port=>/reference/i.test(port.id)&&(draft.inputs[port.id]||draft.elementInputs[port.id]))?cameraPathRoute(cameraPathModel,cameraMove,draft.inputs,controls):undefined;
  const route=path?{capabilityId:path.capabilityId,version:path.version,inputs:path.inputs}:textFinish?{capabilityId:textFinish.id,version:textFinish.version,inputs:draft.inputs}:(({capabilityId,version,inputs})=>({capabilityId,version,inputs}))(endFrameRoute(manifest,renderEndPair,draft.inputs));
  /* Quality tier (video-tiers.ts, user 2026-12-05): a non-draft tier's upscale step runs at once, first in the chain,
     unless the person chose an upscale step themselves. */
  const tierStep=offersTiers(manifest)?tierUpscaleStep(currentTier(manifest,draft),catalogue.filter(m=>m.coverage.local==="implemented")):undefined;
  const isUpscale=(id:string)=>{const pack=catalogue.find(m=>m.id===id);return !!pack&&finishRoleOf(pack)?.task==="upscale";};
  const ownUpscale=(finish??[]).some(step=>isUpscale(step.capabilityId));
  const steps=[...(tierStep&&!ownUpscale?[tierStep]:[]),...(finish??[])];
  return {
    projectId,workerId,...route,routeId:"local",elementInputs:draft.elementInputs,
    controls:path?path.controls:cameraInstruction?{...controls,prompt:`${cameraInstruction}\n\n${String(controls.prompt??"").trim()}`.trim()}:controls,
    ...(draft.presetId?{presetId:draft.presetId}:{}),audioPolicy:draft.audioPolicy,
    ...(consent&&Object.keys(consent).length?{consent}:{}),
    ...(steps.length?{finish:steps}:{}),
  };
}
