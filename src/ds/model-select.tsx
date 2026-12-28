/* ModelSelect: a studio's header and its model choice. The card says what the studio does; the row under it shows
   the chosen model's logo and name, and opens a dropdown right there (never a centred dialog). Arrow keys move through
   the list, Enter picks, Escape or a click outside closes it. Open and close animate; reduced motion turns that off. */
import "./model-select.css";
import {useEffect,useId,useRef,useState,type ReactNode} from "react";
import {ChevronRight} from "lucide-react";
import {ModelCard,StatusText,type OptionStatus} from "./components";

export type ModelSelectOption={value:string;label:string;note?:string;/** The model's logo (`ModelMark`). */icon?:ReactNode;status?:OptionStatus;/** Why it cannot be used. */detail?:ReactNode;disabled?:boolean};
const STATUS:Record<OptionStatus,string>={ready:"Ready",missing:"Not installed",incompatible:"Needs update",offline:"Offline",checking:"Checking"};

export function ModelSelect({title,subtitle,image,video,label="Model",value,options,onChange,disabled=false,footer,action}:{
  /** What the studio does, in the card ("Picture to video"). */title:string;subtitle:string;image?:string;video?:string;
  label?:string;value:string;options:ModelSelectOption[];onChange:(value:string)=>void;disabled?:boolean;
  /** Extra actions at the end of the list (Load more). */footer?:ReactNode;
  /** One small icon action of this panel, in the card's top right corner. */action?:ReactNode;
}){
  const [open,setOpen]=useState(false),root=useRef<HTMLDivElement>(null),list=useId();
  const chosen=options.find(option=>option.value===value);
  const canOpen=!disabled&&options.length>1;
  useEffect(()=>{if(!canOpen)setOpen(false);},[canOpen]);
  useEffect(()=>{
    if(!open)return;
    const away=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};
    document.addEventListener("pointerdown",away);
    /* The chosen model gets focus, so arrow keys start from it. */
    root.current?.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"],[role="option"]:not(:disabled)')?.focus({preventScroll:true});
    return ()=>document.removeEventListener("pointerdown",away);
  },[open]);
  const close=()=>{setOpen(false);root.current?.querySelector<HTMLButtonElement>(".ds-modelrow")?.focus();};
  function keys(event:React.KeyboardEvent){
    if(event.key==="Escape"){event.preventDefault();event.stopPropagation();close();return;}
    if(event.key!=="ArrowDown"&&event.key!=="ArrowUp")return;
    event.preventDefault();
    const items=[...root.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)')??[]],at=items.indexOf(document.activeElement as HTMLButtonElement);
    items[(at+(event.key==="ArrowDown"?1:-1)+items.length)%items.length]?.focus();
  }
  return <div className="ds-modelselect" ref={root} data-open={open||undefined}>
    <ModelCard title={title} subtitle={subtitle} image={image} video={video}/>
    {action&&<span className="ds-modelselect__action">{action}</span>}
    <button type="button" className="ds-modelrow" disabled={!canOpen} aria-haspopup="listbox" aria-expanded={open} aria-controls={open?list:undefined} onClick={()=>setOpen(o=>!o)}>
      <span className="ds-modelrow__logo" aria-hidden>{chosen?.icon}</span>
      <span className="ds-modelrow__copy"><span className="ds-modelrow__label">{label}</span><span className="ds-modelrow__name">{chosen?.label??"Choose a model"}</span></span>
      {canOpen&&<ChevronRight className="ds-modelrow__chev" size={18} aria-hidden/>}
    </button>
    {open&&<div className="ds-modelmenu" id={list} role="listbox" aria-label={label} onKeyDown={keys}>
      {options.map(option=><button key={option.value} type="button" role="option" aria-selected={option.value===value} className="ds-modelmenu__item" disabled={option.disabled}
        onClick={()=>{onChange(option.value);close();}}>
        <span className="ds-modelrow__logo ds-modelrow__logo--sm" aria-hidden>{option.icon}</span>
        <span className="ds-modelrow__copy"><span className="ds-modelmenu__name">{option.label}</span>{(option.note||option.detail)&&<span className="ds-modelrow__label">{option.detail??option.note}</span>}</span>
        {option.status&&option.status!=="ready"&&<StatusText tone={option.status==="checking"?"active":"warn"}>{STATUS[option.status]}</StatusText>}
      </button>)}
      {footer&&<div className="ds-modelmenu__footer">{footer}</div>}
    </div>}
  </div>;
}
