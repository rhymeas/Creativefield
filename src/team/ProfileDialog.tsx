import {useEffect,useState} from "react";
import {Button,ConfirmDialog,DataRow,Dialog,FormSection,Meta,Notice,SegmentedTabs,StatusText,TextField,ToggleRow,Toolbar,UploadSlot} from "../ds";
import {accountPhoto,exportProfile,type Overview,type Profile} from "./hosted-profile";
import {COUNTING_TEXT} from "../telemetry-events";
import {AccountSecurity} from "./AccountSecurity";
import {request} from "./api";
import {plainProblem} from "./problems";

function StudioOverview(){
  const [data,setData]=useState<Overview>(),[error,setError]=useState("");
  function load(){
    setError("");
    void request<Overview>("/auth/overview").then(setData).catch(e=>setError(e.message));
  }
  useEffect(load,[]);
  if(error)return <Notice inline title="Statistics did not load" details={error} actions={<Button onClick={load}>Try again</Button>}>{plainProblem(error).text}</Notice>;
  if(!data)return <StatusText>Loading activity…</StatusText>;
  return <>
    <FormSection title="Hosted accounts">
      <DataRow title="Registered" status={<Meta>{data.accounts}</Meta>}/>
      <DataRow title="Joined in 30 days" status={<Meta>{data.joined}</Meta>}/>
      <DataRow title="Sharing activity" status={<Meta>{data.participating}</Meta>}/>
    </FormSection>
    <FormSection title="This site · last 30 days">
      <Meta>Daily totals of everybody, without people. Outside reports can be made up, so read them as a trend.</Meta>
      <Totals rows={data.totals.filter(row=>row.source==="web")}/>
    </FormSection>
    {data.totals.some(row=>row.source==="desktop")&&<FormSection title="Installed apps that help improve">
      <Totals rows={data.totals.filter(row=>row.source==="desktop")}/>
    </FormSection>}
    <FormSection title="Active participants">
      <Meta>Unique accounts sharing activity. Days start at midnight UTC.</Meta>
      <DataRow title="Today" status={<Meta>{data.daily}</Meta>}/>
      <DataRow title="Last 7 days" status={<Meta>{data.weekly}</Meta>}/>
      <DataRow title="Last 30 days" status={<Meta>{data.monthly}</Meta>}/>
    </FormSection>
    <FormSection title="Return visits">
      <Meta>Participants who came back on the specified day after opting in. Only complete days count.</Meta>
      {data.retention.map(r=><DataRow key={r.gap} title={"Day "+r.gap} status={<Meta>{r.eligible?r.returned+" of "+r.eligible:"No eligible accounts"}</Meta>}/>)}
    </FormSection>
    <FormSection title="Last 30 days">
      {data.areas.map(row=><DataRow key={row.area} title={row.area} status={<Meta>{row.people}</Meta>}/>)}
      <DataRow title="People with a successful run" status={<Meta>{data.runs.creators}</Meta>}/>
      <DataRow title="Failed runs" status={<Meta>{data.runs.failed+" of "+data.runs.total}</Meta>}/>
    </FormSection>
    <FormSection title={"Deletion requests · "+data.requests}>
      {data.pending.map(row=><DataRow key={row.id} title={row.email} meta={<Meta>{new Date(row.requestedAt).toLocaleDateString()}</Meta>}/>)}
      {data.requests>data.pending.length&&<Meta>Showing the oldest 50 requests.</Meta>}
    </FormSection>
    <Button onClick={load}>Refresh</Button>
  </>;
}

const EVENTS:Record<string,string>={landing_visit:"Landing page visits",studio_opened:"Studio opened",area_opened:"Area",download_click:"Download",run_choice:"Cannot run here",
  signup:"Sign-ups",render_started:"Renders started",render_finished:"Renders finished",render_canceled:"Renders cancelled",render_failed:"Renders failed",install_step:"Installation"};
function Totals({rows}:{rows:Overview["totals"]}){
  if(!rows.length)return <Meta>Nothing counted yet</Meta>;
  return <>{rows.map(row=><DataRow key={row.event+row.detail} title={(EVENTS[row.event]??row.event)+(row.detail?" · "+row.detail.replaceAll("_"," "):"")} status={<Meta>{row.count.toLocaleString()}</Meta>}/>)}</>;
}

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
  const [tab,setTab]=useState<Tab>("profile");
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
  return <><Dialog open className="ds-dialog--choice ds-account" title="Your account" onClose={onClose}
    footer={dirty||busy?<>{busy&&<StatusText>Saving…</StatusText>}
      {dirty&&<Button variant="primary" disabled={busy} onClick={save}>Save profile</Button>}</>:undefined}>
    <SegmentedTabs<Tab> label="Account settings" value={tab} onChange={next=>{setTab(next);if(!busy)setAction({kind:"idle"});}}
      items={[{id:"profile",label:"Profile"},{id:"privacy",label:"Privacy"},...(profile.operator?[{id:"overview" as const,label:"Overview"}]:[])]}/>
    {action.kind==="error"&&<Notice inline title={action.title} details={action.message} actions={action.again&&<Button onClick={action.again}>Try again</Button>}>{plainProblem(action.message).text}</Notice>}
    {action.kind==="saved"&&<StatusText>{action.message}</StatusText>}
    {tab==="profile"&&<>
      <DataRow title={email} meta={<Meta>{"Member since "+new Date(profile.linkedAt).toLocaleDateString()+(profile.emailVerified===false?" · email not confirmed":"")}</Meta>}/>
      <div className="ds-account__identity">
      <UploadSlot tile label="Profile picture" accept="image/jpeg,image/png,image/webp" hint="A square JPG, PNG or WebP" disabled={busy}
        preview={picture===undefined?photo:picture} onFile={file=>void select(file)}/>
      <TextField label="Display name" value={name??displayName} placeholder="How you want to appear" maxLength={60} onChange={setName} disabled={busy}/>
      </div>
      <AccountSecurity profile={profile} labels={labels} busy={busy} onOthers={()=>setConfirm("revoke")} refresh={refresh}/>
    </>}
    {tab==="privacy"&&<>
      <ToggleRow label="Share product activity" checked={sharing} disabled={busy}
        hint="Share daily studio sections for up to 90 days and include recent run outcomes in totals. No prompts or files. Turning this off clears your activity."
        onChange={enabled=>void run(()=>request("/auth/profile/usage","PUT",{enabled}),enabled?"Activity sharing enabled":"Activity cleared","The choice was not saved")}/>
      <Meta>{COUNTING_TEXT}</Meta>
      <FormSection title="Your data">
        <Meta>Download your profile, account history, activity and workspace roles as JSON. Project files are separate.</Meta>
        <Toolbar><Button disabled={busy} onClick={()=>void run(exportProfile,"Export prepared","The export did not work")}>Export profile</Button></Toolbar>
      </FormSection>
      <FormSection title="Account number">
        <Meta>{profile.id}</Meta>
      </FormSection>
      <FormSection title="Account deletion">
        <Meta>{deletionRequestedAt?"Your request is awaiting review. Your account is still active.":"Send a request for review. You can cancel it until it is processed."}</Meta>
        {deletionRequestedAt?<Button disabled={busy} onClick={()=>deletion(false)}>Cancel deletion request</Button>:
          <Button disabled={busy} onClick={()=>setConfirm("delete")}>Request deletion</Button>}
      </FormSection>
    </>}
    {tab==="overview"&&profile.operator&&<StudioOverview/>}
  </Dialog>
  {confirm&&<ConfirmDialog open title={confirm==="delete"?"Request account deletion?":"Sign out other sessions?"}
    text={confirm==="delete"?"The operator will receive your request. Your data stays available during review.":"Only this CreativeField session will stay signed in."}
    confirmLabel={confirm==="delete"?"Send request":"Sign out others"} onCancel={()=>setConfirm(undefined)}
    onConfirm={()=>{setConfirm(undefined);if(confirm==="delete")deletion(true);else void run(()=>request("/auth/profile/revoke","POST"),"Other sessions closed","Other devices are still signed in");}}/>}</>;
}
