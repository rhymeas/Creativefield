import {SignedOutWait} from "./SignInWait";
import {useRef,useState,type ReactNode} from "react";
import {Boxes,CircleHelp,Github,History,LayoutGrid,LogOut,MessageSquare,Network,Settings,Sparkles,UserRound,Workflow} from "lucide-react";
import {Button,ConfirmDialog,Dialog,LinkButton,Meta,Notice,SegmentedTabs,UserMenu,usePhone,type UserMenuItem} from "../ds";
import {GITHUB_URL} from "../desktop-release";
import {workspacePath,type Call,type User,type Workspace,type WorkspaceMode} from "./api";
import {audienceOf,personName,settingsLabel,workspaceFacts} from "./audience";
import {CLOUD_PLAN_LINE} from "./CloudRunDialog";
import type {CloudAccountFacts} from "./CloudSignIn";
import type {AccountAction,AccountNavigation} from "./navigation";
import {PerformanceMeter} from "./performance";
import {ProfileDialog} from "./ProfileDialog";
import {useHostedProfile} from "./hosted-profile";
import {RestartNotice} from "./restart-notice";
import {saveSwitch} from "./saved-switch";
import {plainProblem} from "./problems";
import {AppVersion} from "./UpdateAlert";
import {choiceSaver,type ChoiceFailure} from "./workspace-choice";

/** The person's workspace mode: saved on the server, remembered in this browser for the first paint.
 *  Only the navigation model reads it; screens never do. */
export function useWorkspaceMode(user:User,call:Call,onChoice?:(failure:ChoiceFailure|null)=>void):[WorkspaceMode,(mode:WorkspaceMode)=>void]{
  const key=`creativefield.workspace-mode:${user.id}`;
  const [mode,setMode]=useState<WorkspaceMode>(()=>{try{const saved=localStorage.getItem(key);if(saved==="simple"||saved==="studio"||saved==="canvas")return saved;}catch{}return user.workspaceMode??"studio";});
  /* The view changes at once; only remembering it for other browsers can fail, and that is said. */
  const report=useRef(onChoice);report.current=onChoice;
  const [save]=useState(()=>choiceSaver<WorkspaceMode>(next=>call("/auth/me/preferences","PATCH",{workspaceMode:next}),failure=>report.current?.(failure)));
  return [mode,next=>{
    setMode(next);try{localStorage.setItem(key,next);}catch{}
    save(next);
    location.hash=next==="simple"?"chat":next==="canvas"?"canvas":"make";
  }];
}

/** Developer Mode: saved on the server like the workspace mode; only the navigation model reads it. */
export function useDeveloperMode(user:User,call:Call):[boolean,(on:boolean)=>Promise<boolean>]{
  const [on,setOn]=useState(()=>user.developerMode===true);
  return [on,next=>saveSwitch(next,setOn,()=>call("/auth/me/preferences","PATCH",{developerMode:next}))];
}

const MODES:Array<{id:WorkspaceMode;label:string;icon:ReactNode}>=[{id:"studio",label:"Studio",icon:<LayoutGrid size={15}/>},{id:"simple",label:"Simple",icon:<MessageSquare size={15}/>},{id:"canvas",label:"Canvas",icon:<Workflow size={15}/>}];
/** The Studio / Simple / Canvas switch, in the account menu: the top bar names places, not modes. */
export function ModeSwitch({mode,onMode}:{mode:WorkspaceMode;onMode:(mode:WorkspaceMode)=>void}){
  /* On a phone Canvas is a place in the bottom bar, so it is not offered twice. */
  const phone=usePhone();
  return <SegmentedTabs label="Workspace mode" quiet block value={mode} onChange={onMode} items={phone?MODES.filter(item=>item.id!=="canvas"):MODES}/>;
}

/** The account control in the top bar: Sign in, or the account menu: the mode switch, managing, the run target and Quit. */
export function AccountControl({user,account,menu,workspace,mode,onMode,modeInMenu=false,hosted:isHosted=false,runOn,onSignIn,onModels,onGuide,onSettings,onComfyKey,onSignOutComfy,onSignOut}:{
  user:User;account:CloudAccountFacts|null;menu:AccountNavigation;workspace:Workspace;mode:WorkspaceMode;onMode:(mode:WorkspaceMode)=>void;modeInMenu?:boolean;
  /** Hosted on the website: hide local GPU/RAM meter and Windows restart watch. */hosted?:boolean;
  /** Where jobs run (Run on): the menu's footer row, instead of the top bar. */runOn?:ReactNode;
  onSignIn:()=>void;onModels:()=>void;onGuide:()=>void;onSettings:()=>void;onComfyKey:()=>void;onSignOutComfy:()=>void;onSignOut:()=>unknown;
}){
  const [confirmQuit,setConfirmQuit]=useState(false),[quitting,setQuitting]=useState(false),[stopped,setStopped]=useState(false),[quitError,setQuitError]=useState("");
  const [profileOpen,setProfileOpen]=useState(false),[signOutError,setSignOutError]=useState("");
  async function signOut(){setSignOutError("");try{await onSignOut();}catch(cause){setSignOutError((cause as Error).message||"No detail was reported.");}}
  const hosted=useHostedProfile(menu.kind==="menu"&&menu.items.includes("profile")?user.id:undefined);
  const waits=isHosted&&(menu.kind==="sign-in"||menu.items.includes("connect-comfy"))&&<SignedOutWait workspaceId={workspace.id} onSignIn={onComfyKey}/>;
  if(menu.kind==="sign-in")return <>{waits}<Button variant="primary" onClick={onSignIn}>Sign in</Button></>;
  const name=hosted.profile?.displayName||account?.name||personName(user),audience=audienceOf(user);
  const modeSwitch=modeInMenu&&!isHosted;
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
  /* Menu groups, a line between them: what you manage, help and settings, the way out. */
  const actions:Record<Exclude<AccountAction,"quit">,UserMenuItem>={
    profile:{id:"profile",group:"manage",label:"Your account",icon:<UserRound size={14}/>,onSelect:()=>setProfileOpen(true)},
    history:{id:"history",group:"manage",label:"History",icon:<History size={14}/>,onSelect:()=>{location.hash="library/runs";}},
    models:{id:"models",group:"manage",label:"Models",icon:<Boxes size={14}/>,onSelect:onModels},
    nodes:{id:"nodes",group:"manage",label:"Nodes",icon:<Network size={14}/>,onSelect:()=>{location.hash="nodes";}},
    guide:{id:"guide",group:"help",label:"How it works",icon:<CircleHelp size={14}/>,onSelect:onGuide},
    source:{id:"source",group:"help",label:"Source code on GitHub",icon:<Github size={14}/>,href:GITHUB_URL},
    settings:{id:"settings",group:"manage",label:settingsLabel(audience),icon:<Settings size={14}/>,onSelect:onSettings},
    "connect-comfy":{id:"connect-comfy",group:"leave",label:"Add Comfy key",icon:<Sparkles size={14}/>,onSelect:onComfyKey},
    "sign-out-comfy":{id:"cloud-out",group:"leave",label:"Sign out of Comfy",icon:<LogOut size={14}/>,onSelect:onSignOutComfy},
    "sign-out":{id:"out",group:"leave",label:"Sign out",icon:<LogOut size={14}/>,onSelect:()=>void signOut()},
  };
  /* Quit is no row: it is the power icon at the end of the footer, only where the navigation model offers it. */
  const power=menu.items.includes("quit")?{label:"Quit CreativeField",onSelect:()=>{setQuitError("");setConfirmQuit(true);}}:undefined;
  /* The name is said only where it tells something: not to the one person on their own computer without a Comfy account. */
  const head=!!account?.connected||!user.localSingleUser;
  /* The opt-in performance meter (DS rule 85) places itself at the bottom right (performance.tsx). */
  /* The restart warning (restart-notice.tsx) goes to the problem bar on every screen, the meter on or off. */
  return <>{waits}{!isHosted&&<PerformanceMeter workspaceId={workspace.id} userId={user.id}/>}{!isHosted&&<RestartNotice workspaceId={workspace.id}/>}{quitError&&<Notice priority={60} title="CreativeField did not stop" details={quitError} actions={<Button variant="secondary" onClick={()=>{setQuitError("");setConfirmQuit(true);}}>Try again</Button>}>{plainProblem(quitError).text}</Notice>}{signOutError&&<Notice priority={60} title="You are still signed in" details={signOutError} actions={<Button variant="secondary" onClick={()=>void signOut()}>Try again</Button>}>{plainProblem(signOutError).text}</Notice>}<UserMenu
    photo={hosted.profile?.photo}
    initials={name.slice(0,1).toUpperCase()}
    name={name}
    head={head}
    /* Without Settings in the menu (an account on the site) the version stays here. */
    meta={<>{account?.connected
      ?<><Meta>{account.email}</Meta><Meta>{account.workspace}</Meta></>
      :user.localSingleUser?undefined:<Meta parts={workspaceFacts(audience,workspace)}/>}{!menu.items.includes("settings")&&<AppVersion hosted={isHosted}/>}</>}
    foot={{target:runOn,power}}
    extra={(modeSwitch||account?.connected)&&<>
      {modeSwitch&&<ModeSwitch mode={mode} onMode={onMode}/>}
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
    items={menu.items.flatMap(action=>action==="quit"?[]:[actions[action]])}
  />{profileOpen&&menu.items.includes("profile")&&<ProfileDialog {...hosted} onClose={()=>setProfileOpen(false)}/>}<ConfirmDialog open={confirmQuit} title="Quit CreativeField?" text="Unloads local models, stops any ComfyUI started by CreativeField, and closes the local server and database." confirmLabel={quitting?"Stopping…":"Quit CreativeField"} busy={quitting} onCancel={()=>{if(!quitting)setConfirmQuit(false);}} onConfirm={()=>void quitApp()}/><Dialog open={stopped} title="CreativeField stopped" className="ds-dialog--message" onClose={()=>setStopped(false)} footer={<Button variant="primary" onClick={()=>setStopped(false)}>Close</Button>}><p className="ds-dialog__text">Local workers, server, and database have stopped. You can close this browser tab.</p></Dialog></>;
}
