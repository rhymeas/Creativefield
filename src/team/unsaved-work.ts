/** Work that signing out, or closing this tab, would lose. Whoever holds typed or unsaved work registers it while it is
 *  on screen; what is already kept in the browser is found by its key (simple/unsent.ts). */
import {acceptsWork,heldInMemory,keptKeys} from "./simple/unsent";

export type Held={/** Not saved or not sent yet. */pending:()=>boolean;/** Tries to save; never sends a message or starts a run. */save?:()=>Promise<unknown>;/** A reload or close would lose it. */onlyHere:()=>boolean};
const held=new Set<Held>();
export function holdUnsaved(work:Held){held.add(work);return()=>{held.delete(work);};}

/** Typed words are saved nowhere: they are only here once another tab has signed out. */
export const typedWords=(words:()=>string):Held=>({pending:()=>!!words().trim(),onlyHere:()=>!!words().trim()&&!acceptsWork()});

/** Saves what can be saved, then says whether everything of this person is safe: false means ask before signing out. */
export async function saveAll(userId:string):Promise<boolean>{
  await Promise.allSettled([...held].map(work=>work.save?.()));
  return ![...held].some(work=>work.pending())&&!keptKeys(`cf.unsent.${userId}`).length&&!keptKeys(`cf.unsent.board.${userId}`).length;
}
export const onlyHere=()=>heldInMemory()||[...held].some(work=>work.onlyHere());
