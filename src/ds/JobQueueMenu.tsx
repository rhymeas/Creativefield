import {useCallback,useEffect,useId,useLayoutEffect,useRef,useState} from "react";
import {AlertCircle,ArrowUpRight,Check,X} from "lucide-react";
import {Button,IconButton,Notice,SparkleLoader} from "./components";
import {useProblemTray} from "./problem-bar";
import "./job-queue.css";

export type JobQueueItem={id:string;title:string;status:string;progress?:number;/** What the job makes, for example the start of its prompt. */detail?:string;/** Preparation rows have no run to open yet. */selectable?:boolean;/** The job can be stopped from the menu. */cancellable?:boolean;
  /** The picture the job starts from, as a URL. */picture?:string};

/** The Jobs ring: how far a job is, or a sparkle while that is unknown. With `spin` it turns in the logo yellow:
 *  work is running in that place (a chat in the Simple sidebar, rule 80). One ring everywhere. */
export function ProgressRing({progress,spin,label}:{progress?:number;spin?:boolean;/** Spoken name when it stands alone. */label?:string}){
  if(!spin&&(progress==null||!Number.isFinite(progress)))return <SparkleLoader size="sm"/>;
  const value=spin?.28:Math.max(0,Math.min(1,progress??0));
  return <svg className={spin?"ds-job-queue__progress ds-job-queue__progress--spin":"ds-job-queue__progress"} viewBox="0 0 36 36" role={label?"img":undefined} aria-label={label} aria-hidden={label?undefined:true}>
    <circle className="ds-job-queue__progress-track" cx="18" cy="18" r="15.5" pathLength="100"/>
    <circle className="ds-job-queue__progress-value" cx="18" cy="18" r="15.5" pathLength="100" strokeDasharray={`${value*100} 100`}/>
  </svg>;
}

/** Shared header job surface. Data fetching belongs to the application. It also lists the app-wide problems
 *  (rule 36): the screen's danger Notices at the top of the dropdown, a quiet amber count on the button, and Dismiss
 *  clears them. With `quietWhenEmpty` the button is away only while there is neither a job nor a problem. */
export function JobQueueMenu({items,total=items.length,loading=false,error=false,quietWhenEmpty=false,onRefresh,onSelect,onAll,onCancel}:{items:JobQueueItem[];total?:number;loading?:boolean;error?:boolean;quietWhenEmpty?:boolean;onRefresh:()=>void;onSelect:(id:string)=>void;onAll:()=>void;/** Stop a job; the row says "Cancelling…" until the next refresh drops it. */onCancel?:(id:string)=>Promise<void>}){
  const [open,setOpen]=useState(false),root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLElement>(null);
  const show=useCallback(()=>{setOpen(true);onRefresh();},[onRefresh]);
  const id=useId(),problems=useProblemTray({root,open,onOpen:show});
  const away=quietWhenEmpty&&!items.length&&!error&&!problems.count;
  const [cancelling,setCancelling]=useState<Record<string,boolean>>({}),[cancelError,setCancelError]=useState("");
  const cancel=async(itemId:string)=>{if(!onCancel||cancelling[itemId])return;setCancelError("");setCancelling(old=>({...old,[itemId]:true}));
    try{await onCancel(itemId);}catch(cause){setCancelling(old=>{const next={...old};delete next[itemId];return next;});setCancelError((cause as Error).message||"The job could not be cancelled.");}};
  /* A row that left takes its "Cancelling…" with it: a later row of the same name can be stopped again. */
  useEffect(()=>{setCancelling(old=>{const ids=Object.keys(old),kept=ids.filter(itemId=>items.some(item=>item.id===itemId));return kept.length===ids.length?old:Object.fromEntries(kept.map(itemId=>[itemId,true]));});},[items]);
  const [offset,setOffset]=useState(0);
  const close=(restore=false)=>{setOpen(false);if(restore)trigger.current?.focus();};
  useLayoutEffect(()=>{
    if(!open)return;
    const place=()=>setOffset(Math.max(0,(panel.current?.offsetWidth??0)-(root.current?.getBoundingClientRect().right??0)));
    place();window.addEventListener("resize",place);
    return()=>window.removeEventListener("resize",place);
  },[open]);
  useEffect(()=>{
    if(!open)return;
    panel.current?.focus();
    const away=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};
    const key=(event:KeyboardEvent)=>{if(event.key==="Escape"){event.preventDefault();close(true);}};
    document.addEventListener("pointerdown",away);
    document.addEventListener("keydown",key);
    return()=>{document.removeEventListener("pointerdown",away);document.removeEventListener("keydown",key);};
  },[open]);
  const latestProgress=items.find(item=>item.progress!=null&&Number.isFinite(item.progress))?.progress;
  return <div className="ds-job-queue" ref={root} hidden={away||undefined} onBlur={event=>{if(event.relatedTarget&&!event.currentTarget.contains(event.relatedTarget as Node))setOpen(false);}}>
    <button ref={trigger} className="ds-job-queue__trigger" type="button" aria-label={[total?`${total} active jobs`:"Jobs",problems.count?`${problems.count} problem${problems.count===1?"":"s"}`:""].filter(Boolean).join(", ")} aria-expanded={open} aria-controls={id} aria-haspopup="dialog" onClick={()=>{if(open)close();else show();}}>
      <span className={`ds-job-queue__ring${total?" is-active":""}`} aria-hidden="true">{total?<><span>{total>99?"99+":total}</span><ProgressRing progress={latestProgress??0}/></>:<Check size={14}/>}</span><span>Jobs</span>
      {problems.count>0&&<span className="ds-job-queue__problems-mark"><AlertCircle size={14} aria-hidden/>{problems.count}</span>}
    </button>
    {/* Always mounted: the problem rows live in it. Closed, it is only hidden. */}
    <section ref={panel} tabIndex={-1} hidden={!open} className="ds-job-queue__panel" style={{transform:`translateX(${offset}px)`}} id={id} role="dialog" aria-label="Jobs" aria-busy={loading}>
      {/* One line: the count, and the way to every run. The feed is live, so there is no Refresh. */}
      <header className="ds-job-queue__head"><strong>Jobs</strong>{!!total&&<span className="ds-job-queue__count">{total>99?"99+":total}</span>}
        <button type="button" className="ds-job-queue__all" onClick={()=>{close();onAll();}}>All runs <ArrowUpRight size={14}/></button></header>
      <div className="ds-job-queue__problems" data-empty={problems.count===0||undefined} data-single={problems.count===1||undefined}>
        <div className="ds-problemslot" ref={problems.slotRef}/>
        {/* Dismiss is the block's corner ✕, not a second text button beside Details (user 2026-12-11). */}
        <IconButton label={problems.count>1?"Dismiss all":"Dismiss"} className="ds-job-queue__dismiss" onClick={problems.dismiss}><X size={14}/></IconButton>
      </div>
      {error?<Notice tone="danger" here title="Could not update jobs" actions={<Button variant="secondary" onClick={onRefresh}>Try again</Button>}>Try again to check their status.</Notice>:items.length?<div className="ds-job-queue__list">{items.map(item=>{
        const stopping=!!cancelling[item.id],measured=item.progress!=null&&Number.isFinite(item.progress)?Math.max(0,Math.min(1,item.progress)):undefined;
        /* The picture the job starts from, clean (the state is the line under the title), or a quiet tile. */
        const thumb=<span className="ds-job-queue__thumb" aria-hidden="true">{item.picture&&<img src={item.picture} alt="" loading="lazy"/>}</span>;
        const content=<>{thumb}<span className="ds-job-queue__item-copy"><strong title={item.detail?`${item.title}: ${item.detail}`:item.title}>{item.title}</strong><small>{stopping?"Cancelling…":item.status}</small></span>
          {measured!=null&&!stopping&&<span className="ds-job-queue__pct">{Math.round(measured*100)}%</span>}</>;
        const row=item.selectable===false?<div role="status" className="ds-job-queue__item">{content}</div>:<button type="button" className="ds-job-queue__item" onClick={()=>{close();onSelect(item.id);}}>{content}</button>;
        return <div className="ds-job-queue__row" data-measured={measured!=null||undefined} key={item.id}>{row}
          {onCancel&&item.cancellable&&<button type="button" className="ds-job-queue__cancel" aria-label={`Cancel ${item.title}`} title="Cancel job" disabled={stopping} onClick={()=>void cancel(item.id)}><X size={16}/></button>}
          {measured!=null&&<span className="ds-job-queue__bar" aria-hidden="true"><span style={{width:`${measured*100}%`}}/></span>}</div>;
      })}</div>:<div className="ds-job-queue__empty">{loading?"Checking your jobs…":"No active jobs"}</div>}
      {cancelError&&<Notice here title="Could not cancel the job" details={cancelError} actions={<Button variant="secondary" onClick={onRefresh}>Refresh</Button>}>It may still be running.</Notice>}
    </section>
  </div>;
}
