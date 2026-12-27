import {useSyncExternalStore} from "react";

/* The Library shows this project or every project. One value, kept per browser: the switch on the Library screen and,
   on a phone, the project sheet change the same one. */
export type LibraryScope="project"|"all";
const KEY="creativefield.library-scope",listeners=new Set<()=>void>();
let visit:LibraryScope|null=null;
const read=():LibraryScope=>{if(visit)return visit;try{return localStorage.getItem(KEY)==="all"?"all":"project";}catch{return "project";}};
export function chooseLibraryScope(next:LibraryScope){
  try{localStorage.setItem(KEY,next);visit=null;}catch{visit=next;}
  listeners.forEach(listener=>listener());
}
const subscribe=(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};};
export const useLibraryScope=()=>useSyncExternalStore(subscribe,read,read);
