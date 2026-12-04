import type {ImageAnnotation} from "../../image/annotations";

/** Notes drawn on the free input's reference pictures, by asset id (AnnotationEditor boxes). */
export type ReferenceNotes=Record<string,ImageAnnotation[]>;

/** A new picture joins the list once; with `max` 1 it replaces the one there, past `max` the oldest leaves. Pure. */
export function addReference<T extends {id:string}>(list:readonly T[],item:T,max:number):T[]{
  if(list.some(entry=>entry.id===item.id))return [...list];
  return max<=1?[item]:[...list,item].slice(-max);
}

/** The mention a picture is named by in the words: @Image 1 is the first picture, in the order they were added. */
export const referenceMention=(index:number)=>`@Image ${index+1}`;

const span=(from:number,size:number)=>`${Math.round(from*100)}-${Math.round((from+size)*100)}%`;
/** The notes as plain lines after the words, one per box: which picture, where (from the left and from the top, in
 *  percent of the picture) and what to change there. Every model reads words, so every model gets them. Pure. */
export function notesInstruction(ids:readonly string[],notes:ReferenceNotes):string{
  const lines=ids.flatMap((id,index)=>(notes[id]??[]).map(box=>
    `In ${referenceMention(index)}, the area ${span(box.x,box.w)} from the left and ${span(box.y,box.h)} from the top: ${box.instruction.trim()}`));
  return lines.length?`\nNotes on the pictures:\n${lines.join("\n")}`:"";
}

/** Inserts a mention at the caret (or the end), with a space on each side where the words need one. Pure. */
export function insertMention(text:string,mention:string,caret=text.length):{text:string;caret:number}{
  const at=Math.max(0,Math.min(caret,text.length)),before=text.slice(0,at),after=text.slice(at);
  const lead=before&&!/\s$/.test(before)?" ":"",tail=after&&!/^\s/.test(after)?" ":after?"":" ";
  const next=`${before}${lead}${mention}${tail}${after}`;
  return {text:next,caret:(before+lead+mention+tail).length};
}
