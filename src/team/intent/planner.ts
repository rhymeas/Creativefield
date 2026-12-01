/** The free input's understanding step (,): which function a request asks for, one sentence of what
 *  will happen, and one question back when the words leave it open. Shared by the server (which asks the workspace's
 *  text model) and the tests. The rules (`contextualIntent`) answer whenever no model can, so the free input always
 *  works; the run itself still goes through chooseIntent / intentRunBodies. Pure. */
import {z} from "zod";
import {contextualIntent,intentLabel,intentPurpose,type IntentTarget} from "./router";

export type PlanTarget=Exclude<IntentTarget,"unknown">;
export type IntentPlan={target:PlanTarget;reply:string;question?:string;source:"model"|"rules"};

const answerSchema=z.object({
  target:z.string(),
  reply:z.string().min(1).max(240),
  question:z.string().max(240).nullish(),
}).passthrough();

/** What the model is told: the functions that are ready here and the one JSON answer it may give. */
export function intentPlannerInstruction(targets:readonly PlanTarget[],hasPicture:boolean){
  const list=targets.map(target=>`- ${target}: ${intentLabel(target)}. ${intentPurpose(target)}`).join("\n");
  return [
    "You are the assistant inside CreativeField, a creative studio. A person typed one request into the free input.",
    "Decide which ONE of these ready functions fits it best:",
    list,
    hasPicture?"The person attached a picture; it is the reference or the picture to change.":"No picture is attached.",
    "Answer with one JSON object and nothing else: {\"target\": one id from the list, \"reply\": one short friendly sentence that says what you will make, \"question\": null or one short question}.",
    "Something that moves or happens over time (waving, walking, turning, a camera move, a scene that unfolds) is a video; changing how an attached picture looks (light, sky, clothes, removing a thing) is image-edit; a new still is image.",
    "Ask a question only when the request cannot be made as it stands: it names no subject at all (for example one vague word like 'something'). Never ask about style, size or details you can choose well yourself.",
    "Write reply and question in the language of the request.",
  ].join("\n");
}

/** The rules' answer: the same reading Studio's free input has always used. */
export function rulesPlan(text:string,targets:readonly PlanTarget[],hasPicture:boolean):IntentPlan{
  const read=contextualIntent(text,"auto",hasPicture,false,false);
  const target=read!=="unknown"&&targets.includes(read)?read:targets.includes("image")?"image":targets[0]??"image";
  return {target,reply:intentPurpose(target),source:"rules"};
}

/** A model's answer, only when it is valid JSON naming a function that is ready here. */
export function acceptIntentPlan(text:string,targets:readonly PlanTarget[]):IntentPlan|null{
  try{
    const start=text.indexOf("{"),end=text.lastIndexOf("}");
    if(start<0||end<=start)return null;
    const parsed=answerSchema.safeParse(JSON.parse(text.slice(start,end+1)));
    if(!parsed.success||!targets.includes(parsed.data.target as PlanTarget))return null;
    const question=parsed.data.question?.trim();
    return {target:parsed.data.target as PlanTarget,reply:parsed.data.reply.trim(),...(question?{question}:{}),source:"model"};
  }catch{return null;}
}
