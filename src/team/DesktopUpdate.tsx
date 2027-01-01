// The installed desktop app's own update, one quiet pill in the top bar (rule 17). The shell owns the states
// (desktop/update-machine.mjs); this only says them. Hidden while there is nothing to say. Button states and
// wording follow T3 Code's desktopUpdate.logic.ts (https://github.com/pingdotgg/t3code, MIT).
import {useEffect,useState} from "react";
import {Sparkles} from "lucide-react";
import {Button,Dialog,LinkButton,Meta,Notice,Pill} from "../ds";
import {GITHUB_URL} from "../desktop-release";
import {platform,type Platform,type UpdateState} from "../platform/bridge";
import {storedOwner} from "./api";
import {onlyHere,saveAll} from "./unsaved-work";
import {runningWork} from "./running-work";

type View={label:string;title:string;/** restart: at once, asked only when work would be lost or stopped; retry: look again. Absent while something is under way. */action?:"restart"|"retry"};

/** Pure: what the pill says for a state, or nothing. */
export function desktopUpdateView(state:UpdateState):View|null{
  const {notApplied}=state;
  const retry=(title:string,action:View["action"])=>({label:"Retry update",title,action});
  switch(state.kind){
    case "available":return {label:"Updating 0%",title:`Downloading CreativeField ${state.version}`};
    case "downloading":return {label:`Updating ${state.percent}%`,title:`Downloading CreativeField ${state.version}`};
    case "installing":return {label:"Installing update",title:`CreativeField ${state.version} is being installed and opens again by itself`};
    case "failed":return retry(`CreativeField ${state.version} could not be downloaded`,"retry");
    case "ready":return state.error||notApplied===state.version
      ?retry(`CreativeField ${state.version} is downloaded`,"restart")
      :{label:"Restart to update",title:`CreativeField ${state.version} is downloaded. CreativeField opens again by itself.`,action:"restart"};
    default:return notApplied?retry(`Update ${notApplied} did not apply`,"retry"):null;
  }
}

export const releaseNotesUrl=(version:string)=>`${GITHUB_URL}/releases/tag/v${encodeURIComponent(version)}`;

/** Saves what can be saved, then installs. False: a restart would stop running work, or lose something that exists
 *  only in this window, so the person is asked first. */
export async function restartToUpdate(install:()=>Promise<unknown>,userId=storedOwner()?.id??""){
  await saveAll(userId);
  if(runningWork()||onlyHere())return false;
  await install();
  return true;
}

/** Looks again because the person asked; what could not be had is returned, never swallowed. */
export async function retryCheck(check:Platform["update"]["check"]){
  try{return (await check()).checkFailed?"No connection. Try again when you are online.":undefined;}
  catch{return "No connection. Try again when you are online.";}
}

export function DesktopUpdate({updates=platform.update}:{updates?:Pick<Platform["update"],"state"|"subscribe"|"check"|"install">}){
  const [state,setState]=useState<UpdateState>({kind:"idle"});
  /* The question before a restart: what would stop, or nothing running and only unsaved work. */
  const [asked,setAsked]=useState<{running?:string}>(),[answer,setAnswer]=useState<string>(),[refused,setRefused]=useState<string>();
  useEffect(()=>{
    let live=true,heard=false;
    const stop=updates.subscribe(next=>{heard=true;setState(next);});
    updates.state().then(next=>{if(live&&!heard&&next)setState(next);}).catch(()=>undefined);
    return()=>{live=false;stop();};
  },[updates]);
  const view=desktopUpdateView(state);
  if(!view)return null;
  const version=state.kind==="ready"?state.version:undefined;
  const install=()=>updates.install();
  /* The shell says a failed install in its state; this is for a restart it could not even be asked for. */
  const notInstalled=(error:unknown)=>setRefused(String((error as Error)?.message??error));
  /* One click restarts, unless that would stop or lose something. */
  const press=(action:View["action"])=>{
    if(action==="restart"){setRefused(undefined);void restartToUpdate(install).then(done=>{if(!done)setAsked({running:runningWork()});}).catch(notInstalled);return;}
    setAnswer("Looking for the update.");void retryCheck(updates.check).then(setAnswer);
  };
  const again=view.action&&<Button onClick={()=>press(view.action)}>Try again</Button>;
  return <>
    <Pill quiet title={view.title} disabled={!view.action} onClick={()=>press(view.action)}><Sparkles size={14}/>{view.label}</Pill>
    {state.kind==="ready"&&(state.error??refused)
      ?<Notice priority={20} title="The update was not installed" details={state.error??refused} actions={again}>CreativeField keeps working on the version you have.</Notice>
      :state.notApplied&&view.action&&<Notice priority={20} title={`Update ${state.notApplied} did not apply`} actions={again}>{answer??"CreativeField still runs the earlier version."}</Notice>}
    {version&&<Dialog open={!!asked} title={asked?.running?"Work is still running":"Some work is not saved yet"} onClose={()=>setAsked(undefined)} className="ds-dialog--confirm"
      footer={<><LinkButton href={releaseNotesUrl(version)} target="_blank" rel="noreferrer">What's new</LinkButton>
        <Button onClick={()=>setAsked(undefined)}>{asked?.running?"Wait":"Stay"}</Button>
        <Button variant="primary" onClick={()=>{setAsked(undefined);void install().catch(notInstalled);}}>Restart anyway</Button></>}>
      <Meta>{asked?.running??"Restarting removes it. Stay to save or send it first."}</Meta>
    </Dialog>}
  </>;
}

/** Whether the shell updates this app itself; undefined until it has said so. */
export function useShellUpdates(channel:Platform["update"]["channel"]=platform.update.channel){
  const [own,setOwn]=useState<boolean|undefined>(platform.kind==="desktop"?undefined:false);
  useEffect(()=>{
    let live=true;
    channel().then(next=>{if(live)setOwn(!!next?.available);}).catch(()=>{if(live)setOwn(false);});
    return()=>{live=false;};
  },[channel]);
  return own;
}
