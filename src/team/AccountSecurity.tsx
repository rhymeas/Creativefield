import {useState} from "react";
import {Button,ConfirmDialog,DataRow,Dialog,FormSection,Meta,Notice,TextField,Toolbar} from "../ds";
import {PASSWORD_HINT,PASSWORD_MIN,RecoveryCodeDialog} from "./AccountDialog";
import type {Profile} from "./hosted-profile";
import {request} from "./api";
import {plainProblem} from "./problems";

type Open={kind:"password"}|{kind:"code"}|{kind:"shown";code:string}|{kind:"everywhere"};
const dates=(at:string)=>new Date(at).toLocaleString();

/** Signing in and out of an account kept by this site: password, recovery code, and every device at once. */
export function AccountSecurity({profile,labels,busy,onOthers,refresh}:{profile:Profile;labels:Record<string,string>;busy:boolean;onOthers:()=>void;refresh:()=>Promise<void>}){
  const [open,setOpen]=useState<Open>(),[note,setNote]=useState(""),[stayed,setStayed]=useState("");
  const signOutEverywhere=()=>{setOpen(undefined);setStayed("");return request("/auth/profile/revoke","POST",{everywhere:true}).then(()=>location.reload(),cause=>setStayed((cause as Error).message));};
  const {sessions,history}=profile;
  const done=(text:string)=>{setOpen(undefined);setNote(text);void refresh().catch(()=>{});};
  return <>
    {profile.hasPassword&&<FormSection title="Password">
      <Toolbar><Button disabled={busy} onClick={()=>setOpen({kind:"password"})}>Change password</Button>
        <Button disabled={busy} onClick={()=>setOpen({kind:"code"})}>New recovery code</Button></Toolbar>
      {note&&<Meta>{note}</Meta>}
    </FormSection>}
    <FormSection title="Signed in">
      <DataRow title={sessions===1?"Only here":"On "+sessions+" devices or browsers"} actions={<>
        {sessions>1&&<Button disabled={busy} onClick={onOthers}>Sign out others</Button>}
        <Button disabled={busy} onClick={()=>setOpen({kind:"everywhere"})}>Sign out everywhere</Button></>}/>
      {history.slice(0,3).map((event,index)=><DataRow key={index} title={labels[event.action]??"Account activity"} meta={<Meta>{dates(event.at)}</Meta>}/>)}
    </FormSection>
    {(open?.kind==="password"||open?.kind==="code")&&<ConfirmWithPassword change={open.kind==="password"} onClose={()=>setOpen(undefined)}
      onDone={code=>code?setOpen({kind:"shown",code}):done("Password changed. Other devices are signed out.")}/>}
    {open?.kind==="shown"&&<RecoveryCodeDialog code={open.code} onDone={()=>done("The new recovery code works now. The old one does not.")}/>}
    {open?.kind==="everywhere"&&<ConfirmDialog open title="Sign out everywhere?" text="You are signed out here and on every other device. Your work stays in your account." confirmLabel="Sign out everywhere"
      onCancel={()=>setOpen(undefined)} onConfirm={()=>void signOutEverywhere()}/>}
    {stayed&&<Notice inline title="You are still signed in" details={stayed} actions={<Button variant="secondary" onClick={()=>void signOutEverywhere()}>Try again</Button>}>{plainProblem(stayed).text}</Notice>}
  </>;
}

function ConfirmWithPassword({change,onClose,onDone}:{change:boolean;onClose:()=>void;onDone:(code?:string)=>void}){
  const [current,setCurrent]=useState(""),[next,setNext]=useState("");
  const [phase,setPhase]=useState<{kind:"edit";error?:string}|{kind:"busy"}>({kind:"edit"});
  const busy=phase.kind==="busy",ready=!!current&&(!change||next.length>=PASSWORD_MIN);
  async function submit(){
    if(busy||!ready)return;
    setPhase({kind:"busy"});
    try{
      if(change){await request("/auth/profile/password","POST",{current,next});onDone();}
      else onDone((await request<{recoveryCode:string}>("/auth/profile/recovery-code","POST",{password:current})).recoveryCode);
    }catch(e){setPhase({kind:"edit",error:(e as Error).message});}
  }
  return <Dialog open className="ds-dialog--choice ds-account" title={change?"Change password":"New recovery code"} onClose={()=>{if(!busy)onClose();}}
    footer={<Button type="submit" form="cf-account-confirm" variant="primary" disabled={busy||!ready}>{busy?"Please wait…":change?"Change password":"Show new code"}</Button>}>
    <Meta>{change?"Other devices are signed out when the password changes.":"The old code stops working as soon as the new one is shown."}</Meta>
    <form id="cf-account-confirm" className="cf-form" onSubmit={event=>{event.preventDefault();void submit();}}>
      <TextField label="Current password" type="password" required autoFocus maxLength={256} autoComplete="current-password" disabled={busy} value={current} onChange={setCurrent}/>
      {change&&<TextField label="New password" type="password" required minLength={PASSWORD_MIN} maxLength={256} autoComplete="new-password" hint={PASSWORD_HINT} disabled={busy} value={next} onChange={setNext}/>}
    </form>
    {phase.kind==="edit"&&phase.error&&<Notice inline title={change?"The password was not changed":"No new code was made"} details={phase.error}>{plainProblem(phase.error).text}</Notice>}
  </Dialog>;
}
