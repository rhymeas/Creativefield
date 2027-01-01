/** What stands between a tool and a run on this computer, and the one way out (rule 36): Start or Check ComfyUI,
 *  Install the files, or connect one; nothing while it is being started again. The tool screens, canvas blocks and the Simple chat answer the same way. */
import type {CapabilityManifestV2} from "../../capabilities/types";
import type {Worker} from "../api";
import {workerReadiness} from "../state";
import {hadIt,notAnswering,toolGap} from "../tool-gap";
import {setupRunning} from "../setup-running";

/** `setup`: CreativeField is being set up, so nothing else is asked of the person. `ask`: ComfyUI is off and this person may not start or check it (only an admin may). */
export type GapFix={kind:"start"|"check"|"ask";worker:Worker}|{kind:"install"|"connect"|"setup"|"restarting"};

export const ASK_ADMIN="ComfyUI is not running. Ask an admin to start it.";

export function gapFix(tool:CapabilityManifestV2,workers:readonly Worker[],admin=true):GapFix|null{
  const enabled=workers.filter(worker=>worker.enabled);
  if(enabled.some(worker=>workerReadiness(tool,worker).state==="ready"))return null;
  if(setupRunning())return {kind:"setup"};
  const gap=toolGap(tool,workers);
  if(gap==="none")return {kind:"connect"};
  if(gap==="files")return {kind:"install"};
  if(gap==="restarting")return {kind:"restarting"};
  /* Only one that is off can be started: first the one that had this tool when it last answered. */
  const rank=(worker:Worker)=>(hadIt(tool,worker)?2:0)+(worker.can_start?1:0);
  const worker=enabled.filter(item=>notAnswering(tool,item)).sort((a,b)=>rank(b)-rank(a))[0];
  return {kind:!admin?"ask":worker.can_start?"start":"check",worker};
}
