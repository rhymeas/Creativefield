import {annotationSummary} from "../../image/annotations";
import {mapPictureMentions} from "../prompt-reference";
/** Simple mode chats: a chat is a thin record over the project's runs. These helpers read and write
 *  threads and turn a chat message into the same `/runs` bodies the tool tiles send (`intentRunBodies`). */
import type {CapabilityManifestV2} from "../../capabilities/types";
import {workspacePath,type Call,type Run,type Worker} from "../api";
import {intentRunBodies,type IntentChoice,type RunSettings} from "../intent/plan";
import {composerReadyWorker} from "../state";

export type Thread={id:string;workspace_id:string;project_id:string;created_by:string;title:string;created_at:string;updated_at:string;archived_at:string|null;/** A run of this chat is still being made. */active?:boolean};

/** Renames a chat in place (rule 84). */
export const renameThread=(call:Call,workspace:string,id:string,title:string)=>call<Thread>(workspacePath(workspace,`threads/${id}`),"PATCH",{title});
export const listThreads=(call:Call,workspace:string,q="")=>call<Thread[]>(workspacePath(workspace,`threads${q.trim()?`?q=${encodeURIComponent(q.trim())}`:""}`));
export const createThread=(call:Call,workspace:string,projectId:string,title:string)=>call<Thread>(workspacePath(workspace,"threads"),"POST",{projectId,title});

/** A chat is named after its first message: the first line, cut at a word near 60 characters. */
export function threadTitle(text:string){
  const line=text.trim().split(/\r?\n/)[0].replace(/\s+/g," ");
  if(line.length<=60)return line;
  const cut=line.slice(0,60),space=cut.lastIndexOf(" ");
  return `${(space>30?cut.slice(0,space):cut).trimEnd()}…`;
}

/** The choices a chat message can run itself; the rest (Trim, Storyboard, Motion…) open a tool in Studio. */
export type RunnableChoice=Extract<IntentChoice,{kind:"image"|"image-reference"|"video"|"video-reference"}>;
export const runsInChat=(choice:IntentChoice):choice is RunnableChoice=>["image","image-reference","video","video-reference"].includes(choice.kind);

/** The `/runs` bodies for one chat message, each on a ready local worker for the graph it really runs on,
 *  or `undefined` when no worker is ready for one of them. */
export function chatRunBodies(choice:RunnableChoice,request:{text:string;referenceId?:string;moreReferenceIds?:string[];catalogue:CapabilityManifestV2[];workers:Worker[];projectId:string;idempotencyKey:string;threadId:string;seed:number;settings?:RunSettings}){
  const {catalogue,workers}=request;
  const bodies=intentRunBodies(choice,{text:request.text,referenceId:request.referenceId,moreReferenceIds:request.moreReferenceIds,catalogue,seed:request.seed,settings:request.settings,
    scope:{projectId:request.projectId,workerId:"",routeId:"local",idempotencyKey:request.idempotencyKey}});
  const placed=bodies.map(body=>{
    const runs=catalogue.find(manifest=>manifest.id===body.capabilityId);
    const workerId=runs?composerReadyWorker(runs,workers):"";
    return workerId?{...body,workerId,threadId:request.threadId}:undefined;
  });
  return placed.every(Boolean)?placed as Array<NonNullable<typeof placed[number]>>:undefined;
}

/** One message's runs make one turn: a model that makes several pictures sends one run per picture, at once and with
 *  the same words and inputs, so they sit side by side under one title. */
export function turnsOf<T extends Pick<Run,"capability_id"|"created_at"|"invocation">>(runs:readonly T[]):T[][]{
  const turns:T[][]=[];
  for(const run of runs){
    const last=turns.at(-1)?.at(-1);
    const same=!!last&&last.capability_id===run.capability_id&&last.invocation?.controls?.prompt===run.invocation?.controls?.prompt&&JSON.stringify(turnOf(last))===JSON.stringify(turnOf(run))
      &&Math.abs(Date.parse(run.created_at)-Date.parse(last.created_at))<15_000;
    if(same)turns.at(-1)!.push(run);else turns.push([run]);
  }
  return turns;
}

/* A label before a colon ("Film still: a woman…") is skipped; an instruction's opening ("Make the", "Change her")
   is dropped, so the heading names the thing: "Make the wool jacket deep navy, keep the rest" -> "Wool jacket deep navy". */
const OPENING=/^(please\s+)?(make|turn|change|replace|give|add|put|render|create|generate|show|redraw|repaint|paint|dress|swap|recolou?r|edit|draw|move|let)\s+((the|a|an|this|that|it|her|his|its|their|my|our)\s+)?/i;
const ARTICLE=/^(the|a|an)\s+/i;

/** A turn's heading without any model (user 2026-12-04: titles with "super little memory"): the first phrase of what
 *  was asked, its instruction opening dropped, at most six words. An API text model may name it better
 *  (server/turn-titles.ts, `turn_title`). */
export function shortTitle(prompt:string){
  let text=prompt.trim().replace(/\s+/g," ");
  const label=text.match(/^([^:.!?\n]{1,24}):\s+(.{8,})$/);
  if(label&&label[1].trim().split(" ").length<=3)text=label[2];
  /* A phrase also ends where the asking turns to how ("… so it looks real", "… while keeping the face"). */
  let phrase=(text.split(/(?<=[.!?:;,])\s|\r?\n|\s[-–—]\s|\s(?=(?:so|while|keeping|but)\s)/i)[0]??"").replace(/[.!?:;,]+$/,"");
  const plain=phrase.replace(OPENING,"").replace(ARTICLE,"");
  if(plain.split(" ").filter(Boolean).length>=2)phrase=plain;
  const words=phrase.split(" ").filter(Boolean);
  const capital=(line:string)=>line?line[0].toUpperCase()+line.slice(1):line;
  if(words.length<=6)return capital(phrase);
  /* Cut at six words, then drop the small words a cut leaves hanging ("photograph of the…"). */
  const kept=words.slice(0,6);
  while(kept.length>2&&/^(a|an|the|of|in|on|at|to|with|and|or|by|for|from|inside|into)$/i.test(kept.at(-1)!))kept.pop();
  return `${capital(kept.join(" "))}…`;
}

/** A turn's heading: the first sentence of what was asked (the whole prompt stays below it to read and copy). */
export function turnTitle(prompt:string){
  const first=(prompt.trim().split(/(?<=[.!?])\s|\r?\n/)[0]??"").replace(/\s+/g," ");
  if(first.length<=140)return first;
  const cut=first.slice(0,140),space=cut.lastIndexOf(" ");
  return `${(space>80?cut.slice(0,space):cut).trimEnd()}…`;
}

/** What a turn shows from its run: the words asked (not the model's built-in default, `builtIn`) and the media given; `videos` are the references given as clips
 *  (a video input such as first_video or source_video), shown by their first frame. A mask (a port of type mask, `ports` from the manifest,
 *  or named so) is a working file of the run and never shows. */
export function turnOf(run:Pick<Run,"invocation">,builtIn?:unknown,ports?:ReadonlyArray<{id:string;type:string}>){
  /* A model's own default words (an upscaler's "masterpiece, 8k") are not what the person asked: the turn has none. */
  /* An edit model's picture tokens (<image_2>) read again as the person wrote them (@Image 2): the chat fills ports in order. */
  const words=String(run.invocation?.controls?.prompt??"").replace(/<image_(\d{1,2})>/g,"@Image $1"),prompt=builtIn!==undefined&&words===String(builtIn)?"":words;
  const given=Object.entries(run.invocation?.inputs??{}).filter((entry):entry is [string,string]=>typeof entry[1]==="string"&&entry[1].length>0
    &&!/mask/i.test(entry[0])&&ports?.find(port=>port.id===entry[0])?.type!=="mask");
  const summary=annotationSummary(prompt);
  if(summary!==undefined&&given.length>=2){
    // The second image is the working guide. Restore the reference numbers seen in the input.
    const shown=mapPictureMentions(summary,slot=>slot>2&&slot<=given.length?`@Image ${slot-1}`:undefined);
    return {prompt:shown,references:given.filter((_,i)=>i!==1).map(([,id])=>id),videos:[]};
  }
  return {prompt,references:given.map(([,id])=>id),videos:given.filter(([port])=>/video/.test(port)).map(([,id])=>id)};
}
