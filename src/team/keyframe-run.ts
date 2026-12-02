/** Key frames, one pipeline (CONVE-2707): the Keyframes tool in Studio and the Keyframes node on the canvas both turn
 *  keyframes into a saved storyboard and a render request here: shots from the timeline (buildKeyframeShots), empty
 *  transitions read by the local prompt model (fillKeyframePrompts), the storyboard made or reused and its shots
 *  saved, and the assembly with seamless keyframe boundaries. Sending the request is left to the caller, so Studio can
 *  keep its retry of an uncertain submission. */
import type {CapabilityManifestV2} from '../capabilities/types';
import {hasQualifiedDurationMapping} from '../capabilities/timing';
import {isFlashVideoCreate} from '../capabilities/tasks';
import {ApiError,workspacePath,type Call} from './api';
import {buildKeyframeShots} from './keyframe-submission';
import {fillKeyframePrompts} from './keyframe-prompts';
import {saveOutcome,type Assembly,type Board as SavedBoard,type SaveIntent} from './storyboard-state';
import type {Keyframe} from './keyframe-plan';

/** The local first-and-last models keyframes can run on (Studio's Keyframes tool and the canvas node). */
export const keyframeModels=(catalogue:readonly CapabilityManifestV2[])=>catalogue.filter(m=>isFlashVideoCreate(m.id)&&m.coverage.local==='implemented'&&m.audioPolicies.includes('mute')&&[16,24,25,30,60].includes(m.timing?.fps??0)&&m.inputs.some(p=>p.id==='start_image'&&p.type==='image')&&m.inputs.some(p=>p.id==='end_image'&&p.type==='image')&&hasQualifiedDurationMapping(m));

/** Whether the model can also make a 9:16 clip (a portrait resolution or a 9:16 aspect choice). */
export const keyframePortraitOk=(model:CapabilityManifestV2|undefined)=>!!(model?.resolutions?.landscape&&model.resolutions.portrait)||!!model?.controls.find(c=>c.id==='aspect_ratio'&&c.options?.some(v=>typeof v==='string'&&v.startsWith('9:16')));

export type KeyframeBoard={id:string;revision:number};
export type KeyframeRender={revision:number;workerId:string;idempotencyKey:string;assembly:Assembly&{keyframeBoundaries:true}};
export type KeyframeOptions={orientation:'landscape'|'portrait';turbo:boolean;steps?:number;sound?:boolean};
/** Board creation failed in a way that may still have made it (no idempotency key): the caller must not retry blindly. */
export class KeyframeBoardError extends Error{constructor(readonly cause:unknown){super((cause as Error).message);}}

export async function prepareKeyframeRender(o:{
  call:Call;workspaceId:string;projectId:string;model:CapabilityManifestV2;workerId:string;
  frames:Keyframe[];prompts:string[];fps:number;options:KeyframeOptions;board?:KeyframeBoard|null;name?:string;
  /** Called before the prompt model reads keyframes for empty transitions. */onReading?:()=>void;
}):Promise<{board:KeyframeBoard;request:KeyframeRender;promptFallback:boolean}>{
  const {shots,width,height,assemblyAudio}=buildKeyframeShots(o.model,o.frames,o.prompts,o.fps,o.options);
  if(shots.some(shot=>!shot.prompt.trim()))o.onReading?.();
  const prepared=await fillKeyframePrompts(shots,o.call,o.workspaceId,o.projectId,o.workerId);
  let current=o.board??null;
  if(!current){try{current=await o.call<KeyframeBoard>(workspacePath(o.workspaceId,'storyboards'),'POST',{projectId:o.projectId,name:o.name??'Keyframe animation'});}catch(e){throw new KeyframeBoardError(e);}}
  const intent:SaveIntent={revision:current.revision,shots:prepared.shots.map(s=>({...s,assets:[...s.assets].sort((a,b)=>a.role.localeCompare(b.role))}))};
  let saved:{revision:number};
  try{saved=await o.call<{revision:number}>(workspacePath(o.workspaceId,`storyboards/${current.id}/shots`),'PUT',intent);}catch(e){
    if(e instanceof ApiError&&e.status<500)throw e;
    const latest=await o.call<SavedBoard>(workspacePath(o.workspaceId,`storyboards/${current.id}`)).catch(()=>null);
    if(!latest||saveOutcome(intent,latest)!=='saved')throw e;saved={revision:latest.revision};
  }
  const board={...current,revision:saved.revision};
  return {board,promptFallback:prepared.fallback,request:{revision:board.revision,workerId:o.workerId,idempotencyKey:crypto.randomUUID(),assembly:{width,height,fps:o.fps,audioPolicy:assemblyAudio,keyframeBoundaries:true}}};
}
