/* The parts of a settings dialog (README rule 28): a section list beside the chosen section (on a phone: the list,
 * then the section as its own page), grouped cards with hairlines between rows, and the row itself. */
import type {ReactNode} from "react";
import {ChevronRight} from "lucide-react";
import {useBackClose} from "./back-close";
import {Meta} from "./components";
import "./settings.css";

/* DataRow: one record or setting. `description` explains it under the title and stays visible (`meta` is a fact that
   shows on hover). Actions stand on the right; a row that opens something (`onOpen`) or links away (`href`) is
   pressable as a whole and ends in a chevron. */
export function DataRow({title,meta,description,icon,status,actions,onOpen,href,external,download,disabled}:{
  title:ReactNode;meta?:ReactNode;description?:ReactNode;icon?:ReactNode;status?:ReactNode;actions?:ReactNode;
  onOpen?:()=>void;href?:string;/** Another site: opens in a new tab. */external?:boolean;download?:boolean;disabled?:boolean;
}){
  const body=<>
    {icon&&<span className="ds-datarow__icon" aria-hidden>{icon}</span>}
    <span className="ds-datarow__copy">
      <span className="ds-datarow__title">{title}</span>
      {description&&<span className="ds-datarow__text">{description}</span>}
      {meta}
    </span>
    {/* A state and its button stay together: on a phone's card they stack beside the words. */}
    {status&&actions?<span className="ds-datarow__end">{status}<span className="ds-datarow__actions">{actions}</span></span>
      :<>{status}{actions&&<span className="ds-datarow__actions">{actions}</span>}</>}
    {(onOpen||href)&&<ChevronRight className="ds-datarow__chevron" size={16} aria-hidden/>}
  </>;
  if(href)return <a className="ds-datarow ds-datarow--open" href={href} download={download} {...(external?{target:"_blank",rel:"noreferrer"}:{})}>{body}</a>;
  if(onOpen)return <button type="button" className="ds-datarow ds-datarow--open" disabled={disabled} onClick={onOpen}>{body}</button>;
  return <div className="ds-datarow">{body}</div>;
}

/* SettingsGroup: related rows share one card. A quiet label above, an optional quiet `note` below. Without a row there
   is no card. */
export function SettingsGroup({label,note,children}:{label?:string;note?:ReactNode;children:ReactNode}){
  return <section className="ds-setgroup" aria-label={label}>
    {label&&<div className="ds-setgroup__head"><Meta>{label}</Meta></div>}
    <div className="ds-setgroup__card">{children}</div>
    {note&&<p className="ds-setgroup__note">{note}</p>}
  </section>;
}

/* SettingsPanes: the sections of a settings dialog. Both panes are always drawn; the phone stylesheet shows one.
   `page` says a section was chosen, which on a phone opens it; the back gesture then returns to the list. */
export function SettingsPanes<T extends string>({label,sections,current,page,onSelect,onBack,foot,children}:{
  label:string;sections:readonly {id:T;label:string}[];current:T;page:boolean;onSelect:(id:T)=>void;onBack:()=>void;
  /** Stands quietly at the end of the list (the app's version). */foot?:ReactNode;children:ReactNode;
}){
  useBackClose(onBack,page);
  return <div className="ds-setpanes" data-page={page||undefined}>
    <nav className="ds-setpanes__nav" aria-label={label}>
      {sections.map(section=><button key={section.id} type="button" className="ds-setpanes__item" aria-current={section.id===current?"page":undefined} onClick={()=>onSelect(section.id)}>
        {section.label}<ChevronRight className="ds-setpanes__chevron" size={18} aria-hidden/>
      </button>)}
      {foot&&<div className="ds-setpanes__foot">{foot}</div>}
    </nav>
    <div className="ds-setpanes__content" key={current}>{children}</div>
  </div>;
}
