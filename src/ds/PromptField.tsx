/* PromptField (rules 24, 25): the one field for words a model reads. It grows to a few lines, then offers the larger
   editor. A right-click opens its own text menu (Cut, Copy, Paste, Select all): the canvas and the desktop app have
   no browser menu over it. The larger editor holds the writing aids: help writing (the screen's one prompt writer,
   given through PromptHelp) and the prompt templates (written from the wired pictures when the screen gives a filler): the app's own (Character sheet, Location plate) and the
   person's (saved on this computer). */
import {Fragment,createContext,useContext,useEffect,useId,useRef,useState,type MouseEvent as ReactMouseEvent,type ReactNode,type RefObject} from "react";
import {Maximize2,Sparkles} from "lucide-react";
import {Button,ContextMenu,copyText,Dialog,IconButton,Notice,ShimmerText} from "./components";
import {useFitTextarea} from "./useFitTextarea";
import {BUILT_IN_TEMPLATES,deleteTemplate,readTemplates,saveTemplate,type PromptTemplate} from "./prompt-templates";
import "./prompt-field.css";

/** The screen's prompt writer: it returns the rewritten words, or null when it could not (it reports why itself). */
export type PromptHelpWriter=(text:string)=>Promise<string|null>;
/** Fills a picked template in from the pictures wired to this field (template, the field's words before it). */
export type PromptTemplateFiller=(template:string,direction:string)=>Promise<string|null>;
type PromptHelpValue={write:PromptHelpWriter|null;fill:PromptTemplateFiller|null};
const PromptHelpContext=createContext<PromptHelpValue>({write:null,fill:null});
/** Gives every PromptField inside it "Help me write" in the larger editor; with fill (a block with pictures wired in),
 *  a picked template is written from those pictures (user 2026-12-14). A nested PromptHelp keeps the outer writer. */
export function PromptHelp({write,fill,children}:{write?:PromptHelpWriter|null;fill?:PromptTemplateFiller|null;children:ReactNode}){
  const outer=useContext(PromptHelpContext);
  return <PromptHelpContext.Provider value={{write:write===undefined?outer.write:write,fill:fill===undefined?outer.fill:fill}}>{children}</PromptHelpContext.Provider>;
}

/** Replace the field's selection with text the way typing does, so Ctrl+Z takes it back and onChange hears it. */
function typeInto(field:HTMLTextAreaElement,text:string,start=field.selectionStart,end=field.selectionEnd){
  field.focus();
  field.setSelectionRange(start,end);
  if(!document.execCommand("insertText",false,text))field.setRangeText(text,start,end,"end");
}

type MenuItem={id:string;label:string;onSelect:()=>void;shortcut?:string;danger?:boolean};
/** The text menu at the pointer for one field. Cut and Copy appear only while words are selected (rule 26). */
function useTextMenu(field:RefObject<HTMLTextAreaElement>,extra:MenuItem[]=[]){
  const [menu,setMenu]=useState<{x:number;y:number;items:MenuItem[]}|null>(null);
  const [blocked,setBlocked]=useState<"Cut"|"Copy"|"Paste"|null>(null);
  /* Paste, in the order that works: the native paste (the desktop app), then the clipboard API (a browser that
     allows it). A browser that blocks both (the in-app browser pane) says to press Ctrl+V instead of doing nothing. */
  const paste=async(start:number,end:number)=>{
    const now=field.current;if(!now)return;
    now.focus();now.setSelectionRange(start,end);
    if(document.execCommand("paste"))return;
    try{const text=await navigator.clipboard.readText();const area=field.current;if(area&&text)typeInto(area,text,start,end);setBlocked(null);}
    catch{setBlocked("Paste");field.current?.focus();}
  };
  useEffect(()=>{if(!blocked)return;const clear=()=>setBlocked(null);const area=field.current;area?.addEventListener("input",clear);const timer=setTimeout(clear,8000);return()=>{area?.removeEventListener("input",clear);clearTimeout(timer);};},[blocked,field]);
  const open=(event:ReactMouseEvent<HTMLTextAreaElement>)=>{
    const area=event.currentTarget;if(area.disabled)return;
    event.preventDefault();event.stopPropagation();
    const start=area.selectionStart,end=area.selectionEnd,picked=area.value.slice(start,end);
    const items:MenuItem[]=[];
    if(picked){
      const original=area.value;
      const copy=async(action:"Cut"|"Copy")=>{
        const ok=await copyText(picked,area.parentElement);
        // A permission prompt may outlive this selection or the field itself.
        if(field.current!==area||area.value!==original)return;
        setBlocked(ok?null:action);
        if(ok&&action==="Cut"&&!area.readOnly&&!area.disabled)typeInto(area,"",start,end);
        else area.focus();
      };
      items.push({id:"cut",label:"Cut",shortcut:"Ctrl+X",onSelect:()=>void copy("Cut")});
      items.push({id:"copy",label:"Copy",shortcut:"Ctrl+C",onSelect:()=>void copy("Copy")});
    }
    items.push({id:"paste",label:"Paste",shortcut:"Ctrl+V",onSelect:()=>void paste(start,end)});
    if(area.value)items.push({id:"all",label:"Select all",shortcut:"Ctrl+A",onSelect:()=>{const now=field.current;if(now){now.focus();now.select();}}});
    setMenu({x:event.clientX,y:event.clientY,items:[...items,...extra]});
  };
  const shown=<>
    {menu&&<ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={()=>setMenu(null)}/>}
    {blocked&&<Notice priority={10} title={blocked+" from the menu is blocked here"}>
      {blocked==="Paste"?"This browser does not let pages read the clipboard. Press Ctrl+V to paste.":blocked==="Cut"?"Press Ctrl+X to cut.":"Press Ctrl+C to copy."}
    </Notice>}
  </>;
  return {open,shown};
}

/** The larger editor's writing aids: Templates (pick, save, delete) and Help me write. Writing runs in the field
 *  (busy, put): the field shimmers until the words arrive, even if the editor was closed meanwhile. */
function WritingAids({field,value,busy,put}:{field:RefObject<HTMLTextAreaElement>;value:string;busy:boolean;put:(job:()=>Promise<string|null>)=>Promise<void>}){
  const {write,fill}=useContext(PromptHelpContext);
  const [templates,setTemplates]=useState<PromptTemplate[]>(readTemplates);
  const [menu,setMenu]=useState<{x:number;y:number}|null>(null);
  const saved=templates.find(template=>template.text===value.trim());
  const help=()=>{const text=value.trim();if(write&&text&&!busy)void put(()=>write(text));};
  const builtIn=BUILT_IN_TEMPLATES.some(template=>template.text===value.trim());
  /* A picked template replaces the field's words (Ctrl+Z brings them back): appended, three picks made one 12,000-character
     prompt (user 2026-12-14). With pictures wired in, it is then written from them; the words before it steer that. */
  const pick=(text:string)=>{
    const area=field.current;if(!area||busy)return;
    const before=value.trim(),direction=before&&before!==text&&!BUILT_IN_TEMPLATES.some(t=>t.text===before)&&before.length<=1500?before:"";
    typeInto(area,text,0,area.value.length);
    if(fill)void put(()=>fill(text,direction));
  };
  const items:MenuItem[]=[
    ...BUILT_IN_TEMPLATES.map(template=>({id:template.id,label:template.name,onSelect:()=>pick(template.text)})),
    ...templates.map(template=>({id:template.id,label:template.name,onSelect:()=>pick(template.text)})),
    ...(saved?[{id:"delete",label:"Delete this template",danger:true,onSelect:()=>setTemplates(deleteTemplate(saved.id))}]
      :value.trim()&&!builtIn?[{id:"save",label:"Save as template",onSelect:()=>setTemplates(saveTemplate(value))}]:[]),
  ];
  return <div className="ds-prompt__aids">
    {items.length>0&&<Button variant="secondary" disabled={busy} onClick={event=>{const r=event.currentTarget.getBoundingClientRect();setMenu({x:r.left,y:r.bottom+6});}}>Templates</Button>}
    {write&&<Button variant="ghost" disabled={busy||!value.trim()} onClick={()=>void help()}><Sparkles size={14}/>{busy?<ShimmerText>Writing</ShimmerText>:"Help me write"}</Button>}
    {menu&&<ContextMenu x={menu.x} y={menu.y} items={items} onClose={()=>setMenu(null)}/>}
  </div>;
}

export function PromptField({
  label,
  value,
  onChange,
  placeholder,
  tools,
  compact,
  labelOutside,
  tokens,
  textareaRef,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  tools?: ReactNode;
  compact?: boolean;
  labelOutside?: boolean;
  /** Exact prompt mentions rendered as quiet accent tokens without changing the textarea value. */
  tokens?: readonly string[];
  /** Lets a nearby reference tile insert a mention at the person's current caret. */
  textareaRef?: RefObject<HTMLTextAreaElement>;
  disabled?: boolean;
}) {
  const id = useId();
  const ownArea = useRef<HTMLTextAreaElement>(null),area=textareaRef??ownArea,highlight=useRef<HTMLDivElement>(null),modalArea=useRef<HTMLTextAreaElement>(null);
  const hasTokens=!!tokens?.length;
  const [overflow, setOverflow] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => { if (disabled) setExpanded(false); }, [disabled]);
  /* Ctrl+Enter in the larger editor sends as in the field: keys do not leave a dialog, so it closes and the field
     itself passes the press to whatever it stands in (a canvas block, Image studio's form). */
  const sending = useRef(false);
  useEffect(() => {
    if (expanded || !sending.current) return;
    sending.current = false;
    area.current?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
  }, [expanded, area]);
  // Grow with the text up to --prompt-max-lines, then scroll and offer the modal (useFitTextarea.ts).
  useFitTextarea(area, highlight, setOverflow, [value, area, hasTokens]);
  const fieldMenu=useTextMenu(area,[{id:"editor",label:"Templates and writing help",onSelect:()=>setExpanded(true)}]);
  const modalMenu=useTextMenu(modalArea);
  /* Help me write and a template written from pictures: the field shimmers and holds still until the words arrive. */
  const [writing,setWriting]=useState(false);
  const put=async(job:()=>Promise<string|null>)=>{
    setWriting(true);
    try{const next=await job();if(!next)return;const now=modalArea.current??area.current;if(now&&!now.disabled){now.readOnly=false;typeInto(now,next,0,now.value.length);}else onChange(next);} /* a read-only field ignores the typing: release it first */
    finally{setWriting(false);}
  };
  return (
    <div className={[ "ds-prompt", compact && "ds-prompt--compact", labelOutside && "ds-prompt--label-outside"].filter(Boolean).join(" ")}>
      <div className="ds-prompt__head">
        <label className="ds-prompt__label" htmlFor={id}>
          {label}
        </label>
        {overflow && (
          <IconButton disabled={disabled} label={`Open ${label} in a larger editor`} onClick={() => setExpanded(true)}>
            <Maximize2 size={14} />
          </IconButton>
        )}
      </div>
      <div className={["ds-prompt__editor",hasTokens&&"ds-prompt__editor--tokens",writing&&"ds-prompt__editor--writing"].filter(Boolean).join(" ")} aria-busy={writing||undefined}>
        {tokens?.length?<div ref={highlight} className="ds-prompt__highlight" aria-hidden="true">{promptTokenParts(value,tokens)}{value.endsWith("\n")?"​":null}</div>:null}
        <textarea disabled={disabled} readOnly={writing} ref={area} id={id} rows={1} value={value} placeholder={placeholder} onContextMenu={fieldMenu.open} onScroll={event=>{if(highlight.current)highlight.current.scrollTop=event.currentTarget.scrollTop;}} onChange={(e) => { if (!disabled) onChange(e.target.value); }} />
      </div>
      {tools && <div className="ds-prompt__tools">{tools}</div>}
      {fieldMenu.shown}
      <Dialog open={expanded && !disabled} title={label} onClose={() => setExpanded(false)}
        footer={<><WritingAids field={modalArea} value={value} busy={writing} put={put}/><Button variant="primary" onClick={() => setExpanded(false)}>Done</Button></>}>
        <div className={writing?"ds-prompt__writing ds-prompt__writing--on":"ds-prompt__writing"} aria-busy={writing||undefined}>
        <textarea ref={modalArea} onKeyDown={event=>{if(event.key==="Enter"&&(event.ctrlKey||event.metaKey)&&!writing){event.preventDefault();sending.current=true;setExpanded(false);}}} disabled={disabled} readOnly={writing} className="ds-prompt__modal" autoFocus value={value} placeholder={placeholder} onContextMenu={modalMenu.open} onChange={(e) => { if (!disabled) onChange(e.target.value); }} aria-label={label} />
        </div>
        {modalMenu.shown}
      </Dialog>
    </div>
  );
}

function promptTokenParts(value:string,tokens:readonly string[]):ReactNode[] {
  const choices=[...new Set(tokens.filter(Boolean))].sort((a,b)=>b.length-a.length);
  if(!choices.length)return [value];
  const escaped=choices.map(token=>token.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"));
  const matcher=new RegExp(`(${escaped.join("|")})`,"gi"),canonical=new Map(choices.map(token=>[token.toLowerCase(),token]));
  return value.split(matcher).map((part,index)=>canonical.has(part.toLowerCase())?<mark key={`${index}:${part}`}>{part}</mark>:<Fragment key={`${index}:${part}`}>{part}</Fragment>);
}
