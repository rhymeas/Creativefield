/** What a canvas block says about itself when it failed or cannot run: a card on the block, where its result is asked
 *  for, and the way out on its button (Install, Start ComfyUI). */
import type {ReactNode} from "react";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {ProblemCard} from "../../ds/problem-card";
import type {Run,Worker} from "../api";
import {plainProblem} from "../problems";
import {failedTitle,useRetry,type RetryConsent} from "../run-failures";
import {blockModel,blockTask,type BlockProblem} from "./blocks";
import {ASK_ADMIN,gapFix} from "./gap-fix";
import {setupRunning,showSetup} from "../setup-running";
import {resultKind} from "./starting";
import type {BlockItem,MediaItem} from "./board";

export type BlockAlert={card:ReactNode;fix?:{label:string;onClick:()=>unknown;busy?:boolean};state?:"failed"|"needs"};

const MANY:Record<string,string>={image:"pictures",video:"videos",model3d:"3D models"};
type Install={message:(problem:BlockProblem|null)=>{tone:"info"|"error";text:string;action?:{label:string;onClick:()=>void}}|null};
type Starter={starting:string;failed:string;said?:string;start:(workerId:string)=>unknown;check:(workerId:string)=>unknown};

type Action={label:string;onClick:()=>unknown};
/** The failure on a block, with its Try again; a paid repeat is confirmed first. */
export function FailedCard({blockId,title,text,details,way,onRetry,onRemove}:{blockId:string;title:string;text:string;details?:string;
  /** The way out that stands in Try again's place; `false` when the block's own button is it. */way:Action|false|undefined;
  onRetry:(consent?:RetryConsent)=>unknown;onRemove:()=>void}){
  const {blocked,said,action,dialog}=useRetry(onRetry,undefined,blockId),refused=blocked??said;
  return <><ProblemCard title={title} text={refused?plainProblem(refused).text:text} details={details}
    action={way===false?undefined:way??action} onDismiss={onRemove} dismissLabel="Remove"/>{dialog}</>;
}

/** What a block says under its action. Away from the server no model is known to be ready, and none is missing. */
export const cardProblem=(canEdit:boolean,offline:boolean,detail:()=>BlockProblem|null):BlockProblem|null=>!canEdit?{text:"Viewers cannot run blocks",tone:"error"}
  :offline?{text:"CreativeField is not answering. It reconnects by itself.",tone:"error"}:detail();

export function blockAlert({block,inputs,model,catalogue,workers,runs,sendError,problem,install,starter,admin,onRetry,onRemove,onModels}:{
  block:BlockItem;inputs:readonly MediaItem[];model?:CapabilityManifestV2;catalogue:readonly CapabilityManifestV2[];workers:readonly Worker[];
  /** The block's runs, by id. */runs:ReadonlyMap<string,Run>;/** A press that never became a run. */sendError?:string;problem:BlockProblem|null;
  install:Install;starter:Starter;/** May start or check ComfyUI. */admin:boolean;
  /** With the runs of the last press that failed; none when the press never became a run. */onRetry:(failedRunIds:string[],consent?:RetryConsent)=>unknown;/** Takes the failures off the block. */onRemove:(runIds:string[])=>void;onModels:()=>void;
}):BlockAlert|null{
  const task=blockTask(block,inputs),tool=problem?.tone==="error"&&!model&&task&&task!=="palette"?blockModel(task,catalogue,inputs,undefined,block.block):undefined;
  const gap=tool?gapFix(tool,workers,admin):null;
  /* The way out takes the button's place. Install says what it is doing while it runs. */
  let fix:BlockAlert["fix"],working="",waiting:{label:string;onClick:()=>unknown}|undefined,note="";
  if(gap?.kind==="start"||gap?.kind==="check"){
    const busy=starter.starting===gap.worker.id;
    fix={label:gap.kind==="start"?(busy?"Starting…":"Start ComfyUI"):(busy?"Checking…":"Check again"),busy,onClick:()=>(gap.kind==="start"?starter.start:starter.check)(gap.worker.id)};
    note=starter.failed?plainProblem(starter.failed).text:"";
  }else if(gap?.kind==="connect")fix={label:"Open Models",onClick:onModels};
  else if(gap?.kind==="setup")fix={label:"See setup progress",onClick:showSetup};
  else if(gap?.kind==="install"){
    const said=install.message(problem);
    if(said?.action?.label==="Install")fix={label:"Install",onClick:said.action.onClick};
    else if(said?.action){waiting=said.action;note=said.text;}
    else if(said)working=said.text;
  }
  /* An earlier start is still coming up: that is what the person needs to know, before an older failed run. */
  if(gap?.kind==="start"&&starter.said)return {fix,state:"needs",card:<ProblemCard tone="working" text={starter.said}/>};
  /* Everything the last press sent counts, not only its last run. */
  const lastId=block.runs.at(-1),pressed=lastId?block.press?.includes(lastId)?block.press.filter(id=>block.runs.includes(id)):[lastId]:[];
  const failed=pressed.filter(id=>{const run=runs.get(id);return run?.state==="failed"&&!plainProblem(run.error??"").calm;});
  const raw=sendError??(failed.length?runs.get(failed[0])!.error??"The run stopped without a result.":undefined);
  const plain=raw===undefined?undefined:plainProblem(raw);
  if(plain&&!plain.calm){
    const kind=resultKind(block)==="model"?"model3d":resultKind(block);
    const title=block.block==="extract"&&task==="palette"?"The colours were not read":!sendError&&pressed.length>1?`${failed.length} of ${pressed.length} ${MANY[kind]??"results"} were not made`:failedTitle(kind);
    const retried=sendError?[]:failed;
    return {fix,state:"failed",card:<FailedCard blockId={block.id} title={title} text={plain.text} details={plain.details} way={fix||working?false:waiting}
      onRetry={consent=>onRetry(retried,consent)} onRemove={()=>onRemove(retried)}/>};
  }
  /* A press that stopped part way, read after a reload: the requests that were not sent went with the page. */
  if(block.notSent&&!sendError)return {fix,state:"needs",card:<ProblemCard tone="needs" text={`${block.notSent} of the last press ${block.notSent===1?"was":"were"} not sent. Generate starts a full new set.`} onDismiss={()=>onRemove([])} dismissLabel="Remove"/>};
  if(working)return {state:"needs",card:<ProblemCard tone="working" text={working}/>};
  if(gap&&problem)return {fix,state:"needs",card:<ProblemCard tone={gap.kind==="setup"||gap.kind==="restarting"?"working":"needs"} text={note||(gap.kind==="start"?"ComfyUI is not running. Start it, then generate.":gap.kind==="check"?"ComfyUI is not answering. Start it on that computer, then check again."
    :gap.kind==="ask"?ASK_ADMIN
    :gap.kind==="connect"?"No ComfyUI is connected yet.":gap.kind==="setup"?setupRunning()??problem.text:problem.text)} action={waiting}/>};
  return null;
}

