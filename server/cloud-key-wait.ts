/* A queued Cloud run whose owner's key is not here (a restart forgets keys until the owner's browser sends them again)
 * is not sent and not failed: it waits. Cloud worker runs and Router runs (a film's shots included) alike.
 *
 *  | pending Cloud run, owner recorded | then                                                           |
 *  |-----------------------------------|----------------------------------------------------------------|
 *  | the owner's key is here           | sent                                                           |
 *  | it is not                         | stays pending with the note; Cancel ends it at once (cancelRun) |
 *  | still not, 24 hours after queuing | failed with the reason; Try again                              |
 */
import type {Pool} from "pg";
import {SERVER_KEY_OWNER,cloudKeyFor,ownerOfUnmarked} from "./cloud-keys";

export const CLOUD_SIGN_IN_WAIT="Waiting for your Comfy sign-in. Open CreativeField in the browser you signed in with.";
export const CLOUD_SIGN_IN_WAIT_OTHER="Waiting for another person's Comfy sign-in. It is sent once they sign in to CreativeField again.";
export const CLOUD_SIGN_IN_GAVE_UP="This run waited 24 hours for your Comfy sign-in and was not sent. Sign in with your Comfy key, then press Try again.";
const LIMIT_MS=24*60*60*1000;
const waiting=new Map<string,string>(); // run -> whose key it waits for
export const waitingForSignIn=(id:string)=>waiting.has(id);
export const signInWaitingIds=()=>[...waiting.keys()];
/** What this viewer reads: their own sign-in, or another person's, never named. `viewer` is unknown on shared streams. */
export function signInWait(id:string,viewer?:string){
  const onYou=viewer===undefined?undefined:waiting.get(id)===viewer;
  return {waitingNote:onYou===false?CLOUD_SIGN_IN_WAIT_OTHER:CLOUD_SIGN_IN_WAIT,...(onYou===undefined?{}:{waitingOnYou:onYou})};
}

export async function holdsForSignIn(pool:Pool,run:{id:string;workspace_id:string;created_at:Date;created_by:string;cloud_key_owner:string|null},worker:{kind?:string|null;cloudKeyOwner?:string|null},fail:(reason:string)=>Promise<void>):Promise<boolean>{
  if(worker.kind!=="cloud"){waiting.delete(run.id);return false;}
  /* A row from before owners gets one before anything is sent, so it is never sent on whichever key came back first. */
  if(!run.cloud_key_owner){
    run.cloud_key_owner=ownerOfUnmarked(run.workspace_id,run.created_by);
    await pool.query("UPDATE runs SET cloud_key_owner=$2 WHERE id=$1",[run.id,run.cloud_key_owner]);
  }
  const owner=worker.cloudKeyOwner=run.cloud_key_owner;
  if(owner===SERVER_KEY_OWNER||cloudKeyFor(run.workspace_id,owner)){waiting.delete(run.id);return false;}
  if(Date.now()-new Date(run.created_at).getTime()>=LIMIT_MS){waiting.delete(run.id);await fail(CLOUD_SIGN_IN_GAVE_UP);return true;}
  if(!waiting.has(run.id)){
    await pool.query("INSERT INTO run_events(workspace_id,run_id,state,detail) VALUES($1,$2,'pending',$3)",[run.workspace_id,run.id,JSON.stringify({waiting:"signin",detail:CLOUD_SIGN_IN_WAIT})]);
    waiting.set(run.id,owner);
  }
  return true;
}
