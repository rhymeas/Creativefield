// The Image screen with no ComfyUI connected: the same next step, in the same place, as Create Video (tool-step.ts).
import type {Readiness} from "../capabilities/types";
import {workerBlocker} from "./problems";
import {showSetup} from "./setup-running";
import {toolStep} from "./tool-step";
import {ToolStepSlot} from "./ToolStepSlot";
import {useSetupLine} from "./use-setup-running";

export function ImageSetupStep({readiness,viewer,admin,canQueue,guest,onConnect}:{readiness?:Readiness;viewer:boolean;admin:boolean;canQueue:boolean;guest:boolean;onConnect:()=>void}){
  useSetupLine();
  const blocker=workerBlocker({workers:[],readiness:readiness??null,starting:false,guest});
  return <ToolStepSlot step={toolStep({viewer,admin,signedOut:!canQueue,blocker,ready:false})} generate={null} onAction={action=>action==="setup"?showSetup():onConnect()}/>;
}
