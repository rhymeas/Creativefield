/* One line under an input for a wrong value (rule 36): a small amber mark and a plain sentence. */
import type {ReactNode} from "react";
import {AlertCircle} from "lucide-react";
import "./field-note.css";

export function FieldNote({children,id}:{children:ReactNode;id?:string}){
  return <span className="ds-fieldnote" role="alert" id={id}><AlertCircle size={12} aria-hidden/><span>{children}</span></span>;
}
