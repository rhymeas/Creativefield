// A field and its note: the field's first control names the note to a screen reader (aria-describedby).
import {useEffect,useId,useRef,type HTMLAttributes} from "react";

export function Described(props:HTMLAttributes<HTMLDivElement>&{"data-need"?:string}){
  const box=useRef<HTMLDivElement>(null),id=useId();
  useEffect(()=>{
    const note=box.current?.querySelector(".ds-fieldnote"),control=box.current?.querySelector("textarea, input:not([type=file]), button");
    if(!note||!control)return;
    note.id||=id;
    control.setAttribute("aria-describedby",note.id);
    return()=>control.removeAttribute("aria-describedby");
  });
  return <div ref={box} {...props}/>;
}
