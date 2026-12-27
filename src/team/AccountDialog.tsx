import {useEffect,useRef,useState} from "react";
import {Button,Dialog,LinkButton,Meta,Notice,TextField,Toolbar,SegmentedTabs,StatusText} from "../ds";
import {request} from "./api";
import {plainProblem} from "./problems";

type Mode="signin"|"signup"|"magic"|"recovery";
type Phase={kind:"edit";error?:string}|{kind:"busy"}|{kind:"confirm";email:string}|{kind:"code";code:string};
const titles={signin:"Sign in",signup:"Create account",magic:"Email a sign-in link",recovery:"Reset password"};
/** What the failed button was; pressing it again is the way on. */
const FAILED={signin:"You are not signed in",signup:"The account was not created",magic:"The link was not sent",recovery:"The password was not changed"};
/** Shortest password for an account kept by this site; a Supabase site keeps its own rule. */
export const PASSWORD_MIN=12;
export const PASSWORD_HINT="At least 12 characters. Three or four words work well.";

/** True from asking for a recovery code until it was put away. The server has already changed the session by then, and a
 *  resync by the shell would rebuild the studio and take the only sight of the code with it. */
export const recoveryCodeOpen={current:false};

/** The recovery code, shown once. There is no mail service, so this code is the only way back in without the password. */
export function RecoveryCodeDialog({code,onDone}:{code:string;onDone:()=>void}){
  const [note,setNote]=useState("");
  function save(){
    const url=URL.createObjectURL(new Blob(["CreativeField recovery code\n\n"+code+"\n\nUse it with your email under Sign in, Forgot password. It works once.\n"],{type:"text/plain"}));
    const link=document.createElement("a");link.href=url;link.download="creativefield-recovery-code.txt";link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);setNote("Saved to your downloads");
  }
  return <Dialog open className="ds-dialog--choice ds-account" title="Save your recovery code" onClose={onDone}
    footer={<Button variant="primary" onClick={onDone}>I have saved it</Button>}>
    <Meta>We can’t send you an email. If you forget your password, this code is the only way back into your account. It is shown once.</Meta>
    <TextField label="Recovery code" readOnly value={code} onChange={()=>{}}/>
    <Toolbar><Button onClick={()=>void navigator.clipboard.writeText(code).then(()=>setNote("Copied"),()=>setNote("Select the code and copy it"))}>Copy</Button>
      <Button onClick={save}>Save as a file</Button>{note&&<StatusText>{note}</StatusText>}</Toolbar>
  </Dialog>;
}

export function AccountDialog({onClose,onSignedIn,onComfyKey}:{onClose:()=>void;onSignedIn:()=>Promise<void>;onComfyKey:()=>void}){
  const [mode,setMode]=useState<Mode>("signin");
  const [email,setEmail]=useState(""),[password,setPassword]=useState(""),[code,setCode]=useState("");
  const [phase,setPhase]=useState<Phase>({kind:"edit"});
  const [providers,setProviders]=useState<string[]>([]),[mail,setMail]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    void request<{providers:string[];email?:"native"|"supabase"}>("/auth/account/providers","GET",undefined,controller.signal)
      .then(data=>{setProviders(data.providers);setMail(data.email==="supabase");}).catch(()=>{});
    return ()=>{recoveryCodeOpen.current=false;controller.abort();};
  },[]);
  const busy=phase.kind==="busy",link=mail&&(mode==="magic"||mode==="recovery"),restore=!mail&&mode==="recovery";
  const least=mode==="signin"?1:mail?8:PASSWORD_MIN;
  const ready=!!email.trim()&&(link||password.length>=least)&&(!restore||!!code.trim());
  function change(next:Mode){
    if(busy)return;
    setMode(next);setPassword("");setCode("");setPhase({kind:"edit"});
  }
  async function submit(){
    if(busy||!ready)return;
    setPhase({kind:"busy"});
    recoveryCodeOpen.current=restore||mode==="signup";
    try{
      const address=email.trim();
      const result=await (restore?request<{confirm?:boolean;recoveryCode?:string}>("/auth/account/recover","POST",{email:address,code:code.trim(),newPassword:password})
        :request<{confirm?:boolean;recoveryCode?:string}>(link?"/auth/account/link":"/auth/account","POST",{mode,email:address,...(!link&&{password})}));
      setPassword("");setCode("");
      if(result.confirm){setPhase({kind:"confirm",email});return;}
      if(result.recoveryCode){setPhase({kind:"code",code:result.recoveryCode});return;}
      await finish();
    }catch(e){recoveryCodeOpen.current=false;setPhase({kind:"edit",error:(e as Error).message});}
  }
  /* The studio reloads for the account only after the code was shown: a reload would take the dialog with it. */
  async function finish(){recoveryCodeOpen.current=false;await onSignedIn();onClose();}
  if(phase.kind==="code")return <RecoveryCodeDialog code={phase.code} onDone={()=>void finish().catch(()=>location.reload())}/>;
  if(phase.kind==="confirm")return <Dialog open className="ds-dialog--choice ds-account" title="Check your email" onClose={onClose}
    footer={<><Button onClick={()=>change("signin")}>Back to sign in</Button><Button variant="primary" onClick={onClose}>Done</Button></>}>
    <Notice tone="info" title="Open the link in this browser">{mode==="signup"?"Check "+email+" to confirm your account.":"If "+email+" has an account, you’ll receive an email shortly."}</Notice>
  </Dialog>;
  const reset=link||restore;
  return <Dialog open className="ds-dialog--choice ds-account" title={reset?titles[mode]:"CreativeField account"} onClose={onClose}
    footer={<><Button variant="ghost" disabled={busy} onClick={()=>{onClose();onComfyKey();}}>Use a Comfy key</Button>
      <Button type="submit" form="cf-account-form" variant="primary" disabled={busy||!ready}>{busy?"Please wait…":link?"Send link":titles[mode]}</Button></>}>
    {!reset&&<SegmentedTabs label="Account access" value={mode} onChange={change}
      items={[{id:"signin",label:"Sign in"},{id:"signup",label:"Create account"}]}/>}
    <Meta>{mode==="signup"?"Free. The work you have made here moves into your account.":link?"Use the email address you registered with."
      :restore?"Use the recovery code you saved when you made your account. Everyone signed in to it is signed out.":"Signing in opens your own workspace. What you made here as a guest is not moved into it."}</Meta>
    {!reset&&providers.length>0&&<Toolbar>
      {providers.includes("google")&&<LinkButton href="/api/v1/auth/account/oauth/google">Continue with Google</LinkButton>}
      {providers.includes("github")&&<LinkButton href="/api/v1/auth/account/oauth/github">Continue with GitHub</LinkButton>}
    </Toolbar>}
    <form id="cf-account-form" className="cf-form" onSubmit={event=>{event.preventDefault();void submit();}}>
      <TextField label="Email" type="email" autoComplete="username" required autoFocus disabled={busy} value={email} onChange={setEmail}/>
      {restore&&<TextField label="Recovery code" required autoComplete="off" disabled={busy} maxLength={64} value={code} onChange={setCode}/>}
      {!link&&<TextField label={restore?"New password":"Password"} type="password" required disabled={busy} minLength={least} maxLength={256}
        autoComplete={mode==="signin"?"current-password":"new-password"} hint={mode==="signin"?undefined:mail?"At least 8 characters":PASSWORD_HINT}
        value={password} onChange={setPassword}/>}
    </form>
    {phase.kind==="edit"&&phase.error&&<Notice inline title={FAILED[mode]} details={phase.error}>{plainProblem(phase.error).text}</Notice>}
    {mode==="signin"&&<Toolbar>{mail&&<Button variant="ghost" disabled={busy} onClick={()=>change("magic")}>Email me a link</Button>}
      <Button variant="ghost" disabled={busy} onClick={()=>change("recovery")}>Forgot password?</Button></Toolbar>}
    {restore&&<Meta>Lost the code too? Then this account can’t be opened again, because we have no way to check that it is yours.</Meta>}
    {reset&&<Button variant="ghost" disabled={busy} onClick={()=>change("signin")}>Back to sign in</Button>}
  </Dialog>;
}

const RETURNS:Record<string,{title:string;text:string}>={
  cancelled:{title:"Sign-in stopped",text:"Nothing has changed. You can try again or use your email."},
  failed:{title:"Sign-in did not work",text:"Go back to the studio and choose Sign in again in this browser."},
  taken:{title:"You already have an account",text:"This email belongs to an account here. Sign in the way you did before."},
};
export function readAccountReturn(){
  const fields=new URLSearchParams(location.hash.slice(1)),query=new URLSearchParams(location.search),state=query.get("cf_state");
  const problem=RETURNS[query.get("signin")??""];
  if(problem)return {state:null,accessToken:null,recovery:false,problem};
  const accessToken=fields.get("access_token");
  if(!accessToken&&!(state&&fields.has("error")))return null;
  return {state,accessToken,recovery:fields.get("type")==="recovery",problem:undefined};
}

export function AccountReturn({entry,done}:{entry:NonNullable<ReturnType<typeof readAccountReturn>>;done:()=>void}){
  const [password,setPassword]=useState("");
  const [phase,setPhase]=useState<"ready"|"busy"|"failed">("ready");
  const started=useRef(false);
  const {accessToken,state,recovery,problem}=entry;
  async function finish(){
    if(started.current)return;
    started.current=true;
    if(!accessToken||!state){setPhase("failed");return;}
    setPhase("busy");
    try{
      await request("/auth/account/token","POST",{accessToken,state,...(recovery&&{newPassword:password})});
      done();
    }catch{setPhase("failed");}
  }
  useEffect(()=>{
    history.replaceState(null,"",location.pathname+"#make");
    if(!recovery||!accessToken||!state)void finish();
  },[]);
  const failed=phase==="failed",busy=phase==="busy";
  return <Dialog open className="ds-dialog--choice ds-account" title={problem?problem.title:failed?"Link unavailable":recovery?"Choose a new password":"Signing in"}
    onClose={()=>{if(!busy)done();}} footer={failed?<Button onClick={done}>Back to studio</Button>:recovery&&
      <Button variant="primary" disabled={busy||password.length<8} onClick={()=>void finish()}>Save password</Button>}>
    {problem?<Meta>{problem.text}</Meta>:failed?<Notice inline title="Request a new link">Open the latest email in the same browser you used to request it.</Notice>
      :busy||!recovery?<StatusText>Checking your account…</StatusText>
      :<TextField type="password" label="New password" minLength={8} maxLength={256} hint="At least 8 characters" autoComplete="new-password" value={password} onChange={setPassword}/>}
  </Dialog>;
}
