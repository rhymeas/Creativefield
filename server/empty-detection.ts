/* A word search that finds nothing is an answer, not a failure.
   SAM3_Detect with individual_masks returns an empty mask batch when nothing matches the word, and the SaveImage after
   it raises IndexError ("index 0 is out of bounds for dimension 0 with size 0", core ComfyUI). The run then ends as
   succeeded with no pictures: quick select moves on to its next word, Decompose to its next object, and the Jobs list
   shows no problem. Same rule as the person pass in analysis-geometry.ts. */
import type {Pool} from "pg";
import {transaction} from "./db";

const EMPTY_BATCH=/index 0 is out of bounds|with size 0\b/i;

/** Pure: the run asked for separate object masks and the worker failed only because there were none. */
export function foundNothing(run:{invocation?:{controls?:Record<string,unknown>}|null}|null|undefined,failure:string|undefined):boolean{
  return run?.invocation?.controls?.individual_masks===true&&!!failure&&EMPTY_BATCH.test(failure);
}

/** Ends the run as succeeded with no outputs. False for a run being canceled: the usual path ends that one. */
export async function finishFoundNothing(pool:Pool,run:{workspace_id:string;id:string}):Promise<boolean>{
  return transaction(pool,async client=>{
    const current=(await client.query("SELECT state FROM runs WHERE workspace_id=$1 AND id=$2 FOR UPDATE",[run.workspace_id,run.id])).rows[0];
    if(current?.state==="cancel_requested")return false;
    if(!current||["succeeded","failed","canceled"].includes(current.state))return true;
    await client.query("UPDATE runs SET state='succeeded',output_ids='[]'::jsonb,error=NULL,updated_at=now() WHERE workspace_id=$1 AND id=$2",[run.workspace_id,run.id]);
    await client.query("UPDATE run_artifact_slots SET state='discarded',updated_at=now() WHERE workspace_id=$1 AND run_id=$2 AND state IN ('planned','staged')",[run.workspace_id,run.id]);
    await client.query("INSERT INTO run_events(workspace_id,run_id,state,detail) VALUES($1,$2,'succeeded',$3)",[run.workspace_id,run.id,JSON.stringify({foundNothing:true})]);
    return true;
  });
}
