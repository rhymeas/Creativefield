import {useEffect,useRef,useState} from "react";
import {Button,Dialog,LinkButton,Meta,Notice,TextField,Toolbar,SegmentedTabs,StatusText} from "../ds";
import {request} from "./api";

type Mode="signin"|"signup"|"magic"|"recovery";
type Phase={kind:"edit";error?:string}|{kind:"busy"}|{kind:"confirm";email:string};
const titles={signin:"Sign in",signup:"Create account",magic:"Email a sign-in link",recovery:"Reset password"};

export function AccountDialog({onClose,onSignedIn,onComfyKey}:{onClose:()=>void;onSignedIn:()=>Promise<void>;onComfyKey:()=>void}){
  const [mode,setMode]=useState<Mode>("signin");
  const [email,setEmail]=useState(""),[password,setPassword]=useState("");
  const [phase,setPhase]=useState<Phase>({kind:"edit"});
  const [providers,setProviders]=useState<string[]>([]);
  useEffect(()=>{
    const controller=new AbortController();
    void request<{providers:string[]}>("/auth/account/providers","GET",undefined,controller.signal)
      .then(data=>setProviders(data.providers)).catch(()=>{});
    return ()=>controller.abort();
  },[]);
  const busy=phase.kind==="busy",link=mode==="magic"||mode==="recovery";
  function change(next:Mode){
    if(busy)return;
    setMode(next);setPassword("");setPhase({kind:"edit"});
  }
  async function submit(){
    if(busy||!email.trim()||(!link&&password.length<8))return;
    setPhase({kind:"busy"});
    try{
      const result=await request<{confirm?:boolean}>(link?"/auth/account/link":"/auth/account","POST",
        {mode,email:email.trim(),...(!link&&{password})});
      setPassword("");
      if(result.confirm){setPhase({kind:"confirm",email});return;}
      await onSignedIn();onClose();
    }catch(e){setPhase({kind:"edit",error:(e as Error).message});}
  }
  if(phase.kind==="confirm")return <Dialog open className="ds-dialog--choice ds-account" title="Check your email" onClose={onClose}
    footer={<><Button onClick={()=>change("signin")}>Back to sign in</Button><Button variant="primary" onClick={onClose}>Done</Button></>}>
    <Notice tone="info" title="Open the link in this browser">{mode==="signup"?"Check "+email+" to confirm your account.":"If "+email+" has an account, you’ll receive an email shortly."}</Notice>
  </Dialog>;
  return <Dialog open className="ds-dialog--choice ds-account" title={link?titles[mode]:"CreativeField account"} onClose={onClose}
    footer={<><Button variant="ghost" disabled={busy} onClick={()=>{onClose();onComfyKey();}}>Use a Comfy key</Button>
      <Button type="submit" form="cf-account-form" variant="primary" disabled={busy||!email.trim()||(!link&&password.length<8)}>{busy?"Please wait…":link?"Send link":titles[mode]}</Button></>}>
    {!link&&<SegmentedTabs label="Account access" value={mode} onChange={change}
      items={[{id:"signin",label:"Sign in"},{id:"signup",label:"Create account"}]}/>}
    <Meta>{mode==="signup"?"A new account keeps your guest workspace. You can connect Comfy later.":link?"Use the email address you registered with.":"Signing in opens your existing workspace. Guest projects stay separate."}</Meta>
    {!link&&providers.length>0&&<Toolbar>
      {providers.includes("google")&&<LinkButton href="/api/v1/auth/account/oauth/google">Continue with Google</LinkButton>}
      {providers.includes("github")&&<LinkButton href="/api/v1/auth/account/oauth/github">Continue with GitHub</LinkButton>}
    </Toolbar>}
    <form id="cf-account-form" className="cf-form" onSubmit={event=>{event.preventDefault();void submit();}}>
      <TextField label="Email" type="email" autoComplete="username" required autoFocus disabled={busy} value={email} onChange={setEmail}/>
      {!link&&<TextField label="Password" type="password" required disabled={busy} minLength={8} maxLength={256}
        autoComplete={mode==="signup"?"new-password":"current-password"} hint={mode==="signup"?"At least 8 characters":undefined}
        value={password} onChange={setPassword}/>}
    </form>
    {phase.kind==="edit"&&phase.error&&<Notice inline title="Couldn’t continue">{phase.error}</Notice>}
    {mode==="signin"&&<Toolbar><Button variant="ghost" disabled={busy} onClick={()=>change("magic")}>Email me a link</Button>
      <Button variant="ghost" disabled={busy} onClick={()=>change("recovery")}>Forgot password?</Button></Toolbar>}
    {link&&<Button variant="ghost" disabled={busy} onClick={()=>change("signin")}>Back to sign in</Button>}
  </Dialog>;
}

export function readAccountReturn(){
  const fields=new URLSearchParams(location.hash.slice(1)),state=new URLSearchParams(location.search).get("cf_state");
  const accessToken=fields.get("access_token");
  if(!accessToken&&!(state&&fields.has("error")))return null;
  return {state,accessToken,recovery:fields.get("type")==="recovery"};
}

export function AccountReturn({entry,done}:{entry:NonNullable<ReturnType<typeof readAccountReturn>>;done:()=>void}){
  const [password,setPassword]=useState("");
  const [phase,setPhase]=useState<"ready"|"busy"|"failed">("ready");
  const started=useRef(false);
  const {accessToken,state,recovery}=entry;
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
  return <Dialog open className="ds-dialog--choice ds-account" title={failed?"Link unavailable":recovery?"Choose a new password":"Signing in"}
    onClose={()=>{if(!busy)done();}} footer={failed?<Button onClick={done}>Back to studio</Button>:recovery&&
      <Button variant="primary" disabled={busy||password.length<8} onClick={()=>void finish()}>Save password</Button>}>
    {failed?<Notice inline title="Request a new link">Open the latest email in the same browser you used to request it.</Notice>
      :busy||!recovery?<StatusText>Checking your account…</StatusText>
      :<TextField type="password" label="New password" minLength={8} maxLength={256} hint="At least 8 characters" autoComplete="new-password" value={password} onChange={setPassword}/>}
  </Dialog>;
}
