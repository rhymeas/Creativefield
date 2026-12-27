/* ProblemCard: the one look of a problem (rule 36), in three sizes. `page` for a whole screen, `panel` above the
   button it concerns, `tile` in a result's place or on a canvas block. Amber marks only the badge of a failure; a
   thing that is missing or working stays calm. Raw text only behind Details. */
import {useState,type ReactNode} from "react";
import {AlertCircle,Info,X} from "lucide-react";
import {Button,CodeLine,IconButton,SparkleLoader} from "./components";
import {FieldNote} from "./field-note";
import {ProblemDetails} from "./problem-details";
import "./problem-card.css";

export type ProblemTone="failed"|"needs"|"working";
export type ProblemAction={label:string;/** A returned promise keeps the button busy; a rejection shows `failed` under it. */onClick:()=>unknown;/** Logo yellow: only where the button stands in Generate's place. */brand?:boolean;busy?:boolean;/** What the card says when the action itself fails. */failed?:string};
export type ProblemCardProps={
  size?:"page"|"panel"|"tile";tone?:ProblemTone;title?:string;/** One sentence. */text?:ReactNode;action?:ProblemAction;
  /** Buttons a screen already has (a `Notice`'s ways out); new code passes `action`. */actions?:ReactNode;
  /** The technical text: closed until asked, and copyable. */details?:string;onDismiss?:()=>void;dismissLabel?:string;
  /** Tile only: the start picture, dimmed behind. */picture?:string;role?:string;className?:string;
};

export function ProblemCard({size="panel",tone="failed",title,text,action,actions,details,onDismiss,dismissLabel="Dismiss",picture,role,className}:ProblemCardProps){
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[failure,setFailure]=useState<string|null>(null);
  const working=busy||!!action?.busy;
  const run=async()=>{
    if(!action||working)return;
    setFailure(null);setBusy(true);
    try{await action.onClick();}
    catch(cause){setFailure(cause instanceof Error?cause.message:String(cause));}
    finally{setBusy(false);}
  };
  const raw=[details,failure].filter(Boolean).join("\n")||undefined;
  return <div className={["ds-pcard",`ds-pcard--${size}`,`ds-pcard--${tone}`,onDismiss&&"ds-pcard--closable",className].filter(Boolean).join(" ")} role={role??(tone==="failed"?"alert":"status")}>
    {size==="tile"&&picture&&<img className="ds-pcard__picture" src={picture} alt=""/>}
    <span className="ds-pcard__badge" aria-hidden>{tone==="working"?<SparkleLoader size="sm"/>:tone==="needs"?<Info size={16}/>:<AlertCircle size={16}/>}</span>
    <div className="ds-pcard__body">
      {title&&<span className="ds-pcard__title">{title}</span>}
      {text&&<div className="ds-pcard__text" data-lead={title?undefined:true} title={size==="tile"&&typeof text==="string"?text:undefined}>{text}</div>}
      {failure!==null&&<FieldNote>{action?.failed??"That didn't work. Try again."}</FieldNote>}
      {(action||actions||raw)&&<div className="ds-pcard__actions">
        {action&&<Button variant={action.brand?"brand":"secondary"} disabled={working} aria-busy={working} onClick={()=>void run()}>{working&&<SparkleLoader size="sm"/>}{action.label}</Button>}
        {actions}
        {raw&&(size==="tile"
          ?<ProblemDetails title={title??"Details"} details={raw}>{text}</ProblemDetails>
          :<Button variant="ghost" className="ds-pcard__more" aria-expanded={open} onClick={()=>setOpen(value=>!value)}>{open?"Hide details":"Details"}</Button>)}
      </div>}
      {open&&raw&&size!=="tile"&&<CodeLine copyLabel="Copy details">{raw}</CodeLine>}
    </div>
    {onDismiss&&<IconButton className="ds-pcard__close" label={dismissLabel} onClick={onDismiss}><X size={14}/></IconButton>}
  </div>;
}
