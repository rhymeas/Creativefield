/** The short name of the model that made a picture on the board ("FLUX 3 Klein"), for the caption under the one
 *  picked picture beside its size. The board's own runs answer at once; a picture brought in from the Library is
 *  asked for once. An upload, or a key frame saved from a clip, has no run and so no model. */
import {useEffect,useState} from "react";
import {workspacePath,type Call,type Run} from "../api";
import {BoundedCache} from "../../bounded-cache";
import {modelName} from "../../capabilities/model-names";
import {jobQueueTitle} from "../job-queue";

const known=new BoundedCache<string,string>(1024);

/** A run's model in a few words, or undefined when its workflow has no name we know. */
export function runModelName(capabilityId:string,titles:Record<string,string>):string|undefined{
  const title=jobQueueTitle(capabilityId,titles);
  return title?modelName(title):undefined;
}

export function runModelLabel(capabilityId:string,outputCapabilityId:string|null|undefined,titles:Record<string,string>):string|undefined{
  const first=runModelName(capabilityId,titles);
  const second=outputCapabilityId&&outputCapabilityId!==capabilityId?runModelName(outputCapabilityId,titles):undefined;
  return first&&second?`${first} → ${second}`:second??first;
}

export function useRunModel(call:Call,workspaceId:string,runId:string|undefined,runs:ReadonlyMap<string,Run>,titles:Record<string,string>):string|undefined{
  const id=runId&&!runId.startsWith("frame-")?runId:undefined,own=id?runs.get(id):undefined;
  /* Kept with the run it belongs to, so a newly picked picture never shows the last one's model. */
  const [fetched,setFetched]=useState<{id:string;capability:string}>();
  useEffect(()=>{
    if(!id||own||known.get(id))return;
    let alive=true;
    void call<Run>(workspacePath(workspaceId,`runs/${encodeURIComponent(id)}`)).then(run=>{
      known.set(id,run.capability_id);if(alive)setFetched({id,capability:run.capability_id});
    }).catch(()=>undefined);
    return()=>{alive=false;};
  },[call,workspaceId,id,own]);
  const capability=own?.capability_id??(id?(fetched?.id===id?fetched.capability:known.get(id)):undefined);
  return capability?runModelLabel(capability,own?.output_capability_id,titles):undefined;
}
