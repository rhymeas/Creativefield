import {useState,type ReactNode} from "react";
import {UserRound,CircleHelp,History,LayoutGrid,LogOut,MessageSquare,Power,Settings,Sparkles,Workflow} from "lucide-react";
import {Button,ConfirmDialog,Dialog,LinkButton,Meta,Notice,SegmentedTabs,ToggleRow,UserMenu,type UserMenuItem} from "../ds";
import {workspacePath,type Call,type User,type Workspace,type WorkspaceMode} from "./api";
import {audienceOf,settingsLabel,workspaceFacts} from "./audience";
import {CLOUD_PLAN_LINE} from "./CloudRunDialog";
import type {CloudAccountFacts} from "./CloudSignIn";
import type {AccountAction,AccountNavigation} from "./navigation";
import {PerformanceMeter,usePerformanceSetting} from "./performance";
import {ProfileDialog} from "./ProfileDialog";
import {useHostedProfile} from "./hosted-profile";
import {HELP_IMPROVE_TEXT} from "../telemetry-events";
import {RestartNotice} from "./restart-notice";

/** The person's workspace mode: saved on the server, remembered in this browser for the first paint.
 *  Only the navigation model reads it; screens never do. */
export function useWorkspaceMode(user:User,call:Call):[WorkspaceMode,(mode:WorkspaceMode)=>void]{
  const key=`creativefield.workspace-mode:${user.id}`;
  const [mode,setMode]=useState<WorkspaceMode>(()=>{try{const saved=localStorage.getItem(key);if(saved==="simple"||saved==="studio"||saved==="canvas")return saved;}catch{}return user.workspaceMode??"studio";});
  return [mode,next=>{
    setMode(next);try{localStorage.setItem(key,next);}catch{}
    void call("/auth/me/preferences","PATCH",{workspaceMode:next}).catch(()=>undefined);
    location.hash=next==="simple"?"chat":next==="canvas"?"canvas":"make";
  }];
}

/** Developer Mode: saved on the server like the workspace mode; only the navigation model reads it. */
export function useDeveloperMode(user:User,call:Call):[boolean,(on:boolean)=>void]{
  const [on,setOn]=useState(()=>user.developerMode===true);
  return [on,next=>{setOn(next);void call("/auth/me/preferences","PATCH",{developerMode:next}).catch(()=>setOn(!next));}];
}

/** A yes or no saved on the server for this person, shown at once and put back when saving fails. */
function useSavedSwitch(name:"fastNextRun"|"helpImprove",start:boolean):[boolean,(on:boolean)=>void]{
  const [on,setOn]=useState(start);
  return [on,next=>{setOn(next);void fetch("/api/v1/auth/me/preferences",{method:"PATCH",credentials:"same-origin",headers:{"content-type":"application/json"},body:JSON.stringify({[name]:next})})
    .then(res=>{if(!res.ok)setOn(!next);},()=>setOn(!next));}];
}

const MODES:Array<{id:WorkspaceMode;label:string;icon:ReactNode}>=[{id:"studio",label:"Studio",icon:<LayoutGrid size={15}/>},{id:"simple",label:"Simple",icon:<MessageSquare size={15}/>},{id:"canvas",label:"Canvas",icon:<Workflow size={15}/>}];
/** The Studio / Simple / Canvas switch, in the top bar so a mode is one click away (user 2026-12-01; it was only in the
 *  account menu). On a phone the top bar has no room, so the account menu keeps it there. */
export function ModeSwitch({mode,onMode,iconOnly=false,caption}:{mode:WorkspaceMode;onMode:(mode:WorkspaceMode)=>void;iconOnly?:boolean;/** The top bar's lead-in ("Choose a mode"). */caption?:string}){
  return <SegmentedTabs label="Workspace mode" quiet iconOnly={iconOnly} caption={caption} value={mode} onChange={onMode} items={MODES}/>;
}

/** The account control in the top bar: Sign in, or the account menu (with the mode switch when the bar has no room). */
export function AccountControl({user,account,menu,workspace,mode,onMode,modeInMenu=false,hosted:isHosted=false,developer,runOn,onSignIn,onGuide,onSettings,onComfyKey,onSignOutComfy,onSignOut}:{
  user:User;account:CloudAccountFacts|null;menu:AccountNavigation;workspace:Workspace;mode:WorkspaceMode;onMode:(mode:WorkspaceMode)=>void;modeInMenu?:boolean;
  /** Hosted on the website: hide local GPU/RAM meter and Windows restart watch. */hosted?:boolean;
  /** The Developer Mode switch; absent where it does not apply (hosted). */developer?:{on:boolean;onChange:(on:boolean)=>void};
  /** Where jobs run (Run on), kept in this menu instead of the top bar. */runOn?:ReactNode;
  onSignIn:()=>void;onGuide:()=>void;onSettings:()=>void;onComfyKey:()=>void;onSignOutComfy:()=>void;onSignOut:()=>void;
}){
  const [performance,setPerformance]=usePerformanceSetting(user.id);
  /* Fast next run (opt-in, user 2026-12-17): the next picture starts while the last one's faces are searched; the
     graphics-card lane reads it (face-refine-later.ts). */
  const [fastNext,setFastNext]=useSavedSwitch("fastNextRun",user.fastNextRun===true);
  const [helpImprove,setHelpImprove]=useSavedSwitch("helpImprove",user.helpImprove===true);
  const [confirmQuit,setConfirmQuit]=useState(false),[quitting,setQuitting]=useState(false),[stopped,setStopped]=useState(false),[quitError,setQuitError]=useState("");
  const [profileOpen,setProfileOpen]=useState(false);
  const hosted=useHostedProfile(menu.kind==="menu"&&menu.items.includes("profile")?user.id:undefined);
  if(menu.kind==="sign-in")return <Button variant="primary" onClick={onSignIn}>Sign in</Button>;
  const name=hosted.profile?.displayName||account?.name||user.email,audience=audienceOf(user);
  async function quitApp(){
    if(quitting)return;
    setQuitting(true);setQuitError("");
    try{
      const res=await fetch(`/api/v1${workspacePath(workspace.id,"quit")}`,{method:"POST",credentials:"same-origin"});
      if(!res.ok){
        const body=await res.json().catch(()=>null) as {error?:string}|null;
        throw new Error(body?.error||"CreativeField could not stop cleanly.");
      }
      setConfirmQuit(false);setStopped(true);
    }catch(cause){
      setConfirmQuit(false);
      setQuitError(cause instanceof Error?cause.message:"CreativeField could not stop cleanly.");
    }finally{setQuitting(false);}
  }
  const actions:Record<AccountAction,UserMenuItem>={
    profile:{id:"profile",label:"Your account",icon:<UserRound size={14}/>,onSelect:()=>setProfileOpen(true)},
    history:{id:"history",label:"History",icon:<History size={14}/>,onSelect:()=>{location.hash="library/runs";}},
    guide:{id:"guide",label:"How it works",icon:<CircleHelp size={14}/>,onSelect:onGuide},
    settings:{id:"settings",label:settingsLabel(audience),icon:<Settings size={14}/>,onSelect:onSettings},
    "connect-comfy":{id:"connect-comfy",label:"Add Comfy key",icon:<Sparkles size={14}/>,onSelect:onComfyKey},
    "sign-out-comfy":{id:"cloud-out",label:"Sign out of Comfy",icon:<LogOut size={14}/>,onSelect:onSignOutComfy},
    "sign-out":{id:"out",label:"Sign out",icon:<LogOut size={14}/>,onSelect:onSignOut},
    quit:{id:"quit",label:"Quit CreativeField",icon:<Power size={14}/>,onSelect:()=>{setQuitError("");setConfirmQuit(true);}},
  };
  /* The opt-in performance meter (DS rule 85) places itself at the bottom right (performance.tsx). */
  /* The restart warning (restart-notice.tsx) goes to the problem bar on every screen, the meter on or off. */
  return <>{!isHosted&&<PerformanceMeter workspaceId={workspace.id} userId={user.id}/>}{!isHosted&&<RestartNotice workspaceId={workspace.id}/>}{quitError&&<Notice priority={60} title="CreativeField did not stop" actions={<Button variant="secondary" onClick={()=>{setQuitError("");setConfirmQuit(true);}}>Try again</Button>}>{quitError}</Notice>}<UserMenu
    photo={hosted.profile?.photo}
    initials={name.slice(0,1).toUpperCase()}
    name={name}
    meta={account?.connected
      ?<><Meta>{account.email}</Meta><Meta>{account.workspace}</Meta></>
      :<Meta parts={workspaceFacts(audience,workspace)}/>}
    extra={<>
      {modeInMenu&&!isHosted&&<ModeSwitch mode={mode} onMode={onMode}/>}
      {runOn}
      {!isHosted&&<ToggleRow label="Show performance" hint="GPU and RAM use, and what each workflow needs here" checked={performance} onChange={setPerformance}/>}
      {developer&&<ToggleRow label="Start the next picture right away" hint="Skip the wait while faces in the last picture are checked; uses a little more graphics memory" checked={fastNext} onChange={setFastNext}/>}
      {developer&&<ToggleRow label="Help improve CreativeField" hint={HELP_IMPROVE_TEXT} checked={helpImprove} onChange={setHelpImprove}/>}
      {developer&&<ToggleRow label="Developer mode" hint="Node graph, workers and provider keys" checked={developer.on} onChange={developer.onChange}/>}
      {developer?.on&&<LinkButton variant="ghost" href={`/api/v1${workspacePath(workspace.id,"diagnostics.zip")}`} download>Save a report for support</LinkButton>}
      {account?.connected&&<>
        {typeof account.credits==="number"&&<span className="ds-usermenu__row">
          <Meta>{account.credits.toLocaleString()+" credits"}</Meta>
          {account.addCreditsUrl&&<LinkButton variant="ghost" href={account.addCreditsUrl} target="_blank" rel="noreferrer">
            {account.canSubmit===false?"Upgrade plan":"Add credits"}
          </LinkButton>}
        </span>}
        {account.canSubmit===false&&<Meta>{CLOUD_PLAN_LINE}</Meta>}
        {menu.showKeyPrivacy&&<Meta>Your Comfy key is saved in this browser only. CreativeField never stores it.</Meta>}
      </>}
    </>}
    items={menu.items.map(action=>actions[action])}
  />{profileOpen&&menu.items.includes("profile")&&<ProfileDialog {...hosted} onClose={()=>setProfileOpen(false)}/>}<ConfirmDialog open={confirmQuit} title="Quit CreativeField?" text="Unloads local models, stops any ComfyUI started by CreativeField, and closes the local server and database." confirmLabel={quitting?"Stopping…":"Quit CreativeField"} busy={quitting} onCancel={()=>{if(!quitting)setConfirmQuit(false);}} onConfirm={()=>void quitApp()}/><Dialog open={stopped} title="CreativeField stopped" className="ds-dialog--message" onClose={()=>setStopped(false)} footer={<Button variant="primary" onClick={()=>setStopped(false)}>Close</Button>}><p className="ds-dialog__text">Local workers, server, and database have stopped. You can close this browser tab.</p></Dialog></>;
}
