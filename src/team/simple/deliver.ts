/** Sends one chat message. The requests are built once and kept with the message: a second try posts exactly the same
 *  ones, so a lost answer never makes a second run. What does not go out stays in the chat as the person's message. */
import {ApiError,type Call,type Run,postRun} from "../api";
import {dropUnsent,forgetCount,putUnsent,stillSignedIn,type Unsent} from "./unsent";

/** The server holds this key already: the request went out the first time. */
export const alreadySent=(error:unknown)=>error instanceof ApiError&&error.status===409&&/already (been )?used|already belongs/i.test(error.message);
/** A request the server turned down was not taken: the next try may build it anew. A lost or broken answer may have
 *  been taken, so the next try sends the very same one. */
export const refusedRequest=(error:unknown)=>error instanceof ApiError&&error.status>=400&&error.status<500&&error.status!==408&&error.status!==429;

export async function deliverMessage({message,call,workspaceId,from,place,chatId,makeChat,build,onStays}:{
  message:Unsent;call:Call;workspaceId:string;
  /** Where the message is kept now. */from:string;/** Where it is kept for a chat (a new chat has an id once made). */place:(chatId:string|undefined)=>string;
  chatId?:string;makeChat:()=>Promise<string>;
  /** The requests for a chat, or why none can be made. */build:(chatId:string)=>Promise<Record<string,unknown>[]|string>;
  onStays?:(chatId:string|undefined)=>void;
}):Promise<{sent:boolean;chatId?:string;runs:Run[]}>{
  let chat=chatId,bodies=message.bodies;const runs:Run[]=[],since=forgetCount();
  const stays=(reason:string|undefined,keep:Record<string,unknown>[]|undefined)=>{
    /* Signed out while it was on its way: the browser keeps nothing of it. */
    if(forgetCount()!==since)return {sent:false,chatId:chat,runs};
    const at=place(chat);if(at!==from)dropUnsent(from,message.key);
    const {bodies:_old,reason:_why,...rest}=message;
    putUnsent(at,{...rest,...(reason?{reason}:{}),...(keep?{bodies:keep}:{})});onStays?.(chat);
    return {sent:false,chatId:chat,runs};
  };
  try{
    chat??=await makeChat();
    if(!bodies){const made=await build(chat);if(typeof made==="string")return stays(made||undefined,undefined);bodies=made;}
    for(const body of bodies){
      try{runs.push(await postRun(call,workspaceId,body));}catch(e){if(!alreadySent(e))throw e;}
    }
    stillSignedIn(since);dropUnsent(from,message.key);return {sent:true,chatId:chat,runs};
  /* A server that did not answer is not the message's reason: it would still be said after it is back. */
  }catch(e){return stays(e instanceof ApiError&&e.status===0?undefined:(e as Error).message,refusedRequest(e)?undefined:bodies);}
}
