/* A prompt template filled in from the wired pictures (user 2026-12-14: "the selected template should rewrite a prompt in
   the template format about the added reference, if there are references added"). The template keeps every line, label
   and fixed sentence; only its slots ([bracketed] parts and generic placeholder words) take what the pictures show.
   Reads pictures with the workspace's picture-reading text service (imageTextProvider), as "Write prompt from images"
   (video-prompt.ts). The answer is checked: a lost line or a bracket left over keeps the person's text unchanged. */
import {readFile,stat} from "node:fs/promises";
import type {FastifyInstance} from "fastify";
import type {Pool} from "pg";
import {z} from "zod";
import {HttpError,member} from "./auth";
import {aiTextSettings,generateText,imageTextProvider,type AiTextImage} from "./ai-text";
import type {DiskStore} from "./storage";
import {extractJsonObject} from "./storyboard-plan";

const requestSchema=z.object({projectId:z.uuid(),imageIds:z.array(z.uuid()).min(1).max(8),template:z.string().trim().min(20).max(12000),direction:z.string().max(4000).default("")}).strict();

export function templateInstruction(count:number){
  const pictures=count===1?"Picture 1 is @Image 1.":`The pictures are in order: picture 1 is @Image 1, picture 2 is @Image 2${count>2?", and so on":""}.`;
  return `You fill in a prompt template for an image model from the attached pictures. ${pictures} Return the template with every line, every label (the capitalised words before a colon) and every fixed sentence kept word for word and in the same order, including the Avoid line. Replace only the parts in square brackets and the generic placeholder words that stand for the subject (such as "a person", "location", "visible pores, age-true texture, one or two specific small imperfections", "every garment exactly as worn") with specific details read from the pictures. For a person: one specific age, heritage only if clearly visible, build, hair (colour, length, cut), facial hair, the exact garments with exact colours, fit and length, any prop they always carry, and one or two specific small imperfections. For a place: what it is with its era and budget, its materials and wear, each light source with its colour temperature, and the dominant, secondary and accent colours with the objects that make them. Describe everything as it would look in a real photograph, even when a picture is a drawing, a sketch or a render: name real materials, real skin and real fabric. Where the template describes the person or place, start that slot with "the person in @Image 1, " or "the place in @Image 1, " and then the details. The person is always fully clothed in every panel: end the person's slot with ", wearing " and the garments seen at the neck and shoulders, so a head-and-shoulders panel shows them too (a sheet from a manga drawing came back with a bare upper body, 2026-12-14). Follow the user's direction when one is given. Never add or remove lines and leave no square brackets. Return only a JSON object {"prompt": "<the whole filled template, line breaks kept>"}.`;
}

/** The labelled lines of a template (CENTRE PANEL, WARDROBE, Avoid ...): the answer must keep all of them in order. */
export function templateLabels(text:string){
  return text.split(/\r?\n/).map(line=>line.match(/^([A-Z][A-Za-z0-9 ()\-\/]{1,40}):/)?.[1]).filter((label):label is string=>!!label);
}

/** The filled template, or a 502 when it lost a labelled line, kept a bracket slot or changed its first line's start. */
export function parseFilledTemplate(answer:string,template:string){
  let prompt="";
  try{prompt=String(z.object({prompt:z.string().trim().min(40)}).passthrough().parse(JSON.parse(extractJsonObject(answer))).prompt);}
  catch{throw new HttpError(502,"The prompt assistant could not fill in the template. Your text was not changed.");}
  prompt=prompt.replace(/\r\n/g,"\n").replace(/\n{3,}/g,"\n\n").trim();
  const want=templateLabels(template),got=templateLabels(prompt);
  const kept=want.every((label,index)=>got[index]===label)&&got.length===want.length;
  /* The fixed words the template opens with, up to its first slot ("Empty [LOCATION, ..." keeps "Empty"). */
  const head=template.trim().split("[")[0].split(/\s+/).slice(0,2).join(" ").trim();
  if(!kept||/\[[^\]\n]{2,}\]/.test(prompt)||!prompt.startsWith(head))
    throw new HttpError(502,"The prompt assistant changed the template's lines. Your text was not changed.");
  return prompt;
}

export async function templateFromPicturesRoutes(app:FastifyInstance,pool:Pool,store:DiskStore){
  app.post("/api/v1/workspaces/:workspaceId/template-from-pictures",async request=>{
    const {workspaceId}=z.object({workspaceId:z.uuid()}).parse(request.params);
    await member(pool,request,workspaceId,"creator");
    const body=requestSchema.parse(request.body??{});
    const images:AiTextImage[]=[];
    for(const id of body.imageIds){
      const asset=(await pool.query("SELECT storage_key,content_type FROM assets WHERE workspace_id=$1 AND project_id=$2 AND id=$3",[workspaceId,body.projectId,id])).rows[0];
      if(!asset||!["image/jpeg","image/png","image/webp"].includes(asset.content_type))throw new HttpError(404,"A wired picture is unavailable in this project.");
      const file=await store.file(workspaceId,asset.storage_key);
      if((await stat(file)).size>15*1024*1024)throw new HttpError(413,"A wired picture is too large for the prompt assistant.");
      images.push({mediaType:asset.content_type,bytes:await readFile(file)});
    }
    const provider=imageTextProvider(await aiTextSettings(pool,workspaceId));
    if(!provider)throw new HttpError(503,"Reading pictures needs ChatGPT or a text API. Connect one in Settings.");
    const started=Date.now();
    const answer=await generateText(provider,{workspaceId,system:templateInstruction(images.length),prompt:`User direction: ${body.direction.trim()||"none"}\n\nTEMPLATE:\n${body.template}`,images,maxTokens:2500,json:true},{pool});
    return {prompt:parseFilledTemplate(answer.text,body.template),provider:answer.provider,model:answer.model,seconds:Math.round((Date.now()-started)/1000)};
  });
}
