/** A prompt field grows with its text up to --prompt-max-lines, then scrolls; `onOverflow` says when the text no
 *  longer fits (the field then offers its larger editor). Measured again when the text or the column width changes,
 *  and once the fonts have loaded.
 *
 *  Where the browser sizes a textarea to its text itself (`field-sizing: content` in components.css) the fit only
 *  reads, after the browser's own layout. Writing height:auto and reading it back forced a layout of the whole page
 *  per field, about 900 of them when a canvas board with 100 blocks opened. */
import {useLayoutEffect,type DependencyList,type RefObject} from "react";

export const nativeFieldSizing=()=>typeof CSS!=="undefined"&&!!CSS.supports?.("field-sizing","content");

type Field={scrollTop:number;scrollHeight:number;clientHeight:number;style:{height:string}};
/** One fit; returns whether the text overflows. With `native` sizing it only reads (no height writes). */
export function fitTextarea(el:Field,highlight:{scrollTop:number}|null,native:boolean,maxHeight:number):boolean{
  if(!native){const scrollTop=el.scrollTop;el.style.height="auto";el.style.height=`${el.scrollHeight}px`;el.scrollTop=scrollTop;}
  if(highlight&&highlight.scrollTop!==el.scrollTop)highlight.scrollTop=el.scrollTop;
  return el.scrollHeight>el.clientHeight+1||el.scrollHeight>=maxHeight-1;
}

export function useFitTextarea(area:RefObject<HTMLTextAreaElement|null>,highlight:RefObject<HTMLElement|null>,onOverflow:(overflow:boolean)=>void,deps:DependencyList){
  useLayoutEffect(()=>{
    const el=area.current;if(!el)return;
    const native=nativeFieldSizing();
    const fit=()=>onOverflow(fitTextarea(el,highlight.current,native,parseFloat(getComputedStyle(el).maxHeight||"0")));
    const watcher=typeof ResizeObserver!=="undefined"?new ResizeObserver(()=>fit()):null;
    if(!native||!watcher)fit();  // the observer's first call measures once the layout is done
    watcher?.observe(el);
    if(document.fonts&&document.fonts.status!=="loaded")void document.fonts.ready.then(fit);
    return()=>watcher?.disconnect();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller names what the fit depends on
  },deps);
}
