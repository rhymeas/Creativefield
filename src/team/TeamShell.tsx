import {useCallback,useEffect,useRef,useState} from "react";
import {Dialog,EntryLoading,Notice,ProblemHost,ToastHost} from "../ds";
import {ProblemCard} from "../ds/problem-card";
import {ApiError,request,type Call,type RequestOptions,type User,type Workspace,SESSION_RENEWED} from "./api";
import {AuthPanel} from "./AuthPanel";
import {AccountReturn,readAccountReturn,recoveryCodeOpen} from "./AccountDialog";
import {enableBrowserLibrary} from "./browser-library";
import {TeamWorkspace} from "./TeamApp";
import {audienceOf,noWorkspaceText} from "./audience";
import {ServerGone,useServerGone} from "./server-gone";
import {hostedSite} from "./route-state";
import {countStudio} from "./telemetry";
import {forgetUnsent} from "./simple/unsent";
import {storeCloudKey} from "./api";
import {refuseAsAnother,signedInWith} from "./browser-owner";
import {useSignOutGuard} from "./SignOutGuard";
import {acceptsWork} from "./simple/unsent";

const HOSTED_WORKSPACE_ACCESS=/workspace (?:permission|membership|not found)/i;
/** Hosted guest sessions resync on 401 or lost workspace access, never on business-logic 403s. */
export function shouldResyncHostedError(status:number,message=""):boolean{
  return status===401||(status===403&&HOSTED_WORKSPACE_ACCESS.test(message));
}

/* The signed-in shell: who is signed in, their workspaces, and the session-expired dialog around TeamWorkspace. */
export default function TeamApp(){
  const [entry,setEntry]=useState(readAccountReturn);
  const [user,setUser]=useState<User|null>(null),[workspaces,setWorkspaces]=useState<Workspace[]>([]),[workspaceId,setWorkspaceId]=useState("");
  const [authRequired,setAuthRequired]=useState(false),[offline,setOffline]=useState(false),[loading,setLoading]=useState(true);
  /* A hosted guest whose session changed under this tab (another tab, or the old shared demo) is resynced, never asked for a password.
     Parallel 401s share one in-flight resync so idle expiry triggers a single signIn(). */
  const guestTab=useRef(false),resync=useRef<()=>Promise<void>>(async()=>{}),guestResyncRef=useRef<Promise<void>|null>(null);
  /* On this computer alone (local single user) an expired session is renewed silently and the request asked once more
     (user 2026-12-10: an AI action was lost to "Session expired" twice); /auth/me hands out a fresh session there.
     Requests that fail together share one renewal. */
  const localTab=useRef(false),renewing=useRef<Promise<unknown>|null>(null),tabUser=useRef<string>();
  const call:Call=useCallback(async<T,>(path:string,method?:string,body?:unknown,options?:RequestOptions)=>{
    refuseAsAnother(tabUser.current,path,method);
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
        /* Any answer, a refusal too, means the server is back. */
        setOffline(e.status===0);
      }throw e;}
  },[]);
  const signIn=useCallback(async()=>{
    const [account,memberships]=await signedInWith(()=>request<User>("/auth/me"),user=>{localTab.current=!!user.localSingleUser;return request<Workspace[]>("/workspaces");});
    tabUser.current=account.id;
    if(account.guest)await enableBrowserLibrary(account.account?memberships.map(w=>w.id):[]);
    guestTab.current=!!account.guest;setUser(account);setWorkspaces(memberships);setWorkspaceId(id=>memberships.some(w=>w.id===id)?id:memberships[0]?.id??"");setAuthRequired(false);setOffline(false);setLoading(false);
  },[]);
  resync.current=signIn;
  useEffect(()=>entry?undefined:countStudio(),[entry]);
  /* No session is answered with 401 (the sign-in form); any other failure means CreativeField itself is not there. */
  const gone=useServerGone(signIn,!entry,useCallback(()=>setLoading(false),[]));
  /* Once the server has signed out, the old studio goes at once: a fresh guest that cannot be had leaves the card of
     server-gone, never the last person's work. */
  const leave=useCallback(async()=>{
    await call("/auth/logout","POST");
    storeCloudKey("");forgetUnsent();
    setUser(null);setWorkspaces([]);setWorkspaceId("");setAuthRequired(false);
    /* A hosted account signs out to a fresh guest. */
    if(guestTab.current){setLoading(true);await gone.retry().catch(()=>{/* the card says it, and it is asked again */});}
  },[call,gone.retry]);
  const {signOut,question}=useSignOutGuard(user?.id,leave);
  /* Rejects when the server cannot be asked, so the button that called it can say so. */
  const reconnect=useCallback(async()=>{try{await signIn();}catch(e){if(e instanceof ApiError&&e.status===401){setAuthRequired(true);return;}throw e;}},[signIn]);
  const workspace=workspaces.find(w=>w.id===workspaceId);
  if(entry)return <AccountReturn entry={entry} done={()=>setEntry(null)}/>;
  if(loading)return <EntryLoading/>;
  /* This computer's one user has no password, so a failed start is never a password form. */
  if(!user)return localTab.current||gone.gone||hostedSite()?<ServerGone state={gone.gone} hosted={hostedSite()} onRetry={gone.retry}/>:<AuthPanel onSignedIn={signIn}/>;
  return <ToastHost><ProblemHost>
    {workspace?<TeamWorkspace key={`${user.id}:${workspace.id}`} user={user} workspace={workspace} workspaces={workspaces} onWorkspace={setWorkspaceId} call={call} authorized={!authRequired} offline={offline} onSignOut={signOut} onAccount={signIn} onReconnect={reconnect}/>:<div className="cf-auth">{audienceOf(user)==="solo"
      ?<ProblemCard size="page" tone="needs" title="Your studio is not ready yet" text={noWorkspaceText("solo")} action={{label:"Check again",onClick:signIn,failed:"CreativeField did not answer."}}/>
      :<ProblemCard size="page" tone="needs" title="No workspace access" text={noWorkspaceText("team")} action={{label:"Sign out",onClick:signOut,failed:"You are still signed in."}}/>}</div>}
    <Dialog open={authRequired&&!user.localSingleUser} title="Sign in again"><Notice tone="info" title="You were signed out">{acceptsWork()?"Your words and pictures are kept. Nothing starts until you press the button for it."
      :"You signed out in another tab. Keep this one open until you are signed in again: what is not saved yet exists only here."}</Notice><AuthPanel embedded onSignedIn={signIn}/></Dialog>
    {question}
  </ProblemHost></ToastHost>;
}
