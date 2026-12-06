import "./hover-tag.css";
import {useEffect,useId,useLayoutEffect,useRef,useState,type CSSProperties,type ReactNode} from "react";
import {createPortal} from "react-dom";

/*
 * Hover name tags (rule 88). Every name tag and tooltip sits beside the thing it names with a small arrow pointing at
 * it: below by default, above where the screen ends (or where the caller asks, the material tray). One placement for
 * the app-wide tag that replaces the browser's own `title` tooltip and for the `Tooltip` component.
 */

type Box={left:number;top:number;width:number;height:number};
export type TagPlace={left:number;top:number;/** The arrow's distance from the tag's left edge, at the anchor's centre. */arrow:number;side:"below"|"above"};

/** Where a tag of `size` goes for an anchor: centred on it, on the preferred side if it fits, kept inside the window. */
export function placeTag(anchor:Box,size:{width:number;height:number},view:{width:number;height:number},prefer:"below"|"above"="below",gap=8,margin=8):TagPlace{
  const below=view.height-(anchor.top+anchor.height)-gap-margin,above=anchor.top-gap-margin;
  const side=prefer==="below"?(size.height<=below||below>=above?"below":"above"):(size.height<=above||above>below?"above":"below");
  const top=side==="below"?anchor.top+anchor.height+gap:anchor.top-gap-size.height;
  const centre=anchor.left+anchor.width/2;
  const left=Math.max(margin,Math.min(centre-size.width/2,view.width-size.width-margin));
  const arrow=Math.max(10,Math.min(centre-left,size.width-10));
  return {left:Math.round(left),top:Math.round(Math.max(margin,top)),arrow:Math.round(arrow),side};
}

const placeStyle=(place:TagPlace)=>({left:place.left,top:place.top,"--arrow-x":`${place.arrow}px`}) as CSSProperties;

/** The element whose `title` becomes the tag under the pointer, or null. A frame's title is its name for screen readers,
 *  not a tooltip, and the pointer inside a frame is never seen here, so its tag would stay up (the Film Studio's
 *  "H3 Editor" tag stuck over the app, user 2026-12-06). */
export function tagTarget(target:{closest?:(selector:string)=>Element|null}|null):Element|null{
  const next=target?.closest?.("[title]")??null;
  return next&&next.tagName!=="IFRAME"&&next.tagName!=="FRAME"?next:null;
}

/** The browser's own tooltip shows late, unstyled and without an arrow; this tag shows after this long instead. */
export const HOVER_TAG_DELAY_MS=450;

/**
 * Turns every `title` in the app into the design system's name tag (rule 88): mouse rest or keyboard focus shows it
 * under the element with an arrow pointing up at it; a neighbour shows at once, a press, scroll or Escape hides it.
 * The title is lifted off the element while the tag shows (so the browser does not show its own) and put back after.
 * Elements inside a `Tooltip` or a hover preview keep only that one. Mounted once at the root.
 */
export function useHoverTags(){
  useEffect(()=>{
    const tag=document.createElement("div"),body=document.createElement("span"),arrow=document.createElement("i");
    tag.className="ds-tooltip ds-tooltip--tag";tag.setAttribute("role","tooltip");body.className="ds-tooltip__body";arrow.className="ds-tooltip__arrow";arrow.setAttribute("aria-hidden","true");tag.append(body,arrow);
    let el:Element|null=null,text="",silent=false,shown=false,timer=0,hidden=0;
    const watch=new MutationObserver(()=>{const next=el?.getAttribute("title");if(el&&next!=null){text=next;el.removeAttribute("title");if(shown)show();}});
    const hide=()=>{window.clearTimeout(timer);if(shown)hidden=Date.now();shown=false;tag.remove();};
    const show=()=>{
      if(!el||!text||silent||!el.isConnected){hide();return;}
      body.textContent=text;tag.style.cssText="left:0;top:0;visibility:hidden";document.body.append(tag);
      const place=placeTag(el.getBoundingClientRect(),{width:tag.offsetWidth,height:tag.offsetHeight},{width:innerWidth,height:innerHeight});
      tag.style.cssText=`left:${place.left}px;top:${place.top}px;--arrow-x:${place.arrow}px`;tag.dataset.side=place.side;shown=true;
    };
    const release=()=>{hide();watch.disconnect();if(el&&text&&el.getAttribute("title")==null)el.setAttribute("title",text);el=null;text="";};
    const take=(next:Element,wait:number)=>{
      release();el=next;text=next.getAttribute("title")??"";next.removeAttribute("title");
      silent=!!next.closest(".ds-tooltip-anchor,[data-preview]");
      watch.observe(next,{attributes:true,attributeFilter:["title"]});
      timer=window.setTimeout(show,Date.now()-hidden<600?0:wait);
    };
    const over=(e:PointerEvent)=>{
      if(e.pointerType!=="mouse")return;
      const target=e.target as Element|null;
      if(!target||(el&&el.contains(target)))return;
      const next=tagTarget(target);
      if(next)take(next,HOVER_TAG_DELAY_MS);else release();
    };
    const out=(e:PointerEvent)=>{if(!e.relatedTarget)release();};
    const focus=(e:FocusEvent)=>{const target=e.target as Element|null;if(target?.matches?.(":focus-visible")&&target.hasAttribute("title")&&tagTarget(target)===target)take(target,0);};
    const blur=(e:FocusEvent)=>{if(e.target===el)release();};
    const key=(e:KeyboardEvent)=>{if(e.key==="Escape")hide();};
    const gone=window.setInterval(()=>{if(el&&!el.isConnected)release();},500);
    addEventListener("pointerover",over,true);addEventListener("pointerout",out,true);addEventListener("pointerdown",hide,true);
    addEventListener("focusin",focus);addEventListener("focusout",blur);addEventListener("keydown",key);addEventListener("scroll",hide,true);addEventListener("wheel",hide,{passive:true});
    return ()=>{
      release();window.clearInterval(gone);
      removeEventListener("pointerover",over,true);removeEventListener("pointerout",out,true);removeEventListener("pointerdown",hide,true);
      removeEventListener("focusin",focus);removeEventListener("focusout",blur);removeEventListener("keydown",key);removeEventListener("scroll",hide,true);removeEventListener("wheel",hide);
    };
  },[]);
}

/** A viewport-clamped tooltip for richer content (a reason, a short fact), outside scrolling panels and image clipping: the
 *  same tag as every hover name, with its arrow pointing at the element; `above` prefers the side above. */
export function Tooltip({content,children,className,focusable=false,above=false}:{content:ReactNode;children:ReactNode;className?:string;focusable?:boolean;/** A small name tag above, with an arrow (the material tray). */above?:boolean}){
  const ref=useRef<HTMLSpanElement>(null),tip=useRef<HTMLDivElement>(null),id=useId();
  const [anchor,setAnchor]=useState<DOMRect|null>(null);
  const [place,setPlace]=useState<TagPlace|null>(null);
  const show=()=>{const r=ref.current?.getBoundingClientRect();if(r){setPlace(null);setAnchor(r);}};
  const hide=()=>{setAnchor(null);setPlace(null);};
  useLayoutEffect(()=>{if(anchor&&tip.current)setPlace(placeTag(anchor,{width:tip.current.offsetWidth,height:tip.current.offsetHeight},{width:innerWidth,height:innerHeight},above?"above":"below"));},[anchor,above]);
  useEffect(()=>{if(!anchor)return;addEventListener("scroll",hide,true);addEventListener("resize",hide);return()=>{removeEventListener("scroll",hide,true);removeEventListener("resize",hide);};},[!!anchor]);
  return <span ref={ref} className={["ds-tooltip-anchor",className].filter(Boolean).join(" ")} tabIndex={focusable?0:undefined} aria-describedby={anchor?id:undefined} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide} onClick={event=>{event.stopPropagation();show();}} onKeyDown={event=>{if(event.key==="Escape")hide();}}>
    {children}
    {anchor&&createPortal(<div ref={tip} id={id} role="tooltip" className="ds-tooltip ds-tooltip--tag" data-side={place?.side} style={place?placeStyle(place):{left:0,top:0,visibility:"hidden"}}>
      <div className="ds-tooltip__body">{content}</div><i className="ds-tooltip__arrow" aria-hidden/>
    </div>,document.body)}
  </span>;
}
