/** The chat's answer to a message that did not go out: the person's words and pictures as their turn, and one calm card
 *  with the reason and the way on: Install, Start ComfyUI, or the same message again. */
import {useState} from "react";
import {ThreadTurn,Thumb} from "../../ds";
import {ProblemCard} from "../../ds/problem-card";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {modelName} from "../../capabilities/model-names";
import {assetThumbUrl,type Call,type Worker} from "../api";
import {gapFix} from "../canvas/gap-fix";
import {useStartComfy} from "../canvas/start-comfy";
import {useInstallJob} from "../InstallProgress";
import {plainProblem} from "../problems";
import {installTarget,RESTARTING} from "../tool-gap";
import {ToolInstallDialog} from "../ToolInstall";
import {useInstallOffer} from "../useInstallOffer";
import {useSetupLine} from "../use-setup-running";
import {showSetup} from "../setup-running";
import {workerReadiness} from "../state";
import {shortTitle} from "./threads";
import type {Unsent} from "./unsent";

export function UnsentTurn({unsent,tool,call,workspaceId,workers:given,canInstall,admin,busy,offline,onSend,onRemove}:{
  unsent:Unsent;/** The model that would take this message. */tool?:CapabilityManifestV2;call:Call;workspaceId:string;workers:Worker[];canInstall:boolean;/** May start or check ComfyUI. */admin:boolean;busy:boolean;/** The server is not answering. */offline?:boolean;
  /** Sends the same words and pictures, with the workers as they are now. */onSend:(workers:Worker[])=>unknown;onRemove:()=>void;
}){
  const starter=useStartComfy(call,workspaceId,given),workers=starter.workers;
  const gap=tool?gapFix(tool,workers,admin):null;
  const target=installTarget(workers),installing=gap?.kind==="install"&&canInstall&&!!target;
  const [open,setOpen]=useState(false),[install,setInstall]=useState(false);
  const {job,setJob}=useInstallJob(call,workspaceId,installing,()=>setInstall(true));
  const setup=useSetupLine();
  const offer=useInstallOffer({call,workspaceId,workerId:target?.id,capabilityId:tool?.id??"",needsFiles:installing,
    missing:tool&&target?workerReadiness(tool,target).missing?.length:undefined,job});
  const name=tool?modelName(tool.title):"This model";
  let card;
  if(offline){
    card=<ProblemCard tone="working" title="CreativeField is not answering" text="Your message is kept. It reconnects by itself." onDismiss={onRemove} dismissLabel="Remove"/>;
  }else if(gap?.kind==="start"||gap?.kind==="check"){
    const starting=starter.starting===gap.worker.id,why=starter.failed?plainProblem(starter.failed):undefined;
    card=<ProblemCard tone={why?"failed":starter.said?"working":"needs"} title={why?"ComfyUI did not start":starter.said?"ComfyUI is starting":"ComfyUI is not running"} text={why?.text??(starter.said||"Your message is kept. Send it once ComfyUI answers.")} details={why?.details}
      action={gap.kind==="start"?{label:starting?"Starting…":"Start ComfyUI",busy:starting,brand:true,onClick:()=>starter.start(gap.worker.id)}
        :{label:"Check again",busy:starting,onClick:()=>starter.check(gap.worker.id)}} onDismiss={onRemove} dismissLabel="Remove"/>;
  }else if(gap?.kind==="ask"){
    card=<ProblemCard tone="needs" title="ComfyUI is not running" text="Your message is kept. Ask an admin to start ComfyUI, then send it." action={{label:"Send again",busy,onClick:()=>onSend(workers)}} onDismiss={onRemove} dismissLabel="Remove"/>;
  }else if(gap?.kind==="setup"){
    card=<ProblemCard tone="working" title="CreativeField is being set up" text={`Your message is kept. ${setup??""}`} action={{label:"See setup progress",onClick:showSetup}} onDismiss={onRemove} dismissLabel="Remove"/>;
  }else if(gap?.kind==="restarting"){
    card=<ProblemCard tone="working" title={RESTARTING.title} text={`Your message is kept. ${RESTARTING.text}`} onDismiss={onRemove} dismissLabel="Remove"/>;
  }else if(gap?.kind==="connect"){
    card=<ProblemCard tone="needs" title="Not connected to ComfyUI" text="Your message is kept. Set ComfyUI up in Models, then send it." action={{label:"Open Models",onClick:()=>{location.hash="catalogue";}}} onDismiss={onRemove} dismissLabel="Remove"/>;
  }else if(gap?.kind==="install"&&!install){
    card=offer.line?<ProblemCard tone="working" title={`${name} is being installed`} text={offer.line} onDismiss={onRemove} dismissLabel="Remove"/>
      :<ProblemCard tone="needs" title={`${name} is not installed yet`} text={canInstall&&target?"Your message is kept. Install the model, then send it.":"Your message is kept. An admin can install the model in Models."}
        action={offer.offer?{label:offer.offer.bytes?`Install · ${(offer.offer.bytes/1e9).toFixed(1)} GB`:"Install",brand:true,onClick:()=>setOpen(true)}:{label:"Open Models",onClick:()=>{location.hash="catalogue";}}}
        onDismiss={onRemove} dismissLabel="Remove"/>;
  }else{
    /* Nothing is in the way any more: the failure it had, or simply "send it". */
    const why=unsent.reason&&!install?plainProblem(unsent.reason):undefined;
    card=<ProblemCard tone={why?"failed":"needs"} title={why?"Your message was not sent":"Ready to send"} text={why?.text??"Your words and pictures are still here."} details={why?.details}
      action={{label:why?"Try again":"Send again",busy,onClick:()=>onSend(workers)}} onDismiss={onRemove} dismissLabel="Remove"/>;
  }
  return <>
    <ThreadTurn title={shortTitle(unsent.words)} prompt={unsent.words}
      references={unsent.pictures.length?unsent.pictures.map(picture=><Thumb key={picture.id} mini src={assetThumbUrl(workspaceId,picture.id,160)} label="Picture given"/>):undefined}>
      {card}
    </ThreadTurn>
    {open&&tool&&target&&<ToolInstallDialog tool={tool} worker={target} call={call} workspaceId={workspaceId} onClose={()=>setOpen(false)} onStarted={started=>{setJob(started);setOpen(false);}}/>}
  </>;
}
