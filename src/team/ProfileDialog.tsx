import {useState} from "react";
import {Button,ConfirmDialog,DataRow,Dialog,Meta,Notice,SettingsGroup,SettingsPanes,StatusText,Switch,TextField,UploadSlot,usePhone} from "../ds";
import {accountPhoto,exportProfile,type Profile} from "./hosted-profile";
import {StudioOverview} from "./StudioOverview";
import {COUNTING_OFF_TEXT,COUNTING_TEXT} from "../telemetry-events";
import {AccountSecurity} from "./AccountSecurity";
import {request} from "./api";
import {plainProblem} from "./problems";

type Tab="profile"|"privacy"|"overview";
type Action={kind:"idle"}|{kind:"busy"}|{kind:"error";title:string;message:string;again?:()=>void}|{kind:"saved";message:string};
const labels:Record<string,string>={
  linked:"Account created",signed_in:"Signed in",recovered:"Password reset",profile_updated:"Profile updated",
  sessions_revoked:"Other sessions closed",deletion_requested:"Deletion requested",deletion_cancelled:"Deletion cancelled",
  exported:"Profile exported",usage_enabled:"Activity sharing enabled",usage_disabled:"Activity sharing disabled",
  password_changed:"Password changed",recovery_code_made:"New recovery code"
};
export function ProfileDialog({profile,failed,refresh,onClose}:{
  profile?:Profile;failed:boolean;refresh:()=>Promise<void>;onClose:()=>void;
}){
  /* Nothing chosen: a computer shows the profile beside the list, a phone the list. */
  const [chosen,setTab]=useState<Tab|null>(null),tab=chosen??"profile",phone=usePhone();
  const [name,setName]=useState<string>(),[picture,setPicture]=useState<string|null>();
  const [action,setAction]=useState<Action>({kind:"idle"});
  const [confirm,setConfirm]=useState<"revoke"|"delete">();
  const busy=action.kind==="busy";
  const dirty=!!profile&&((name!==undefined&&name!==profile.displayName)||picture!==undefined);
  async function run(work:()=>Promise<unknown>,message:string,failed:string,form=false){
    if(busy)return;
    setAction({kind:"busy"});
    try{await work();await refresh();setAction({kind:"saved",message});}
    catch(e){setAction({kind:"error",title:failed,message:(e as Error).message,again:form?undefined:()=>void run(work,message,failed)});}
  }
  if(!profile)return <Dialog open className="ds-dialog--choice ds-account" title="Your account" onClose={onClose}>{failed?
    <Notice inline title="Your profile did not load" actions={<Button onClick={()=>void refresh().catch(()=>{})}>Try again</Button>}>Nothing was changed.</Notice>:
    <StatusText>Opening profile…</StatusText>}</Dialog>;
  const {displayName,photo,email,sharing,deletionRequestedAt}=profile;
  function save(){
    void run(async()=>{
      await request("/auth/profile","PATCH",{displayName:name??displayName,photo:picture});
      setName(undefined);setPicture(undefined);
    },"Profile saved","The profile was not saved",true);
  }
  function deletion(requested:boolean){
    void run(()=>request("/auth/profile/deletion","PUT",{requested}),requested?"Deletion requested":"Request cancelled",requested?"The request was not sent":"The request was not cancelled");
  }
  async function select(file:File|null){
    setAction({kind:"busy"});
    try{setPicture(file?await accountPhoto(file):null);setAction({kind:"idle"});}
    catch(e){setAction({kind:"error",title:"The picture was not added",message:(e as Error).message});}
  }
  const sections:{id:Tab;label:string}[]=[{id:"profile",label:"Profile"},{id:"privacy",label:"Privacy"},...(profile.operator?[{id:"overview" as const,label:"Overview"}]:[])];
  const page=sections.find(section=>section.id===chosen);
  function choose(next:Tab|null){setTab(next);if(!busy)setAction({kind:"idle"});}
  return <><Dialog open className="ds-dialog--settings ds-account" title={phone&&page?page.label:"Your account"} onBack={phone&&page?()=>choose(null):undefined} onClose={onClose}
    footer={dirty||busy?<>{busy&&<StatusText>Saving…</StatusText>}
      {dirty&&<Button variant="primary" disabled={busy} onClick={save}>Save profile</Button>}</>:undefined}>
    <SettingsPanes label="Account settings" sections={sections} current={tab} page={!!page} onSelect={choose} onBack={()=>choose(null)}>
    {action.kind==="error"&&<Notice inline title={action.title} details={action.message} actions={action.again&&<Button onClick={action.again}>Try again</Button>}>{plainProblem(action.message).text}</Notice>}
    {action.kind==="saved"&&<StatusText>{action.message}</StatusText>}
    {tab==="profile"&&<>
      <SettingsGroup>
        <DataRow title={email} meta={<Meta>{"Member since "+new Date(profile.linkedAt).toLocaleDateString()+(profile.emailVerified===false?" · email not confirmed":"")}</Meta>}/>
        <div className="ds-account__identity">
          <UploadSlot tile label="Profile picture" accept="image/jpeg,image/png,image/webp" hint="A square JPG, PNG or WebP" disabled={busy}
            preview={picture===undefined?photo:picture} onFile={file=>void select(file)}/>
          <TextField label="Display name" value={name??displayName} placeholder="How you want to appear" maxLength={60} onChange={setName} disabled={busy}/>
        </div>
      </SettingsGroup>
      <AccountSecurity profile={profile} labels={labels} busy={busy} onOthers={()=>setConfirm("revoke")} refresh={refresh}/>
    </>}
    {tab==="privacy"&&<>
      <SettingsGroup note={profile.counting===false?COUNTING_OFF_TEXT:COUNTING_TEXT}>
        <DataRow title="Share product activity" description="Share daily studio sections for up to 90 days and include recent run outcomes in totals. No prompts or files. Turning this off clears your activity."
          actions={<Switch label="Share product activity" checked={sharing} disabled={busy}
            onChange={enabled=>void run(()=>request("/auth/profile/usage","PUT",{enabled}),enabled?"Activity sharing enabled":"Activity cleared","The choice was not saved")}/>}/>
      </SettingsGroup>
      <SettingsGroup>
        <DataRow title="Your data" description="Download your profile, account history, activity and workspace roles as JSON. Project files are separate."
          actions={<Button disabled={busy} onClick={()=>void run(exportProfile,"Export prepared","The export did not work")}>Export profile</Button>}/>
        <DataRow title="Account number" description={profile.id}/>
        <DataRow title="Account deletion" description={deletionRequestedAt?"Your request is awaiting review. Your account is still active.":"Send a request for review. You can cancel it until it is processed."}
          actions={deletionRequestedAt?<Button disabled={busy} onClick={()=>deletion(false)}>Cancel deletion request</Button>:
            <Button disabled={busy} onClick={()=>setConfirm("delete")}>Request deletion</Button>}/>
      </SettingsGroup>
    </>}
    {tab==="overview"&&profile.operator&&<StudioOverview/>}
    </SettingsPanes>
  </Dialog>
  {confirm&&<ConfirmDialog open title={confirm==="delete"?"Request account deletion?":"Sign out other sessions?"}
    text={confirm==="delete"?"The operator will receive your request. Your data stays available during review.":"Only this CreativeField session will stay signed in."}
    confirmLabel={confirm==="delete"?"Send request":"Sign out others"} onCancel={()=>setConfirm(undefined)}
    onConfirm={()=>{setConfirm(undefined);if(confirm==="delete")deletion(true);else void run(()=>request("/auth/profile/revoke","POST"),"Other sessions closed","Other devices are still signed in");}}/>}</>;
}
