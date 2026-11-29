import definition from "../../scripts/prompt-interpreter/interpreter.json";
import type {ApiGraph} from "../workflow/build";

/** The prompt interpreter for Create Video (, user 2026-11-28: "whatever I write in my prompt, it should
 *  interpret it and pass it on"). The local writer reads the shot text as written and says what H3 must be told
 *  explicitly; the user's words stay and these lines follow them. One definition for every surface (CONVE-2707):
 *  scripts/prompt-interpreter/interpreter.json, read here and by the Film Studio's cf_interpret.py, whose functions
 *  these mirror (test/prompt-interpreter.test.ts keeps them equal). The worker call lives in server/prompt-interpreter.ts. */

export type InterpreterAnswer={camera:string;keep:string;motion:string;words:string;plain:boolean};
/** What a reading stored on the run: the text it was read from, the lines, the model and the definition's version. */
export type Said={for:string;lines:string[];model:string;version:number};

export const INTERPRETER=definition as {version:number;models:string[];max_tokens:number;system:string;user:string;words_line:string};

/** The H3 video nodes whose prompt is the user's shot text. */
const VIDEO=new Set(["MiniMaxH3ImageToVideo","MiniMaxH3ReferenceToVideo"]);
const squash=(text:unknown)=>String(text??"").split(/\s+/).filter(Boolean).join(" ");

/** The text a reading is made from, as cf_interpret.source() builds it (no Camera field in Create Video). */
export function interpreterSource(text:string,camera=""):string{
  const action=squash(text),cam=squash(camera);
  return action+(cam?`\nCamera: ${cam}`:"");
}

export function interpreterUser(text:string,first:boolean):string{
  return INTERPRETER.user.replace("{first}",first?"yes":"no").replace("{text}",interpreterSource(text));
}

/** The model's JSON answer, or undefined. Tolerates words around the JSON and a fenced block. */
export function parseInterpreterAnswer(answer:unknown):InterpreterAnswer|undefined{
  const text=String(answer??"").replace(/<think>[\s\S]*?<\/think>/g,"");
  const start=text.indexOf("{"),end=text.lastIndexOf("}");
  if(start<0||end<=start)return undefined;
  let data:unknown;
  try{data=JSON.parse(text.slice(start,end+1));}catch{return undefined;}
  if(!data||typeof data!=="object"||Array.isArray(data))return undefined;
  const d=data as Record<string,unknown>;
  const plain=d.plain!==false&&String(d.plain).toLowerCase()!=="false";
  return {camera:squash(d.camera||""),keep:squash(d.keep||""),motion:squash(d.motion||""),words:squash(d.words||""),plain};
}

const sentence=(text:string)=>{const t=text.trim(),c=t?t[0].toUpperCase()+t.slice(1):t;return !c||/[.!?]$/.test(c)?c:`${c}.`;};

/** The camera sentence as the video model reads it best: it names the camera, and a handheld camera is never told it
 *  must not move or shake (cf_interpret.camera_line). */
export function cameraLine(text:string):string{
  let t=text.trim();
  if(/handheld/i.test(t))t=t.replace(/,?\s*(?:and|but)?\s*must not\b.*$/i,"").trim();
  if(t&&!/camera/i.test(t))t=`Camera: ${t}`;
  return sentence(t);
}

/** The lines that follow the user's words: camera, what stays, motion (only for a text that is not plain English),
 *  on-screen words. */
export function interpreterLines(data:InterpreterAnswer|undefined):string[]{
  if(!data)return [];
  const out=[cameraLine(data.camera),sentence(data.keep)];
  if(!data.plain)out.push(sentence(data.motion));
  const words=data.words.trim().replace(/^["“”]+|["“”]+$/g,"").trim();
  if(words)out.push(INTERPRETER.words_line.replace("{words}",words));
  return out.filter(Boolean);
}

export function interpreterGraph(model:string,text:string,first:boolean){
  return {
    "1":{class_type:"CLIPLoader",inputs:{clip_name:model,type:"minimax",device:"default"}},
    "2":{class_type:"PrimitiveStringMultiline",inputs:{value:INTERPRETER.system}},
    "3":{class_type:"TextGenerateV2",inputs:{clip:["1",0],prompt:interpreterUser(text,first),max_length:INTERPRETER.max_tokens,
      sampling_mode:"off",thinking:false,use_default_template:true,mtp:"auto",system_prompt:["2",0]}},
    "4":{class_type:"PreviewAny",inputs:{source:["3",0]}},
  };
}

/** The shot text of a compiled graph: its first H3 video node with a plain prompt (not one written in H3's sectioned
 *  format already), and whether it starts from a picture. */
export function shotOf(graph:ApiGraph):{text:string;first:boolean}|undefined{
  for(const node of Object.values(graph)){
    if(!VIDEO.has(node.class_type)||typeof node.inputs.prompt!=="string")continue;
    const text=node.inputs.prompt.trim();
    if(!text||/^embedding:/i.test(text)||/^(subject_definitions|integrated_multimodal_description):/m.test(text))return undefined;
    const first=Array.isArray(node.inputs.first_frame)||Object.keys(node.inputs).some(key=>key.startsWith("ref_images."));
    return {text,first};
  }
  return undefined;
}

/** The reading's lines after the user's words in every H3 video node whose text it was read from. A reading of another
 *  text (edited since) is never used. */
export function applySaid(graph:ApiGraph,said:Said|undefined){
  if(!said?.lines?.length||said.version!==INTERPRETER.version)return;
  for(const node of Object.values(graph)){
    if(!VIDEO.has(node.class_type)||typeof node.inputs.prompt!=="string")continue;
    const text=node.inputs.prompt.trim();
    if(interpreterSource(text)!==said.for)continue;
    node.inputs.prompt=`${text.replace(/\.+$/,"")}. ${said.lines.join(" ")}`;
  }
}
