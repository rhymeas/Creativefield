/* A finished result the app cannot open because its ffmpeg/ffprobe are missing or broken (server/media-tools.ts).
 * Nothing about the run changes: it stays live, its result stays where it was made, and the next pass imports it as soon
 * as the tools answer. Only the reason is remembered here (run-waiting.ts), as for a run waiting for memory, so the
 * person reads it instead of "Working". A tool that only answers too slowly is a temporary problem and is retried as
 * before, without a word. */
import {finishingReadiness} from "./finishing-readiness";

const notes=new Map<string,string>(),failures=new Map<string,number>();
const sentence=(media:string)=>`Your ${media==="audio"?"sound":"video"} is made, but CreativeField cannot open it: a part of the app is missing. Install the app again and it continues by itself.`;

/** Missing, or there but failing; a mere timeout is neither. */
export async function mediaPartMissing(check=finishingReadiness):Promise<"missing"|"failing"|false>{
  const {missing,issues}=await check();
  return missing.length>0?"missing":issues.some(issue=>issue.reason!=="timeout")?"failing":false;
}

/** True when the import of a finished result has to wait for the tools. `announce` runs once, when the wait begins. */
export async function holdsForTools(runId:string,media:string,announce:()=>Promise<unknown>):Promise<boolean>{
  if(media!=="video"&&media!=="audio")return false;
  const state=await mediaPartMissing();if(!state){forgetToolsWait(runId);return false;}
  /* One failed check can be chance: the result waits at once, the person reads about it from the second on. A part that is not there is no chance. */
  const failed=(failures.get(runId)??0)+1;failures.set(runId,failed);
  if((state==="missing"||failed>1)&&!notes.has(runId)){notes.set(runId,sentence(media));await announce();}
  return true;
}

/** The run is made again, stopped, or its result can be opened: nothing to say any more. */
export function forgetToolsWait(runId:string){notes.delete(runId);failures.delete(runId);}

/** The reason to show; nothing once the run has ended or the person is stopping it. */
export function toolsWaitNote(runId:string,state:string):string|undefined{
  return ["submitting","submission_unknown","queued","running"].includes(state)?notes.get(runId):undefined;
}
