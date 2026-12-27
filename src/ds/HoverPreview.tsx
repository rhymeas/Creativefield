import "./hover-preview.css";
import {useEffect,useLayoutEffect,useRef,useState,type FocusEvent,type PointerEvent as ReactPointerEvent,type ReactNode} from "react";
import {createPortal} from "react-dom";
import {useReducedMotion} from "./components";

/** One menu point's preview: a short silent loop of the screen it opens, its name and one line. */
export type HoverPreviewItem={clip:string;title:string;text?:string};

/** How long the pointer rests on a menu point before its preview opens; a neighbour then opens at once. */
export const HOVER_PREVIEW_DELAY_MS=320;

type Open={key:string;anchor:DOMRect;x:number};

/**
 * Hover previews for a group of menu points (rule 87). Every element inside with `data-preview="<key>"` whose key is in
 * `previews` gets a small card under the mouse with a looping clip of what it opens. Mouse only (touch has no hover),
 * keyboard focus shows it under the element (rule 14), a press or Escape closes it, reduced motion shows the clip's
 * first frame. The card never takes pointer events, so it cannot cover the menu it explains.
 */
export function HoverPreview({previews,children}:{previews:Record<string,HoverPreviewItem>;children:ReactNode}){
  const [open,setOpen]=useState<Open|null>(null);
  const card=useRef<HTMLDivElement>(null),timer=useRef<number|undefined>(undefined),pressed=useRef<string|null>(null),wasOpen=useRef(false);
  const reduced=useReducedMotion();
  const target=(node:EventTarget|null)=>{
    const el=(node as Element|null)?.closest?.<HTMLElement>("[data-preview]");
    const key=el?.dataset.preview;
    return el&&key&&previews[key]?{el,key}:null;
  };
  const close=()=>{window.clearTimeout(timer.current);timer.current=undefined;setOpen(null);};
  /* A point inside an open menu shows its card outside that menu, never over it. */
  const boxOf=(el:HTMLElement)=>(el.closest('[role="menu"]')??el).getBoundingClientRect();
  const show=(el:HTMLElement,key:string,x:number)=>{
    window.clearTimeout(timer.current);
    const now=()=>{wasOpen.current=true;setOpen({key,anchor:boxOf(el),x});};
    if(wasOpen.current)now();else timer.current=window.setTimeout(now,HOVER_PREVIEW_DELAY_MS);
  };
  const over=(e:ReactPointerEvent)=>{
    if(e.pointerType!=="mouse")return;
    const hit=target(e.target);
    if(!hit){if(open||timer.current)close();return;}
    if(pressed.current===hit.key)return;
    if(open?.key!==hit.key)show(hit.el,hit.key,e.clientX);
  };
  const move=(e:ReactPointerEvent)=>{if(open&&e.pointerType==="mouse")setOpen(o=>o&&{...o,x:e.clientX});};
  const leave=()=>{pressed.current=null;wasOpen.current=false;close();};
  /* A press opens what the point names (a menu, a mode); its preview stays away until the mouse leaves the group. */
  const press=(e:ReactPointerEvent)=>{pressed.current=target(e.target)?.key??null;close();};
  const focus=(e:FocusEvent)=>{const hit=target(e.target);if(hit&&(e.target as Element).matches(":focus-visible")){const r=boxOf(hit.el);wasOpen.current=true;setOpen({key:hit.key,anchor:r,x:r.left+r.width/2});}};
  useEffect(()=>{
    if(!open)return;
    const key=(e:KeyboardEvent)=>{if(e.key==="Escape")close();};
    addEventListener("keydown",key);addEventListener("scroll",close,true);addEventListener("resize",close);
    return()=>{removeEventListener("keydown",key);removeEventListener("scroll",close,true);removeEventListener("resize",close);};
  },[!!open]);
  useEffect(()=>()=>window.clearTimeout(timer.current),[]);
  /* Under the mouse, centred on it, kept inside the window; above the menu point when there is no room below. */
  useLayoutEffect(()=>{
    const node=card.current;if(!node||!open)return;
    const edge=12,gap=10,w=node.offsetWidth,h=node.offsetHeight;
    const left=Math.max(edge,Math.min(open.x-w/2,innerWidth-w-edge));
    const below=open.anchor.bottom+gap,top=below+h+edge<=innerHeight?below:Math.max(edge,open.anchor.top-gap-h);
    node.style.left=`${Math.round(left)}px`;node.style.top=`${Math.round(top)}px`;
    node.dataset.side=top===below?"below":"above";
  },[open]);
  const preview=open&&previews[open.key];
  return <div className="ds-hoverpreview-scope" onPointerOver={over} onPointerMove={move} onPointerLeave={leave} onPointerDown={press} onClick={close} onFocus={focus} onBlur={close}>
    {children}
    {preview&&createPortal(<div ref={card} className="ds-hoverpreview" aria-hidden>
      <video key={preview.clip} className="ds-hoverpreview__clip" src={preview.clip} muted loop playsInline autoPlay={!reduced} preload={reduced?"metadata":"auto"}/>
      <span className="ds-hoverpreview__cap"><span className="ds-hoverpreview__name">{preview.title}</span>{preview.text&&<span className="ds-hoverpreview__text">{preview.text}</span>}</span>
    </div>,document.body)}
  </div>;
}
