/** Rename in place (rule 84): a name turns into a field where it stands. Enter or leaving the field keeps the new
 *  name, Escape keeps the old one; an empty name is never kept. One component for every inline rename. */
import {useRef,useState,type MouseEvent} from "react";
import "./rename.css";

/** What a rename keeps: the new name, or null when it was cancelled, left empty or unchanged. */
export const keptName=(old:string,typed:string,cancelled:boolean):string|null=>{const next=typed.trim();return !cancelled&&next&&next!==old?next:null;};

/** The field itself, for a component that decides when renaming starts (ListItem's pencil). */
export function RenameInput({value,label,onDone,appearance}:{
  value:string;
  label:string;
  /** Canvas names share the default limit. Layer names remain unrestricted. */
  appearance?:"layer"|"frame";
  onDone:(name:string|null)=>void;
}){
  const className=appearance==="layer"?"ds-layerrow__name cf-layer-rename":
    appearance==="frame"?"ds-wb-frame__name ds-wb-frame__name--edit ds-wb-fixed":"ds-rename";
  /* Enter, Escape or leaving the field ends it once; Enter and Escape do not wait for the field to lose focus. */
  const ended=useRef(false);
  const end=(typed:string,cancelled:boolean)=>{if(ended.current)return;ended.current=true;onDone(keptName(value,typed,cancelled));};
  return <input className={className} aria-label={label} autoFocus defaultValue={value} maxLength={appearance==="layer"?undefined:120}
    onClick={event=>event.stopPropagation()} onPointerDown={event=>event.stopPropagation()} onFocus={event=>event.currentTarget.select()}
    onKeyDown={event=>{event.stopPropagation();if(event.key==="Enter"){event.preventDefault();end(event.currentTarget.value,false);}if(event.key==="Escape"){event.preventDefault();end(event.currentTarget.value,true);}}}
    onBlur={event=>end(event.currentTarget.value,false)}/>;
}

/** A name that a double-click turns into RenameInput (a card's title, an open board's name). */
export function RenameText({value,label,onRename}:{value:string;label:string;onRename:(name:string)=>void}){
  const [editing,setEditing]=useState(false);
  if(editing)return <RenameInput value={value} label={label} onDone={name=>{setEditing(false);if(name)onRename(name);}}/>;
  return <span className="ds-rename-text" title="Double-click to rename" onDoubleClick={(event:MouseEvent)=>{event.preventDefault();event.stopPropagation();setEditing(true);}}>{value}</span>;
}
