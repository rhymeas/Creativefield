import {useState,type ReactNode} from "react";
import {CircleHelp,LayoutGrid,LogOut,MessageSquare,Settings,Sparkles,Workflow} from "lucide-react";
import {Button,LinkButton,Meta,SegmentedTabs,ToggleRow,UserMenu,type UserMenuItem} from "../ds";
import {type Call,type User,type Workspace,type WorkspaceMode} from "./api";
import {audienceOf,settingsLabel,workspaceFacts} from "./audience";
import {CLOUD_PLAN_LINE} from "./CloudRunDialog";
import type {CloudAccountFacts} from "./CloudSignIn";
import type {AccountAction,AccountNavigation} from "./navigation";
import {PerformanceMeter,usePerformanceSetting} from "./performance";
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

const MODES:Array<{id:WorkspaceMode;label:string;icon:ReactNode}>=[{id:"studio",label:"Studio",icon:<LayoutGrid size={15}/>},{id:"simple",label:"Simple",icon:<MessageSquare size={15}/>},{id:"canvas",label:"Canvas",icon:<Workflow size={15}/>}];
/** The Studio / Simple / Canvas switch, in the top bar so a mode is one click away (user 2026-12-01; it was only in the
 *  account menu). On a phone the top bar has no room, so the account menu keeps it there. */
export function ModeSwitch({mode,onMode,iconOnly=false,caption}:{mode:WorkspaceMode;onMode:(mode:WorkspaceMode)=>void;iconOnly?:boolean;/** The top bar's lead-in ("Choose a mode"). */caption?:string}){
  return <SegmentedTabs label="Workspace mode" quiet iconOnly={iconOnly} caption={caption} value={mode} onChange={onMode} items={MODES}/>;
}

/** The account control in the top bar: Sign in, or the account menu (with the mode switch when the bar has no room). */
export function AccountControl({user,account,menu,workspace,mode,onMode,modeInMenu=false,runOn,onSignIn,onGuide,onSettings,onComfyKey,onSignOutComfy,onSignOut}:{
  user:User;account:CloudAccountFacts|null;menu:AccountNavigation;workspace:Workspace;mode:WorkspaceMode;onMode:(mode:WorkspaceMode)=>void;modeInMenu?:boolean;
  /** Where jobs run (Run on), kept in this menu instead of the top bar. */runOn?:ReactNode;
  onSignIn:()=>void;onGuide:()=>void;onSettings:()=>void;onComfyKey:()=>void;onSignOutComfy:()=>void;onSignOut:()=>void;
}){
  const [performance,setPerformance]=usePerformanceSetting(user.id);
  if(menu.kind==="sign-in")return <Button variant="primary" onClick={onSignIn}>Sign in</Button>;
  const name=account?.name??user.email,audience=audienceOf(user);
  const actions:Record<AccountAction,UserMenuItem>={
    guide:{id:"guide",label:"How it works",icon:<CircleHelp size={14}/>,onSelect:onGuide},
    settings:{id:"settings",label:settingsLabel(audience),icon:<Settings size={14}/>,onSelect:onSettings},
    "connect-comfy":{id:"connect-comfy",label:"Add Comfy key",icon:<Sparkles size={14}/>,onSelect:onComfyKey},
    "sign-out-comfy":{id:"cloud-out",label:"Sign out of Comfy",icon:<LogOut size={14}/>,onSelect:onSignOutComfy},
    "sign-out":{id:"out",label:"Sign out",icon:<LogOut size={14}/>,onSelect:onSignOut},
  };
  /* The opt-in performance meter (DS rule 85) places itself at the bottom right (performance.tsx). */
  /* The restart warning (restart-notice.tsx) goes to the problem bar on every screen, the meter on or off. */
  return <><PerformanceMeter workspaceId={workspace.id} userId={user.id}/><RestartNotice workspaceId={workspace.id}/><UserMenu
    initials={name.slice(0,1).toUpperCase()}
    name={name}
    meta={account?.connected
      ?<><Meta>{account.email}</Meta><Meta>{account.workspace}</Meta></>
      :<Meta parts={workspaceFacts(audience,workspace)}/>}
    extra={<>
      {modeInMenu&&<ModeSwitch mode={mode} onMode={onMode}/>}
      {runOn}
      <ToggleRow label="Show performance" hint="GPU and RAM use, and what each workflow needs here" checked={performance} onChange={setPerformance}/>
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
  /></>;
}
