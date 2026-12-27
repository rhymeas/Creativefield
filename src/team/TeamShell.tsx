import {useCallback,useEffect,useRef,useState} from "react";
import {Button,Dialog,EmptyState,EntryLoading,Notice,ProblemHost,ToastHost} from "../ds";
import {ApiError,request,type Call,type RequestOptions,type User,type Workspace,SESSION_RENEWED} from "./api";
import {AuthPanel} from "./AuthPanel";
import {AccountReturn,readAccountReturn,recoveryCodeOpen} from "./AccountDialog";
import {enableBrowserLibrary} from "./browser-library";
import {TeamWorkspace} from "./TeamApp";
import {audienceOf,noWorkspaceText} from "./audience";
import {hostedSite} from "./route-state";
import {countStudio} from "./telemetry";
import {storeCloudKey} from "./api";
import {claimBrowser} from "./browser-owner";

const HOSTED_WORKSPACE_ACCESS=/workspace (?:permission|membership|not found)/i;
/** Hosted guest sessions resync on 401 or lost workspace access, never on business-logic 403s. */
export function shouldResyncHostedError(status:number,message=""):boolean{
  return status===401||(status===403&&HOSTED_WORKSPACE_ACCESS.test(message));
}

/* The signed-in shell: who is signed in, their workspaces, and the session-expired dialog around TeamWorkspace. */
export default function TeamApp(){
  const [entry,setEntry]=useState(readAccountReturn);
  const [user,setUser]=useState<User|null>(null),[workspaces,setWorkspaces]=useState<Workspace[]>([]),[workspaceId,setWorkspaceId]=useState("");
  const [authRequired,setAuthRequired]=useState(false),[offline,setOffline]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState("");
  /* A hosted guest whose session changed under this tab (another tab, or the old shared demo) is resynced, never asked for a password.
     Parallel 401s share one in-flight resync so idle expiry triggers a single signIn(). */
  const guestTab=useRef(false),resync=useRef<()=>Promise<void>>(async()=>{}),guestResyncRef=useRef<Promise<void>|null>(null);
  /* On this computer alone (local single user) an expired session is renewed silently and the request asked once more
     (user 2026-12-10: an AI action was lost to "Session expired" twice); /auth/me hands out a fresh session there.
     Requests that fail together share one renewal. */
  const localTab=useRef(false),renewing=useRef<Promise<unknown>|null>(null);
  const call:Call=useCallback(async<T,>(path:string,method?:string,body?:unknown,options?:RequestOptions)=>{
    try {const value=await request<T>(path,method,body,options);setOffline(false);return value;}
    catch(e){
      if(e instanceof ApiError&&e.status===401&&localTab.current&&path!=="/auth/me"){
        try{renewing.current??=request("/auth/me").then(()=>{window.dispatchEvent(new Event(SESSION_RENEWED));void resync.current().catch(()=>undefined);}).finally(()=>{renewing.current=null;});await renewing.current;const value=await request<T>(path,method,body,options);setOffline(false);return value;}
        catch{/* not renewed: the reconnect notice below takes over */}
      }
      if(e instanceof ApiError){
        if(guestTab.current&&shouldResyncHostedError(e.status,e.message)){
          if(!recoveryCodeOpen.current)guestResyncRef.current??=resync.current().catch(()=>undefined).finally(()=>{guestResyncRef.current=null;});
        }else if(e.status===401)setAuthRequired(true);
        if(e.status===0)setOffline(true);
      }throw e;}
  },[]);
  const signIn=useCallback(async()=>{
    const account=await request<User>("/auth/me");
    claimBrowser(account);
    const memberships=await request<Workspace[]>("/workspaces");
    if(account.guest)await enableBrowserLibrary(account.account?memberships.map(w=>w.id):[]);
    guestTab.current=!!account.guest;localTab.current=!!account.localSingleUser;setUser(account);setWorkspaces(memberships);setWorkspaceId(id=>memberships.some(w=>w.id===id)?id:memberships[0]?.id??"");setAuthRequired(false);setOffline(false);setError("");setLoading(false);
  },[]);
  resync.current=signIn;
  useEffect(()=>entry?undefined:countStudio(),[entry]);
  useEffect(()=>{if(entry)return;let active=true;void signIn().catch(e=>{if(active){if(!(e instanceof ApiError)||e.status!==401)setError((e as Error).message);setLoading(false);}});return()=>{active=false;};},[signIn,entry]);
  const signOut=useCallback(async()=>{await call("/auth/logout","POST");storeCloudKey("");/* A hosted account signs out to a fresh guest. */if(guestTab.current){await signIn();return;}setUser(null);setWorkspaces([]);setWorkspaceId("");setAuthRequired(false);},[call,signIn]);
  const retryHosted=useCallback(()=>{setLoading(true);setError("");void signIn().catch(e=>{setError((e as Error).message);setLoading(false);});},[signIn]);
  const closeReauth=useCallback(()=>{},[]);
  const workspace=workspaces.find(w=>w.id===workspaceId);
  if(entry)return <AccountReturn entry={entry} done={()=>setEntry(null)}/>;
  if(loading)return <EntryLoading/>;
  if(!user)return hostedSite()
    ?<div className="cf-auth"><EmptyState stage plain title="CreativeField couldn't connect right now." action={<Button variant="primary" onClick={retryHosted}>Try again</Button>}/></div>
    :<AuthPanel onSignedIn={signIn} serverError={error||undefined} onRetry={()=>void signIn().catch(e=>setError((e as Error).message))}/>;
  return <ToastHost><ProblemHost>
    {workspace?<TeamWorkspace key={`${user.id}:${workspace.id}`} user={user} workspace={workspace} workspaces={workspaces} onWorkspace={setWorkspaceId} call={call} authorized={!authRequired} offline={offline} onSignOut={signOut} onAccount={signIn} onReconnect={()=>void signIn().catch(e=>setError((e as Error).message))}/>:<div className="cf-auth"><EmptyState title="No workspace access" text={noWorkspaceText(audienceOf(user))} action={<Button variant="secondary" onClick={()=>void signOut()}>Sign out</Button>}/></div>}
    <Dialog open={authRequired&&!user.localSingleUser} title="Sign in to continue" onClose={closeReauth}><Notice inline title="Your session has expired">Your draft is preserved. Signing in below keeps it, and you queue explicitly when ready.</Notice><AuthPanel embedded onSignedIn={signIn}/></Dialog>
  </ProblemHost></ToastHost>;
}
