import {useState} from "react";
import {CircleHelp,LogOut,Settings,Sparkles} from "lucide-react";
import {Button,LinkButton,Meta,SegmentedTabs,UserMenu,type UserMenuItem} from "../ds";
import {type Call,type User,type Workspace,type WorkspaceMode} from "./api";
import {audienceOf,settingsLabel,workspaceFacts} from "./audience";
import {CLOUD_PLAN_LINE} from "./CloudRunDialog";
import type {CloudAccountFacts} from "./CloudSignIn";
import type {AccountAction,AccountNavigation} from "./navigation";

/** The person's workspace mode: saved on the server, remembered in this browser for the first paint.
 *  Only the navigation model reads it; screens never do. */
export function useWorkspaceMode(user:User,call:Call):[WorkspaceMode,(mode:WorkspaceMode)=>void]{
  const key=`creativefield.workspace-mode:${user.id}`;
  const [mode,setMode]=useState<WorkspaceMode>(()=>{try{const saved=localStorage.getItem(key);if(saved==="simple"||saved==="studio")return saved;}catch{}return user.workspaceMode??"studio";});
  return [mode,next=>{
    setMode(next);try{localStorage.setItem(key,next);}catch{}
    void call("/auth/me/preferences","PATCH",{workspaceMode:next}).catch(()=>undefined);
    location.hash=next==="simple"?"chat":"make";
  }];
}

/** The account control in the top bar: Sign in, or the account menu with the Studio / Simple switch. */
export function AccountControl({user,account,menu,workspace,mode,onMode,onSignIn,onGuide,onSettings,onComfyKey,onSignOutComfy,onSignOut}:{
  user:User;account:CloudAccountFacts|null;menu:AccountNavigation;workspace:Workspace;mode:WorkspaceMode;onMode:(mode:WorkspaceMode)=>void;
  onSignIn:()=>void;onGuide:()=>void;onSettings:()=>void;onComfyKey:()=>void;onSignOutComfy:()=>void;onSignOut:()=>void;
}){
  if(menu.kind==="sign-in")return <Button variant="primary" onClick={onSignIn}>Sign in</Button>;
  const name=account?.name??user.email,audience=audienceOf(user);
  const actions:Record<AccountAction,UserMenuItem>={
    guide:{id:"guide",label:"How it works",icon:<CircleHelp size={14}/>,onSelect:onGuide},
    settings:{id:"settings",label:settingsLabel(audience),icon:<Settings size={14}/>,onSelect:onSettings},
    "connect-comfy":{id:"connect-comfy",label:"Add Comfy key",icon:<Sparkles size={14}/>,onSelect:onComfyKey},
    "sign-out-comfy":{id:"cloud-out",label:"Sign out of Comfy",icon:<LogOut size={14}/>,onSelect:onSignOutComfy},
    "sign-out":{id:"out",label:"Sign out",icon:<LogOut size={14}/>,onSelect:onSignOut},
  };
  return <UserMenu
    initials={name.slice(0,1).toUpperCase()}
    name={name}
    meta={account?.connected
      ?<><Meta>{account.email}</Meta><Meta>{account.workspace}</Meta></>
      :<Meta parts={workspaceFacts(audience,workspace)}/>}
    extra={<>
      <SegmentedTabs label="Workspace mode" quiet value={mode} onChange={onMode}
        items={[{id:"studio",label:"Studio"},{id:"simple",label:"Simple"}]}/>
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
  />;
}
