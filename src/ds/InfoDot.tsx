import {useState,type ReactNode} from "react";
import {Info} from "lucide-react";
import {Dialog,IconButton} from "./components";
import {Tooltip} from "./hover-tag";

/* InfoDot: a small "i" on a picture or clip. Hovering shows what it is (name, type) over it, so the grid stays quiet;
   pressing opens its details in the narrow details dialog: `details` (the screen's full info column, media-info.tsx),
   else the same short lines. No Close button: the dialog's X, Escape or a click outside close it (user 2026-12-07).
   The parent must be position: relative. */
export function InfoDot({children,details,title="Details"}:{children:ReactNode;
  /** What pressing it shows; read only while the dialog is open. */details?:ReactNode;
  /** The dialog's title, for example the file's name. */title?:string}){
  const [open,setOpen]=useState(false);
  return <><Tooltip className="ds-media-info" content={children}><IconButton label="Details" onClick={()=>setOpen(true)}><Info size={14}/></IconButton></Tooltip>
    <Dialog open={open} title={title} className="ds-dialog--compact" onClose={()=>setOpen(false)}>{open&&(details??children)}</Dialog></>;
}
