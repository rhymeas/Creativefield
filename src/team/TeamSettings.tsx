import {ChatgptImageAccount} from './ChatgptImageStudio';
import {Fragment,useEffect,useState} from "react";
import {Button,CodeLine,ConfirmDialog,DataRow,Dialog,EmptyState,FormSection,LinkButton,Meta,Notice,SettingsGroup,SettingsPanes,StatusText,TextField,Row,usePhone,useToast} from "../ds";
import {aiTextStateLabel,chooseAiText,loadAiText,workspacePath,type AiTextSettings,type Call,type User,type Worker,type Workspace} from "./api";
import {audienceOf,personName,settingsLabel,workspaceFacts} from "./audience";
import {SettingsSwitches,useSettingsSwitches,type DeveloperSwitch} from "./SettingsSwitches";
import {EngineControls} from "./EngineControls";
import {DeveloperLogs} from "./DeveloperLogs";
import {UpdateChannelChoice} from "./UpdateChannelChoice";
import {LayerModelChoice} from "./LayerModelChoice";
import {PhoneDoorSettings} from "./PhoneDoorSettings";
import {GET_APP_HREF} from "./RunHere";
import {GITHUB_URL} from "../desktop-release";
import {AppVersion} from "./UpdateAlert";
import {reasonWords} from "./problems";
import {countEvent} from "./telemetry";
import {OWN_KEY_NAMES,OWN_KEY_PROVIDERS} from "./own-keys";
import type {SettingsNavigation,SettingsTabId} from "./navigation";
import {showSetup} from "./setup-running";
type Key={id:string;provider_id:string;updated_at:string};
type Member={id:string;email:string;role:string};
type Invite={id:string;email:string;role:string;expires_at:string;used_at:string|null};
type SettingsFailure={title:string;raw:string;again?:()=>void};
const providers=OWN_KEY_PROVIDERS.map(p=>p.id) as string[];
const providerName=(id:string)=>OWN_KEY_NAMES[id]??id;
/** Comfy Cloud answers only at that address, and the server enforces the same rule. */
export function workerKind(origin:string):"local"|"cloud"{
  try{return new URL(origin).origin==="https://cloud.comfy.org"?"cloud":"local";}catch{return "local";}
}
const isCloudWorker=(worker:Worker)=>(worker as Worker&{kind?:"local"|"cloud"}).kind==="cloud";
/** Remote worker: neither Comfy Cloud nor a loopback address on this computer. */
export function isRemoteWorker(worker:Worker):boolean{
  if(isCloudWorker(worker))return false;
  try{
    const host=new URL(worker.origin).hostname.toLowerCase();
    return host!=="localhost"&&host!=="127.0.0.1"&&host!=="[::1]"&&host!=="::1";
  }catch{return false;}
}
export function TeamSettings({initialSection,navigation,onClose,workspace,user,workers,call,developer,onChanged,onSignOut,onGuide}:{
  initialSection:"account"|"workers"|null;navigation:SettingsNavigation;onClose:()=>void;
  workspace:Workspace;user:User;workers:Worker[];call:Call;developer:DeveloperSwitch;onChanged:()=>void;onSignOut:()=>Promise<void>;/** Opens How it works. */onGuide:(open:boolean)=>void;
}){
  const {tabs,canSignOut}=navigation;
  const open=initialSection!==null;
  const switches=useSettingsSwitches(user,call,developer);
  useEffect(()=>{if(!open)switches.forget();},[open]);
  const [selectedTab,setTab]=useState<SettingsTabId|null>(null),[keys,setKeys]=useState<Key[]>([]),[members,setMembers]=useState<Member[]>([]),[invites,setInvites]=useState<Invite[]>([]),[version,setVersion]=useState(0);
  const [ai,setAi]=useState<AiTextSettings|null>(null);
  const [secret,setSecret]=useState(""),[provider,setProvider]=useState(providers[0]),[workerName,setWorkerName]=useState(""),[workerOrigin,setWorkerOrigin]=useState("http://127.0.0.1:8188"),[prefix,setPrefix]=useState("/api");
  const [email,setEmail]=useState(""),[role,setRole]=useState("creator"),[invitation,setInvitation]=useState(""),[detailsWorkerId,setDetailsWorkerId]=useState<string|null>(null),[heartbeatToken,setHeartbeatToken]=useState<{workerId:string;token:string}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState<SettingsFailure|null>(null),[confirm,setConfirm]=useState<{title:string;text:string;label:string;run:()=>void}|null>(null),toast=useToast();
  /* A shortcut to the workers opens that section; a plain opening shows General (a phone: the list of sections). */
  const entry=initialSection==="workers"&&tabs.some(tab=>tab.id===initialSection)?initialSection:null;
  const chosen=tabs.find(tab=>tab.id===selectedTab);
  const tab=chosen?.id??"account",phone=usePhone();
  const canManageTeam=tabs.some(tab=>tab.id==="members");
  useEffect(()=>{if(open){setTab(entry);setSecret("");setError(null);setDetailsWorkerId(null);setHeartbeatToken(null);}},[open,entry,canManageTeam,workspace.id]);
  useEffect(()=>{if(!open){setSecret("");setInvitation("");setError(null);setDetailsWorkerId(null);setHeartbeatToken(null);return;}if(!canManageTeam)return;let current=true;void Promise.all([call<Key[]>(workspacePath(workspace.id,"provider-connections")),call<Member[]>(workspacePath(workspace.id,"members")),call<Invite[]>(workspacePath(workspace.id,"invitations")),loadAiText(call,workspace.id)]).then(([k,m,i,a])=>{if(current){setKeys(k);setMembers(m);setInvites(i);setAi(a);}}).catch(e=>{if(current)setError({title:"Settings did not load",raw:(e as Error).message,again:()=>{setError(null);setVersion(v=>v+1);}});});return()=>{current=false;};},[open,canManageTeam,workspace.id,call,version]);
  /* A failure names what the person pressed, and Try again presses it once more. A form has no Try again: its own
     button sends what is written now, a repeat here would send the old values. */
  async function action(work:()=>Promise<unknown>,message:string,failed:string,form=false){setBusy(true);setError(null);try{await work();toast(message);setVersion(v=>v+1);onChanged();}catch(e){setError({title:failed,raw:(e as Error).message,again:form?undefined:()=>void action(work,message,failed)});}finally{setBusy(false);}}
  const waiting=invites.filter(i=>!i.used_at&&new Date(i.expires_at).getTime()>Date.now());
  const choose=(id:SettingsTabId|null)=>{setTab(id);setError(null);setSecret("");setDetailsWorkerId(null);setHeartbeatToken(null);};
  const back=()=>choose(null);
  return <Dialog open={open} className="ds-dialog--settings" title={phone&&chosen?chosen.label:settingsLabel(audienceOf(user))} onBack={phone&&chosen?back:undefined} onClose={onClose}>
    <SettingsPanes label="Settings section" sections={tabs} current={tab} page={!!chosen} onSelect={choose} onBack={back} foot={navigation.about&&<AppVersion hosted={false}/>}>
    {error&&<div className="cf-settings-problem"><Notice here priority={60} title={error.title} details={error.raw} actions={error.again&&<Button variant="secondary" disabled={busy} onClick={error.again}>Try again</Button>}>{reasonWords(error.raw)}</Notice></div>}
    {tab==="account"&&<><SettingsGroup>
      <DataRow title={personName(user)} description={user.account?"Your projects and files are kept in your account on this site. Your Comfy Cloud key and prompt drafts stay in this browser.":user.guest?"Your Comfy Cloud key and prompt drafts stay in this browser. Files you add and results you make are kept in your own private workspace on this site and deleted after a day without a visit. An account keeps them.":user.localSingleUser?"Your projects, files and results stay on this computer.":"Projects and media are stored on this local server. Prompt drafts stay in this browser, scoped to your account and project."}
        meta={!user.localSingleUser&&<Meta parts={workspaceFacts(audienceOf(user),workspace)}/>} actions={canSignOut&&<Button variant="secondary" disabled={busy} onClick={()=>void action(onSignOut,"Signed out","You are still signed in")}>Sign out</Button>}/>
    </SettingsGroup><SettingsSwitches switches={navigation.switches} state={switches} workspaceId={workspace.id}/></>}
    {tab==="phone"&&open&&<PhoneDoorSettings call={call} workspaceId={workspace.id}/>}
    {tab==="about"&&<SettingsGroup>
      <DataRow title="How it works" onOpen={()=>{onClose();onGuide(true);}}/>
      <DataRow title="Source code on GitHub" href={GITHUB_URL} external/>
    </SettingsGroup>}
    {tab==="chatgpt"&&<ChatgptImageAccount key={`${user.id}:${workspace.id}`} workspace={workspace} call={call}/>}
    {tab==="workers"&&<>
      {navigation.engineControls&&<EngineControls call={call} workspaceId={workspace.id}/>}
      {navigation.updateChannel&&<UpdateChannelChoice/>}
      {workspace.role==="admin"&&workers.length>0&&<SettingsGroup label="Workers">{workers.map(w=>{const checked=`Checked ${w.checked_at?new Date(w.checked_at).toLocaleString():"never"}`;const remote=isRemoteWorker(w);const expanded=remote&&detailsWorkerId===w.id;return <Fragment key={w.id}><DataRow title={w.name} description={<Meta parts={isCloudWorker(w)?["Comfy Cloud",checked]:[w.origin,checked]}/>} status={<StatusText tone={w.inventory?.online?"ok":"warn"}>{w.inventory?.online?"Online":"Offline"}</StatusText>} actions={<>{remote&&<Button variant="ghost" disabled={busy} onClick={()=>setDetailsWorkerId(id=>id===w.id?null:w.id)}>{expanded?"Hide details":"Details"}</Button>}<Button variant="secondary" disabled={busy} onClick={()=>void action(()=>call(workspacePath(workspace.id,`workers/${w.id}/probe`),"POST"),"Worker inventory refreshed","That computer was not checked")}>Probe</Button><Button variant="secondary" disabled={busy} onClick={()=>void action(async()=>{await call(workspacePath(workspace.id,`workers/${w.id}`),"DELETE");await onChanged();},"Worker removed","That computer was not removed")}>Remove</Button></>}/>{expanded&&<FormSection title={`${w.name} details`}><Meta>Issue a heartbeat token so worker-supervisor.mjs can report status and accept restarts for this remote worker.</Meta><Button variant="secondary" disabled={busy} onClick={()=>void action(async()=>{const created=await call<{token:string}>(workspacePath(workspace.id,`workers/${w.id}/heartbeat-token`),"POST");setHeartbeatToken({workerId:w.id,token:created.token});},"Heartbeat token created. Copy it now.","No token was made")}>Create heartbeat token</Button>{heartbeatToken?.workerId===w.id&&<><Notice tone="info" title="Copy this heartbeat token now">It is only shown once. Pass it to worker-supervisor.mjs as CREATIVEFIELD_HEARTBEAT_TOKEN.</Notice><CodeLine>{heartbeatToken.token}</CodeLine></>}</FormSection>}</Fragment>;})}</SettingsGroup>}
      {user.guest?<><Meta>This website has no graphics card of its own. Add your Comfy key from the account menu, or get the free app and render on your own computer.</Meta><LinkButton variant="secondary" href={GET_APP_HREF} onClick={()=>{countEvent("run_choice","get_app");onClose();}}>Get the app</LinkButton></>:<SettingsGroup label="Register a worker"><form className="cf-form" onSubmit={e=>{e.preventDefault();void action(async()=>{await call(workspacePath(workspace.id,"workers"),"POST",{name:workerName,origin:workerOrigin,kind:workerKind(workerOrigin),apiPrefix:prefix});setWorkerName("");},"Worker registered. Probe it to check requirements.","That computer was not added",true);}}><TextField label="Name" required value={workerName} maxLength={120} onChange={setWorkerName}/><TextField label="Worker origin" required type="url" value={workerOrigin} onChange={setWorkerOrigin}/><Row label="API prefix" display={prefix||"No prefix"} value={prefix} onChange={setPrefix} options={[{value:"/api",label:"/api"},{value:"",label:"No prefix"}]} disabled={busy}/><Button variant="primary" type="submit" disabled={busy}>Register worker</Button></form></SettingsGroup>}
      {navigation.layerModels&&<LayerModelChoice call={call} workspaceId={workspace.id} workers={workers}/>}
      {navigation.logs&&<DeveloperLogs call={call} workspaceId={workspace.id}/>}
    </>}
    {tab==="aitext"&&(ai?.providers.length===0?<EmptyState title="No AI text can run here yet" text="Set up CreativeField once, then it can help you write on this computer." action={<Button variant="secondary" onClick={()=>{onClose();showSetup();}}>Set up CreativeField</Button>}/>:<>
      {ai&&<SettingsGroup>{ai.providers.map(p=>{const active=ai.active===p.id;return <DataRow key={p.id} title={p.label} description={p.detail} status={<StatusText tone={active?"active":p.state==="ready"?"ok":"warn"}>{active?"Active":aiTextStateLabel(p.state)}</StatusText>} actions={!active&&p.state==="ready"?<Button variant="secondary" disabled={busy} onClick={()=>void action(()=>chooseAiText(call,workspace.id,p.id),`AI text now runs on ${p.label}`,"The AI text choice was not saved")}>Use</Button>:undefined}/>;})}</SettingsGroup>}
    </>)}
    {tab==="providers"&&<>
      {keys.length>0&&<SettingsGroup label="Saved keys">{keys.map(k=><DataRow key={k.id} title={providerName(k.provider_id)} description={`Updated ${new Date(k.updated_at).toLocaleString()}`} status={<StatusText tone="ok">Configured</StatusText>} actions={<Button variant="ghost" disabled={busy} onClick={()=>setConfirm({title:"Remove this credential?",text:`The stored ${k.provider_id} credential is deleted from this server. Jobs that use it will stop working until a new one is saved.`,label:"Remove credential",run:()=>void action(()=>call(workspacePath(workspace.id,`provider-connections/${k.id}`),"DELETE"),"Credential removed","The key was not removed")})}>Remove</Button>}/>)}</SettingsGroup>}
      <SettingsGroup label="Add a key" note="A model runs on your provider key when you saved one, otherwise on Comfy credits. Keys are stored encrypted and cannot be read back."><form className="cf-form" onSubmit={e=>{e.preventDefault();void action(async()=>{await call(workspacePath(workspace.id,"provider-connections"),"POST",{providerId:provider,secret});setSecret("");},"Credential saved. Its value cannot be read back.","The key was not saved",true);}}><Row label="Provider" display={providerName(provider)} value={provider} onChange={value=>{setProvider(value);setSecret("");}} options={providers.map(p=>({value:p,label:providerName(p)}))} disabled={busy}/><TextField label={`${providerName(provider)} API key`} hint={OWN_KEY_PROVIDERS.find(p=>p.id===provider)?.hint} required type="password" autoComplete="new-password" value={secret} onChange={setSecret}/><Button variant="primary" type="submit" disabled={busy||!secret}>Save key</Button>{(()=>{const p=OWN_KEY_PROVIDERS.find(x=>x.id===provider);return p&&<LinkButton variant="ghost" href={p.keyUrl} target="_blank" rel="noreferrer">{`Get a ${p.name} key`}</LinkButton>;})()}</form></SettingsGroup>
    </>}
    {tab==="members"&&<>
      {members.length>0&&<SettingsGroup label="Members">{members.map(m=><DataRow key={m.id} title={m.email} description={m.role}/>)}</SettingsGroup>}
      <SettingsGroup label="Invite a teammate"><form className="cf-form" onSubmit={e=>{e.preventDefault();void action(async()=>{const created=await call<{token:string}>(workspacePath(workspace.id,"invitations"),"POST",{email,role});setInvitation(created.token);setEmail("");},"Invitation created. Copy and share the code with the invited person.","No invitation was made",true);}}><TextField label="Email" type="email" required value={email} onChange={setEmail}/><Row label="Role" display={role.charAt(0).toUpperCase()+role.slice(1)} value={role} onChange={setRole} options={[{value:"viewer",label:"Viewer"},{value:"creator",label:"Creator"},{value:"admin",label:"Admin"}]} disabled={busy}/><Button variant="primary" type="submit" disabled={busy}>Create invitation</Button></form></SettingsGroup>
      {invitation&&<><Notice tone="info" title="Copy this code now">It is only shown when created. Send it yourself to the invited email address.</Notice><CodeLine>{invitation}</CodeLine></>}
      {waiting.length>0&&<SettingsGroup label="Invitations">{waiting.map(i=><DataRow key={i.id} title={i.email} description={<Meta parts={["Invited",`Expires ${new Date(i.expires_at).toLocaleString()}`]}/>} actions={<Button variant="ghost" disabled={busy} onClick={()=>setConfirm({title:"Revoke this invitation?",text:`${i.email} will no longer be able to join with this code.`,label:"Revoke invitation",run:()=>void action(()=>call(workspacePath(workspace.id,`invitations/${i.id}`),"DELETE"),"Invitation revoked","The invitation still works")})}>Revoke</Button>}/>)}</SettingsGroup>}
    </>}
  </SettingsPanes><ConfirmDialog open={!!confirm} title={confirm?.title??""} text={confirm?.text??""} confirmLabel={confirm?.label??"Confirm"} busy={busy} onCancel={()=>setConfirm(null)} onConfirm={()=>{confirm?.run();setConfirm(null);}}/></Dialog>;
}
