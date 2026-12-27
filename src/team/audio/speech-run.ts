import {capability} from "../../capabilities/lookup";

/** The neural voice's workflow (Chatterbox, local model, default voice). */
export const SPEECH_WORKFLOW=capability("chatterbox-tts");

/** The run one spoken line queues. Its request key makes a retry answer with the same take. */
export function speechRunRequest(line:{requestId:string;text:string;exaggeration:number},projectId:string,workerId:string){
  return {projectId,workerId,idempotencyKey:`speech-${line.requestId}`,capabilityId:SPEECH_WORKFLOW.id,version:SPEECH_WORKFLOW.version,routeId:"local",inputs:{},elementInputs:{},controls:{prompt:line.text,exaggeration:line.exaggeration},audioPolicy:"mute" as const};
}
