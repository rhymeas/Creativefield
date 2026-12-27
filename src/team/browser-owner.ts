/* One browser, more than one person: what the last one left must not travel with the next. The Comfy key is removed
   (the next person's runs would spend its credits) and lists kept under one name for everybody are set aside for
   their owner. Everything else in the browser already carries the user's or the workspace's id. */
import {TEMPLATES_KEY} from "../ds/prompt-templates";
import {OWNER_STORAGE,storeCloudKey,storedOwner,type User} from "./api";

const PERSONAL=[TEMPLATES_KEY];
function handOver(from:string,to:string){
  try{for(const key of PERSONAL){
    const old=localStorage.getItem(key),own=localStorage.getItem(`${key}.${to}`);
    if(old!==null)localStorage.setItem(`${key}.${from}`,old);
    if(own!==null)localStorage.setItem(key,own);else localStorage.removeItem(key);
    localStorage.removeItem(`${key}.${to}`);
  }}catch{/* blocked storage: nothing was kept either */}
}

/** Call with every answer to "who is signed in", before anything else is asked for them. */
export function claimBrowser(user:User){
  const was=storedOwner(),next={id:user.id,local:!!user.localSingleUser};
  if(was?.id!==next.id){
    /* The same person under a new id: only this computer's one user on a new database. A guest who makes an account
       keeps the id; one who signs in to an account may be anybody.
       With no note of an earlier owner nobody can say whose key is here, except on this computer alone. */
    const same=was?was.local&&next.local:next.local;
    if(!same){storeCloudKey("");if(was)handOver(was.id,next.id);}
  }
  try{localStorage.setItem(OWNER_STORAGE,JSON.stringify(next));}catch{/* blocked storage */}
}
