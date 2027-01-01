/** What restarting the app would stop, in one sentence. The Jobs button reads the runs and the download
 *  (JobQueueIndicator) and says them here; a setup is read from its own watch (setup-running.ts). */
import {setupTimeline} from "./setup-running";

let said:string|undefined;

/** Pure: the sentence for the open workspace's jobs and the one download, or nothing. */
export const jobsSentence=({jobs,download}:{jobs:number;download:boolean})=>
  jobs>0?"Something is still being made. Restarting stops it.":download?"A download is still running. Restarting stops it.":undefined;

export function sayRunningWork(sentence?:string){said=sentence;}
export const runningWork=()=>setupTimeline()?.active?"Setup is still running. Restarting stops it.":said;
