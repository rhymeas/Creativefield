import type {FastifyInstance} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {member} from "./auth";
import {aiTextSettings,generateText} from "./ai-text";
import {acceptIntentPlan,intentPlannerInstruction,rulesPlan,type PlanTarget} from "../src/team/intent/planner";

const TARGETS=["image","image-edit","video","motion","edit","trim","storyboard","audio","3d"] as const;
const requestSchema=z.object({
  text:z.string().trim().min(1).max(4000),
  /** The functions that are ready for this person right now (the client's mode menu). */
  targets:z.array(z.enum(TARGETS)).min(1).max(TARGETS.length),
  hasPicture:z.boolean(),
}).strict();
const MODEL_WAIT_MS=25_000;

/** Reads one free-input request into a function, a sentence of what will happen and, rarely, a question back.
 *  The workspace's chosen text model answers first, then local Qwen (the shared Qwen3.5 9B on a ComfyUI worker: no key,
 *  no network), then the rules, so this never blocks the free input. Nothing is queued here:
 *  the client runs the request through the shared builders. */
export async function intentPlanRoutes(app:FastifyInstance,pool:Pool){
  app.post("/api/v1/workspaces/:workspaceId/intent-plan",async request=>{
    const {workspaceId}=z.object({workspaceId:z.uuid()}).parse(request.params);
    await member(pool,request,workspaceId);
    const {text,targets,hasPicture}=requestSchema.parse(request.body??{});
    const ready=targets as PlanTarget[];
    const ask={workspaceId,system:intentPlannerInstruction(ready,hasPicture),prompt:`Request: ${text}`,maxTokens:200,json:true};
    const deadline=Date.now()+MODEL_WAIT_MS;
    /* The workspace's own text choice first (user 2026-12-02: one model, the one the person picked), then this computer. */
    const chosen=(await aiTextSettings(pool,workspaceId)).active;
    for(const provider of chosen&&chosen!=="local-comfy"?[chosen,"local-comfy"] as const:["local-comfy"] as const){
      const left=deadline-Date.now();if(left<=0)break;
      try{
        const answer=await Promise.race([generateText(provider,ask,{pool}),new Promise<never>((_,reject)=>setTimeout(()=>reject(new Error("The text model took too long.")),left))]);
        const plan=acceptIntentPlan(answer.text,ready);
        if(plan)return plan;
        console.warn(`intent-plan: ${provider} gave no usable plan: ${answer.text.slice(0,200)}`);
      }catch(error){console.warn(`intent-plan: ${provider} unavailable: ${(error as Error).message}`);/* try the next, then the rules */}
    }
    return rulesPlan(text,ready,hasPicture);
  });
}
