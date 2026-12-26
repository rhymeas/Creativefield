import {Page} from "../../ds";
import type {CapabilityManifestV2} from "../../capabilities/types";
import type {Call,Project,User,Worker,Workspace} from "../api";
import {TeamComposer} from "../TeamComposer";
import {subjectForMesh} from "../canvas/subject";
export function ImageTo3DPanel({ready,user,workspace,project,manifest,workflows,workers,call,canEdit,authorized,onQueued,initialAssetId,onCapability}:{/** Every model ready here: the subject cut-out runs on one of them. */ready:CapabilityManifestV2[];initialAssetId?:string;manifest:CapabilityManifestV2;workflows:CapabilityManifestV2[];user:User;workspace:Workspace;project:Project;workers:Worker[];call:Call;canEdit:boolean;authorized:boolean;onQueued:()=>void;onCapability:(id:string)=>void}){
  /* The same page as Create Video, so the panel, its header and the bar above it land in the same place. */
  const imagePort=manifest.inputs.find(port=>port.type==="image");
  /* The front picture becomes its subject on white before the run, as Make 3D on the canvas does (canvas/subject.ts). */
  const beforeSend=async(inputs:Record<string,string>)=>imagePort&&inputs[imagePort.id]?{...inputs,[imagePort.id]:await subjectForMesh(inputs[imagePort.id],{ready,workers,call,workspaceId:workspace.id,projectId:project.id})}:inputs;
  return <Page fill><TeamComposer key={`${project.id}:${manifest.id}:${initialAssetId??""}`}
    initialInputs={initialAssetId&&imagePort?{[imagePort.id]:initialAssetId}:undefined}
    manifest={manifest} catalogue={workflows} workflowIds={workflows.map(m=>m.id)} onCapability={onCapability}
    user={user} workspace={workspace} project={project} workers={workers} call={call} layout="make3d" beforeSend={beforeSend}
    canQueue={canEdit} authorized={authorized} onQueued={onQueued}/></Page>;
}
