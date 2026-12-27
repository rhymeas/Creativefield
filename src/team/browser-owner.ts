/* One browser, more than one person: what the last one left must not travel with the next. The Comfy key is removed
   (the next person's runs would spend its credits) and lists kept under one name for everybody are set aside for
   their owner. Everything else in the browser already carries the user's or the workspace's id. */
import {TEMPLATES_KEY} from "../ds/prompt-templates";
import {forgetCount,stillSignedIn} from "./simple/unsent";
import {ApiError,OWNER_STORAGE,storeCloudKey,storedOwner,type User} from "./api";

const PERSONAL=[TEMPLATES_KEY];
function handOver(from:string,to:string){
  try{for(const key of PERSONAL){
    const old=localStorage.getItem(key),own=localStorage.getItem(`${key}.${to}`);
    if(old!==null)localStorage.setItem(`${key}.${from}`,old);
    if(own!==null)localStorage.setItem(key,own);else localStorage.removeItem(key);
    localStorage.removeItem(`${key}.${to}`);
  }}catch{/* blocked storage: nothing was kept either */}
}

/** Asks who is signed in and claims this browser for them. An answer that was overtaken (a sign-out, or another person
 *  claiming the browser while it was on its way) names somebody who may be gone: it claims nothing and is asked again. */
export async function claimSignedIn(ask:()=>Promise<User>):Promise<User>{
  for(;;){
    const since=forgetCount(),before=storedOwner()?.id,user=await ask();
    if(since===forgetCount()&&before===storedOwner()?.id){claimBrowser(user);return user;}
  }
}

/** Who is signed in, with what belongs to them: should somebody else sign in while that is read, both are asked again. */
export async function signedInWith<T>(ask:()=>Promise<User>,read:(user:User)=>Promise<T>):Promise<[User,T]>{
  for(;;){
    const user=await claimSignedIn(ask),since=forgetCount(),owner=storedOwner()?.id,theirs=await read(user);
    if(since===forgetCount()&&owner===storedOwner()?.id)return [user,theirs];
  }
}

/** A tab whose person is no longer the one signed in to this browser starts and sends nothing: the request would go out
 *  in the other person's name. Signing in and out, and one's own settings, are not held back. */
export function refuseAsAnother(tabUser:string|undefined,path:string,method="GET"){
  const owner=storedOwner()?.id;
  if(method!=="GET"&&!path.startsWith("/auth/")&&tabUser&&owner&&owner!==tabUser)throw new ApiError(403,"Someone else is signed in to this browser. Reload to go on as them.");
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
  /* The server just named this tab's person: it may keep unsent work again. */
  stillSignedIn(forgetCount());
}
