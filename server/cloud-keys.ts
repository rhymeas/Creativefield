/* A visitor's own Comfy Cloud key. The key lives in that person's browser; every request from it
   carries the key in one header, and the server keeps it in memory only, for the workspace it came
   with, so runs that are still working can poll and download. Nothing here writes it to the
   database, a file or a log, and a restart forgets it until the browser's next request. The key
   from the environment (COMFY_CLOUD_API_KEY) stays the fallback for a server with its own key. */

import {HttpError} from "./auth";
import {comfyCloudKey} from "./config";

/** The header a browser sends its own key in. */
export const CLOUD_KEY_HEADER = "x-comfy-cloud-key";

/** Who entered that key. A browser another person used before never hands theirs to this one's workspace. */
export const CLOUD_KEY_OWNER_HEADER = "x-comfy-cloud-key-owner";

/** `used`: when the person's browser last sent it. The server's own checks and runs do not count, or it would never expire.
 *  `reads` grows with each use here: a run that starts while the keys are being swept keeps its key. */
/** `ended`: its owner signed out. Work already going still reads it; nothing new may start on it. */
type Credential = {readonly key:string; readonly owner?:string; used:number; reads:number; ended?:boolean};
const browserKeys = new Map<string, Credential>();

/** A key as Comfy hands it out: one token, no spaces, of a sane length. */
export function plausibleCloudKey(value: unknown): value is string {
  return typeof value === "string" && value.length >= 12 && value.length <= 512 && !/\s/.test(value);
}

/* One current key per workspace, for new work. A key that another person's replaced, or that an earlier person's browser
   hands back, is held beside it by owner and only finishes work accepted on it. */
const earlierKeys = new Map<string, Map<string, Credential>>();
function keepEarlier(workspaceId:string,entry:Credential){
  const held=earlierKeys.get(workspaceId)??new Map<string,Credential>();
  earlierKeys.set(workspaceId,held.set(entry.owner!,entry));
}

export function rememberBrowserCloudKey(workspaceId: string, key: string, owner?: string) {
  const old=browserKeys.get(workspaceId);
  if(old?.key===key&&(!owner||old.owner===owner)){old.used=Date.now();old.ended=false;}
  else{
    if(old&&!old.ended&&old.owner&&owner&&old.owner!==owner)keepEarlier(workspaceId,old);
    browserKeys.set(workspaceId,{key,owner,used:Date.now(),reads:0});
  }
  if(owner)earlierKeys.get(workspaceId)?.delete(owner);
}
/** A browser hands its key back (after a restart, or a sign-in). It never takes the place of another person's key. */
export function handBackCloudKey(workspaceId:string,key:string,owner:string){
  const held=browserKeys.get(workspaceId);
  if(!held||held.owner===owner)rememberBrowserCloudKey(workspaceId,key,owner);
  else keepEarlier(workspaceId,{key,owner,used:Date.now(),reads:0});
}
/** The browser sent its key again: true when it is already held here and its owner is signed in. */
export function browserKeySeen(workspaceId:string,key:string,owner?:string){
  const held=[browserKeys.get(workspaceId),...earlierKeys.get(workspaceId)?.values()??[]].find(entry=>entry?.key===key&&(!owner||entry.owner===owner));
  if(!held||held.ended)return false;
  held.used=Date.now();
  /* The key in front went (its owner signed out of Comfy): this one takes its place. */
  if(!browserKeys.has(workspaceId)){browserKeys.set(workspaceId,held);earlierKeys.get(workspaceId)?.delete(held.owner!);}
  return true;
}
/** True when a request may hand this key to the workspace: none is held, its owner brings the ended one back, or the key
 *  in front is another person's. */
export function awaitsCloudKey(workspaceId:string,key:string,owner:unknown){
  const held=browserKeys.get(workspaceId);
  if(!held)return true;
  if(!held.owner||held.owner===owner)return !!held.ended&&held.key===key&&held.owner===owner;
  return typeof owner==="string"&&earlierKeys.get(workspaceId)?.get(owner)?.key!==key;
}
/** True while the held key only finishes work: new runs, films, Router runs and imports refuse it. */
export function cloudKeyEnded(workspaceId:string|undefined){return !!(workspaceId&&browserKeys.get(workspaceId)?.ended);}
/** How often each person signed out since this server started. A request that was under way at a sign-out reads another
 *  number than the one it began with, and stores no key. */
const signOuts=new Map<string,number>();
export const signOutsOf=(owner:string)=>signOuts.get(owner)??0;
/** `busy` names what has work going: "workspace/owner", or the workspace alone for work from before owners. */
type Busy=(ids:string[])=>Promise<Set<string>>;
const isBusy=(active:Set<string>,id:string,owner?:string)=>active.has(id)||!!owner&&active.has(`${id}/${owner}`);
/** Signing out ends this person's keys. A key with work still going stays for that work until the next sweep after it;
 *  their next request brings it back. A check that cannot be made never keeps a key. */
export async function forgetKeysOf(owner:string,busy:Busy){
  signOuts.set(owner,signOutsOf(owner)+1);
  for(const held of earlierKeys.values())held.delete(owner);
  const held=[...browserKeys].filter(([,entry])=>entry.owner===owner);
  if(!held.length)return;
  const reads=held.map(([,entry])=>{entry.used=0;entry.ended=true;return entry.reads;});
  const active=await busy(held.map(([id])=>id)).catch(()=>undefined);
  for(const [at,[id,entry]] of held.entries())if(browserKeys.get(id)===entry&&entry.ended&&(!active||!isBusy(active,id,owner)&&entry.reads===reads[at]))browserKeys.delete(id);
}
export function forgetBrowserCloudKey(workspaceId: string) { browserKeys.delete(workspaceId); earlierKeys.delete(workspaceId); }
/** "Sign out of Comfy": only the key of the person who asked leaves; everybody else's stays. */
export function forgetCloudKeyOf(workspaceId:string,owner:string){
  earlierKeys.get(workspaceId)?.delete(owner);
  const current=browserKeys.get(workspaceId);
  if(current&&(!current.owner||current.owner===owner))browserKeys.delete(workspaceId);
}
/* Whose key a run was accepted on (runs.cloud_key_owner, storyboard_renders.cloud_key_owner): the id of the person who
   entered it, or SERVER_KEY_OWNER. Never the key or anything made from it. Every later send, poll or next step asks with that
   owner and gets that key or none. No owner (a row from before, or a request that is not a run) asks for the current key. */
export const SERVER_KEY_OWNER = "server";
export type KeyOwner = string | null | undefined;
const serverKey=()=>{try{return !guestsOnly()&&comfyCloudKey()||undefined;}catch{return undefined;}};
/* Whose key a person's new work goes out on. Their own held key always comes first. Only somebody without one (a member
   beside the admin who entered it) gets the key in front. */
type Keys={current?:{owner?:string;ended?:boolean};others:Set<string>;server:boolean};
const keysNow=(workspaceId:string):Keys=>{
  const current=browserKeys.get(workspaceId);
  return {current:current&&{owner:current.owner,ended:current.ended},others:new Set(earlierKeys.get(workspaceId)?.keys()),server:!current&&!!serverKey()};
};
function pick({current,others,server}:Keys,userId:string):string|null{
  if(others.has(userId))return userId;
  if(current&&!current.ended)return current.owner??null;
  if(server)return SERVER_KEY_OWNER;
  throw new HttpError(422,current?.ended?CLOUD_GUEST_KEY_REASON:missingCloudKeyReason());
}
export const takeKeyOwner=(workspaceId:string,userId:string)=>pick(keysNow(workspaceId),userId);
/** Asked again at the insert: the key checked before must still be the one this person gets. */
export function stillAccepted(workspaceId:string,userId:string,owner:string|null):string|null{
  if(takeKeyOwner(workspaceId,userId)!==owner)throw new HttpError(422,missingCloudKeyReason());
  return owner;
}
/** For a run prepared before its person is known: the keys as checked now, answered per person at the insert.
 *  Refused at once when there is no key for anybody. */
export type KeyCheck=(userId:string)=>string|null;
export function checkKeys(workspaceId:string):KeyCheck{
  const keys=keysNow(workspaceId);
  if(!(keys.current&&!keys.current.ended)&&!keys.others.size&&!keys.server)pick(keys,"");
  return userId=>pick(keys,userId);
}
/** Whose key a queued row from before owners may go out on: its author's and nobody else's. With no browser key at all,
 *  a server with its own key keeps sending as it did. */
export function ownerOfUnmarked(workspaceId:string,createdBy:string):string{
  return !browserCredential(workspaceId,createdBy)&&!browserKeys.has(workspaceId)&&serverKey()?SERVER_KEY_OWNER:createdBy;
}
/* The owner taken at the check travels beside the prepared run, never inside it: nothing stores or hashes it from there. */
const checkedKeys=new WeakMap<object,KeyCheck>();
export function keepKeyCheck<T extends object>(prepared:T,check:KeyCheck):T{checkedKeys.set(prepared,check);return prepared;}
export const keyCheckOf=(prepared:object)=>checkedKeys.get(prepared);
/** A new credential object on replacement lets SDK clients share the exact same lifetime. */
export function browserCredential(workspaceId:string|undefined,owner?:KeyOwner){
  if(!workspaceId)return undefined;
  const current=browserKeys.get(workspaceId),entry=!owner||current?.owner===owner?current:earlierKeys.get(workspaceId)?.get(owner);
  if(!entry)return undefined;
  entry.reads++;
  return entry;
}
export function browserCloudKey(workspaceId: string | undefined,owner?:KeyOwner): string | undefined {
  return browserCredential(workspaceId,owner)?.key;
}

/** Linked members keep their workspace indefinitely. Only the idle, browser-restorable key expires. A key held beside
 *  the current one goes as soon as its owner has no work left. */
export async function forgetIdleKeys(before:number,busy:Busy){
  const candidates=[...browserKeys].filter(([,entry])=>entry.used<before).map(([id,entry])=>[id,entry,entry.reads] as const);
  const spare=[...earlierKeys].flatMap(([id,held])=>[...held.values()].map(entry=>[id,entry,entry.reads] as const));
  if(!candidates.length&&!spare.length)return;
  const active=await busy([...new Set([...candidates,...spare].map(([id])=>id))]);
  for(const [id,entry,reads] of candidates){
    if(!isBusy(active,id,entry.owner)&&entry.reads===reads&&browserKeys.get(id)===entry&&entry.used<before)browserKeys.delete(id);
  }
  for(const [id,entry,reads] of spare){
    const held=earlierKeys.get(id);
    if(!isBusy(active,id,entry.owner)&&entry.reads===reads&&held?.get(entry.owner!)===entry)held.delete(entry.owner!);
  }
}

/** A hosted try-out (GUEST_PER_BROWSER=1) never lends the server's own key to a guest. */
export const guestsOnly = () => process.env.GUEST_PER_BROWSER === "1";

/** A Router run that uses the visitor's browser key, not a stored provider credential, is pinned to revision 0 of this id. */
export const BROWSER_KEY_CONNECTION = "00000000-0000-0000-0000-000000000000";

/** On a hosted try-out a signed-in guest's own key also runs Comfy Router models, which bill the same Comfy credits. */
export function guestRouterKey(workspaceId: string | undefined, owner?: KeyOwner): string | undefined {
  return guestsOnly() ? browserCloudKey(workspaceId, owner) : undefined;
}

/** The Router key this person's new run or film may use: their own first, never an ended one. */
export function openRouterKey(workspaceId: string | undefined, userId: string): string | undefined {
  if (!guestsOnly() || !workspaceId) return undefined;
  const own = earlierKeys.get(workspaceId)?.get(userId);
  if (own) { own.reads++; return own.key; }
  return cloudKeyEnded(workspaceId) ? undefined : guestRouterKey(workspaceId);
}

/** The key a workspace's cloud worker uses: the visitor's own, else (not on a hosted try-out) the server's. */
export function cloudKeyFor(workspaceId: string | undefined, owner?: KeyOwner): string | undefined {
  const server = () => guestsOnly() ? undefined : comfyCloudKey();
  if (owner === SERVER_KEY_OWNER) return server();
  return browserCloudKey(workspaceId, owner) ?? (owner ? undefined : server());
}

/** What a person reads when this server has no Comfy Cloud key to send the run with. */
export const CLOUD_KEY_REASON = "Comfy Cloud needs its key on this server. Set COMFY_CLOUD_API_KEY or COMFY_CLOUD_API_KEY_FILE.";

/** What a hosted visitor reads when they have not signed in with their own Comfy Cloud key yet. */
export const CLOUD_GUEST_KEY_REASON = "Sign in with your Comfy API key in this browser to render on Comfy Cloud.";

/** Picks the visitor-facing message on hosted try-outs and the server-admin message everywhere else. */
export function missingCloudKeyReason(): string {
  return guestsOnly() ? CLOUD_GUEST_KEY_REASON : CLOUD_KEY_REASON;
}
