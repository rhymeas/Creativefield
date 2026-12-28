/** Chat messages that did not go out: each keeps its words and pictures as the person's message, through a reload
 *  too, until it is sent or removed. Every composed message has its own send key, so several can stand in one chat.
 *  When the browser's storage is full or closed they are kept for this visit; nothing is dropped. */
import {useCallback,useEffect,useState} from "react";
import {storedOwner,type Asset} from "../api";
import type {ReferenceNotes} from "../intent/references";
import type {RunSettings} from "../intent/plan";
import type {IntentTarget} from "../intent/router";

export type Unsent={words:string;target:Exclude<IntentTarget,"unknown">;pictures:Pick<Asset,"id"|"name"|"media_type"|"content_type">[];notes:ReferenceNotes;
  /** The send key: sent again it never makes a second run. */key:string;model?:string;/** The chips the person changed. */settings?:RunSettings;/** The technical words, when something threw. */reason?:string;
  /** The requests as they were first sent (seed and all): a retry after a lost answer sends exactly these. */bodies?:Record<string,unknown>[]};

const PREFIX="cf.unsent.";
/** One per person and chat, and one for a project's new chat: the next person in this browser never reads it. */
export const unsentKey=(userId:string,workspaceId:string,projectId:string|undefined,threadId:string|undefined)=>`${PREFIX}${userId}.${workspaceId}.${threadId??`new.${projectId??""}`}`;

/** Another person signed in to this browser in another tab: nothing goes in under the name of the one before. */
export const ownersKey=(key:string)=>{const owner=storedOwner()?.id;return !owner||!key.startsWith(PREFIX)||[PREFIX,`${PREFIX}board.`].some(start=>key.startsWith(`${start}${owner}.`));};
/** What the storage would not take, for this visit. */
const memory=new Map<string,unknown>();
export function readKept<T>(key:string):T|null{
  if(memory.has(key))return memory.get(key) as T;
  try{return JSON.parse(localStorage.getItem(key)??"null") as T|null;}catch{return null;}
}
export function storeKept(key:string,value:unknown){
  /* Somebody signed out, in this tab or another, and this tab has not been answered since: it takes things out of the
     browser but puts nothing in. What it still holds stays for this visit. */
  if(value!=null&&(forgetCount()!==joined||!ownersKey(key))){memory.set(key,value);return;}
  try{if(value==null)localStorage.removeItem(key);else localStorage.setItem(key,JSON.stringify(value));memory.delete(key);}
  catch{if(value==null)memory.delete(key);else memory.set(key,value);}
}

/** Every kept entry under this key: the key itself and its `.suffix` ones. */
export function keptKeys(prefix:string):string[]{
  const keys=new Set(memory.keys());
  try{for(let index=0;index<localStorage.length;index++){const key=localStorage.key(index);if(key)keys.add(key);}}catch{/* storage may be unavailable */}
  return [...keys].filter(key=>key===prefix||key.startsWith(`${prefix}.`));
}

/* In the browser, so every tab sees it. Outside PREFIX: signing out must not remove it. */
const SIGNED_OUT="cf.signed-out";
/** This tab's own count, for a browser that stores nothing. */
let forgotten=0;
/** Grows at every sign-out, in whichever tab: whoever was open before it keeps nothing more in the browser. */
export function forgetCount():number{
  try{return Math.max(forgotten,Number(localStorage.getItem(SIGNED_OUT))||0);}catch{return forgotten;}
}
/** The count this tab is signed in under: the one it was loaded with, or of its last answered request. */
let joined=forgetCount();
/** The server answered for the person on screen a request sent at count `since`: this tab may keep things again. A
 *  request from before the last sign-out says nothing. */
export function stillSignedIn(since:number){if(since===forgetCount())joined=since;}
/** False once another tab signed out and this one has not been answered since: it puts nothing in the browser. */
export const acceptsWork=()=>forgetCount()===joined;
/** Something (or this key) the browser would not take: it lasts only as long as this tab. */
export const heldInMemory=(key?:string)=>key===undefined?memory.size>0:memory.has(key);

/** Signing out leaves no message or unsaved board behind in the browser. */
export function forgetUnsent(){
  forgotten=forgetCount()+1;memory.clear();
  try{localStorage.setItem(SIGNED_OUT,String(forgotten));}catch{/* this tab still counts */}
  try{for(let index=localStorage.length-1;index>=0;index--){const key=localStorage.key(index);if(key?.startsWith(PREFIX))localStorage.removeItem(key);}}catch{/* storage may be unavailable */}
}

/** A chat's unsent messages, oldest first. */
export function readUnsent(key:string):Unsent[]{
  const found=readKept<Unsent[]>(key);return Array.isArray(found)?found.filter(item=>item?.words&&item.key):[];
}
/** Keeps one message: in its old place when it was here already, else after the others. */
export function putUnsent(at:string,message:Unsent){
  const list=readUnsent(at),known=list.some(item=>item.key===message.key);
  storeKept(at,known?list.map(item=>item.key===message.key?message:item):[...list,message]);
}
/** Takes this one message out, and no other. */
export function dropUnsent(at:string,key:string){
  const list=readUnsent(at).filter(item=>item.key!==key);storeKept(at,list.length?list:null);
}

/** The open chat's unsent messages; `keep` and `drop` work on this chat or on the one just made. */
export function useUnsent(key:string){
  const [,setChanged]=useState(0);
  const changed=useCallback(()=>setChanged(n=>n+1),[]);
  useEffect(changed,[key,changed]);
  const keep=useCallback((message:Unsent,at=key)=>{putUnsent(at,message);changed();},[key,changed]);
  const drop=useCallback((messageKey:string,at=key)=>{dropUnsent(at,messageKey);changed();},[key,changed]);
  return {unsent:readUnsent(key),keep,drop};
}
