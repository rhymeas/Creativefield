import type {CapabilityManifestV2} from "../../capabilities/types";
import {defaultDraft,draftKey} from "../state";

/** Puts the free input's words into a tool's saved draft, so the tool opens with them (Create Video, Copy moves, Edit). */
export function prefillComposer(scope:{userId:string;workspaceId:string;projectId?:string},target:CapabilityManifestV2,text:string){
  if(!scope.projectId||!target.controls.some(c=>c.id==="prompt"))return;
  const draft=defaultDraft(target);draft.controls.prompt=text;
  try{localStorage.setItem(draftKey(scope.userId,scope.workspaceId,scope.projectId,target.id),JSON.stringify(draft));}catch{/* storage may be unavailable: the tool opens with its own draft */}
}
