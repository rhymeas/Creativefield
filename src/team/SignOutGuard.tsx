/** Signing out never takes unsaved work along without a word: it is saved first, and what cannot be is asked about once.
 *  While something exists only in this tab, leaving the page asks too. */
import {useCallback,useEffect,useState} from "react";
import {Button,Dialog,Notice} from "../ds";
import {onlyHere,saveAll} from "./unsaved-work";

export function useSignOutGuard(userId:string|undefined,leave:()=>Promise<void>){
  const [asking,setAsking]=useState(false),[failed,setFailed]=useState("");
  useEffect(()=>{
    const ask=(event:BeforeUnloadEvent)=>{if(onlyHere()){event.preventDefault();event.returnValue="";}};
    window.addEventListener("beforeunload",ask);
    return()=>window.removeEventListener("beforeunload",ask);
  },[]);
  const signOut=useCallback(async()=>{
    if(userId&&!await saveAll(userId)){setFailed("");setAsking(true);return;}
    await leave();
  },[userId,leave]);
  const anyway=()=>{setFailed("");return leave().then(()=>setAsking(false),(cause:Error)=>setFailed(cause.message));};
  const question=<Dialog open={asking} title="Some work is not saved yet" onClose={()=>setAsking(false)}
    footer={<><Button variant="secondary" onClick={()=>void anyway()}>Sign out anyway</Button><Button variant="primary" onClick={()=>setAsking(false)}>Stay</Button></>}>
    {failed?<Notice title="You are still signed in" details={failed} actions={<Button variant="secondary" onClick={()=>void anyway()}>Try again</Button>}>CreativeField did not answer.</Notice>
      :<Notice tone="info" title="Signing out removes it">Stay to save or send it first.</Notice>}
  </Dialog>;
  return {signOut,question};
}
