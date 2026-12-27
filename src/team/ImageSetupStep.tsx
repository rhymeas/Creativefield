// No ComfyUI is connected: every screen that needs one offers the same next step (tool-step.ts). A tool screen draws it
// where Generate stands (ImageSetupStep); a screen with nothing else to show draws it as its empty state (SetupEmpty).
import type {Readiness} from "../capabilities/types";
import {Button, EmptyState} from "../ds";
import {workerBlocker} from "./problems";
import {showSetup} from "./setup-running";
import {toolStep, type StepAction} from "./tool-step";
import {ToolStepSlot} from "./ToolStepSlot";
import {useSetupLine} from "./use-setup-running";

type Person={readiness?:Readiness;viewer:boolean;admin:boolean;canQueue?:boolean;guest?:boolean;onConnect?:()=>void};

function useSetupStep({readiness,viewer,admin,canQueue=true,guest=false,onConnect}:Person){
  useSetupLine();
  const blocker=workerBlocker({workers:[],readiness:readiness??null,starting:false,guest});
  return {step:toolStep({viewer,admin,signedOut:!canQueue,blocker,ready:false}),act:(action:StepAction)=>action==="setup"?showSetup():onConnect?.()};
}

export function ImageSetupStep(person:Person){
  const {step,act}=useSetupStep(person);
  return <ToolStepSlot step={step} generate={null} onAction={act}/>;
}

/** `then`: what this screen shows once that is done. */
export function SetupEmpty({then,stage,...person}:Person&{then:string;stage?:boolean}){
  const {step,act}=useSetupStep(person);
  if(step.kind==="locked")return <EmptyState stage={stage} title={step.title} text={step.text}/>;
  if(step.kind!=="do")return null;
  return <EmptyState stage={stage} title={step.action==="setup"?"CreativeField is being set up":step.label} text={`${step.text} ${then}`} action={person.onConnect||step.action==="setup"?<Button variant="brand" onClick={()=>act(step.action)}>{step.label}</Button>:undefined}/>;
}
