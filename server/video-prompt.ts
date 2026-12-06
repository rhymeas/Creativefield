import {readFile,stat} from "node:fs/promises";
import type {FastifyInstance} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {HttpError,member} from "./auth";
import {aiTextSettings,generateText,imageTextProvider,type AiTextImage} from "./ai-text";
import type {DiskStore} from "./storage";
import {extractJsonObject} from "./storyboard-plan";
import {CAMERA_MOVE_WITH_PURPOSE,GENERATION_PITFALLS,H3_VIDEO_STYLE} from "./cinematography";

const requestSchema=z.object({projectId:z.uuid(),startImageId:z.uuid(),endImageId:z.uuid().optional(),referenceImageIds:z.array(z.uuid()).max(3).default([]),intent:z.string().max(4000).default(""),seconds:z.number().min(1).max(30)}).strict();
/* The answer is one finished prompt in the H3 video style (cinematography.ts H3_VIDEO_STYLE); JSON only carries it safely. */
const resultSchema=z.object({prompt:z.string().trim().min(40)}).passthrough();
/** A beat's time span at the start of a line, for example "0–3s" or "02.5-05s". */
const BEAT=/^\s*\d+(?:\.\d+)?\s*s?\s*[-–]\s*\d+(?:\.\d+)?\s*s\b/m;

/** The "Write prompt from images" writer: one H3 video prompt in the app's video style, from the start picture. */
export function videoPromptInstruction(hasEnd:boolean,referenceCount=0){
  const imageRoles=referenceCount?`the images in order: first is the start, the next ${referenceCount} ${referenceCount===1?"is an additional reference":"are additional references"}${hasEnd?", and the last is the intended end":""}`:hasEnd?"both images in order: first is the start and second is the intended end":"the single start image";
  const referenceInstructions=referenceCount?`In the REFERENCES block call the start <Picture 1> and the additional reference images ${Array.from({length:referenceCount},(_,i)=>`<Picture ${i+2}>`).join(", ")}. <Picture 1> is the primary source for the scene, composition and starting subject; the other images are supplementary and must not replace the scene unless the user asks. Give each additional image its role according to the user's direction. If no role was specified, describe it as an additional visual reference without inventing a replacement or claiming it is the start frame. Do not add keep or never lines that contradict the requested use of a reference.`:"";
  return `Write an accurate image-to-video prompt for the MiniMax H3 video model. Inspect ${imageRoles}. The user's direction is the primary instruction: faithfully include its requested action, style, camera, sound and changes; never replace or contradict it with generic defaults. ${referenceInstructions} Ground every visual detail in the images and do not invent identities, dialogue or major events. ${hasEnd?"The beats describe a plausible continuous transition from the first image to the end image, and the last beat ends exactly on the end image.":"When no action was requested, the beats describe natural, restrained motion suited to the image."} The first beat starts from the start picture as it is: keep its identity, composition and background unless the user asks to change them. ${H3_VIDEO_STYLE} ${CAMERA_MOVE_WITH_PURPOSE} ${GENERATION_PITFALLS} Return only a JSON object {"prompt": "<the whole prompt, blocks separated by blank lines>"}.`;
}
export function parseVideoPrompt(text:string){
  try{const value=resultSchema.parse(JSON.parse(extractJsonObject(text)));if(!BEAT.test(value.prompt))throw new Error("no timed beat");return value.prompt.replace(/\r\n/g,"\n").replace(/\n{3,}/g,"\n\n");}
  catch{throw new HttpError(502,"The prompt assistant could not produce a usable prompt. Your text was not changed.");}
}
export async function videoPromptRoutes(app:FastifyInstance,pool:Pool,store:DiskStore){
  app.post("/api/v1/workspaces/:workspaceId/video-prompt",async request=>{
    const {workspaceId}=z.object({workspaceId:z.uuid()}).parse(request.params);
    await member(pool,request,workspaceId,"creator");
    const body=requestSchema.parse(request.body??{}),ids=[body.startImageId,...body.referenceImageIds,...(body.endImageId?[body.endImageId]:[])];
    const images:AiTextImage[]=[];
    for(const id of ids){
      const asset=(await pool.query("SELECT storage_key,content_type FROM assets WHERE workspace_id=$1 AND project_id=$2 AND id=$3",[workspaceId,body.projectId,id])).rows[0];
      if(!asset||!['image/jpeg','image/png','image/webp'].includes(asset.content_type))throw new HttpError(404,"A reference image is unavailable in this project.");
      const file=await store.file(workspaceId,asset.storage_key);
      if((await stat(file)).size>15*1024*1024)throw new HttpError(413,"The reference image is too large for the prompt assistant.");
      images.push({mediaType:asset.content_type,bytes:await readFile(file)});
    }
    const provider=imageTextProvider(await aiTextSettings(pool,workspaceId));
    if(!provider)throw new HttpError(503,"Reading images needs ChatGPT or a text API. Connect one in Settings.");
    const answer=await generateText(provider,{workspaceId,system:videoPromptInstruction(!!body.endImageId,body.referenceImageIds.length),prompt:`Duration: ${body.seconds} seconds. User direction: ${body.intent.trim()||"No additional direction; choose subtle motion."}`,images,maxTokens:2000,json:true},{pool});
    return {prompt:parseVideoPrompt(answer.text),provider:answer.provider,model:answer.model};
  });
}
