/** The performance view's bottom-right meter (rule 85, LATER-2988): opt-in, it shows what this computer's graphics card and
 *  RAM hold right now in one short line, and opens a panel with each worker's numbers and what every workflow used when
 *  it ran here. The same pill and panel as Jobs (one dropdown look), opening upward; numbers are text, never bars. */
import {useEffect,useId,useRef,useState} from "react";
import {Gauge} from "lucide-react";
import {Meta} from "./components";
import "./job-queue.css";

export type UsageRow={id:string;name:string;/** The main number, for example "10.8 of 24 GB". */value:string;/** One quiet line under the name. */detail?:string};
export type UsageSection={title:string;rows:UsageRow[];/** Said when the section has no rows yet (rule 26: no empty table). */empty?:string};

export function UsageMeter({summary,warn=false,sections,note}:{
  /** The trigger's short line, for example "GPU 10.8/24 · RAM 31/64 GB"; "Reading…" until the first answer. */summary:string;
  /** Less than about a sixth of the card or the RAM is free: the line turns amber. */warn?:boolean;
  sections:UsageSection[];/** One quiet line at the end of the panel (what the numbers mean). */note?:string;
}){
  const [open,setOpen]=useState(false),root=useRef<HTMLDivElement>(null),id=useId();
  useEffect(()=>{
    if(!open)return;
    const away=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};
    const key=(event:KeyboardEvent)=>{if(event.key==="Escape")setOpen(false);};
    document.addEventListener("pointerdown",away);document.addEventListener("keydown",key);
    return()=>{document.removeEventListener("pointerdown",away);document.removeEventListener("keydown",key);};
  },[open]);
  return <div className="ds-job-queue ds-usage" ref={root}>
    <button type="button" className="ds-job-queue__trigger" data-warn={warn||undefined} aria-expanded={open} aria-controls={id} aria-haspopup="dialog"
      aria-label={`Performance: ${summary}`} onClick={()=>setOpen(value=>!value)}><Gauge size={14} aria-hidden/><span>{summary}</span></button>
    {open&&<section className="ds-job-queue__panel ds-usage__panel" id={id} role="dialog" aria-label="Performance">
      {sections.map(section=><div key={section.title} className="ds-usage__section">
        <header className="ds-job-queue__head"><div><strong>{section.title}</strong></div></header>
        {section.rows.length?section.rows.map(row=><div key={row.id} className="ds-usage__row">
          <span className="ds-usage__name"><span title={row.name}>{row.name}</span>{row.detail&&<Meta>{row.detail}</Meta>}</span>
          <span className="ds-usage__value">{row.value}</span>
        </div>):<div className="ds-job-queue__empty">{section.empty??"Nothing yet"}</div>}
      </div>)}
      {note&&<p className="ds-usage__note"><Meta>{note}</Meta></p>}
    </section>}
  </div>;
}
