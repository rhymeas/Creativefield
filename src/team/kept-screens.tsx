/** Keep-alive for the heavy workspace screens (Canvas, Simple chat, FotoField, Image Studio, Film Studio).
 *  Leaving one of them used to unmount it, so coming back reloaded its code paths, its pictures and its iframe, and lost
 *  zoom, selection, the 3D view and the open picture. The last few stay mounted, hidden with `hidden` in a stable DOM
 *  order (never re-parented, so iframes and WebGL contexts survive); the oldest beyond `limit` is let go.
 *  While hidden a screen is frozen: its element is not re-rendered, its videos are paused, its problems leave the
 *  ProblemBar (ProblemScope muted), and its window key handlers check `inHiddenScreen` so Delete or Ctrl+Z only reach
 *  the screen in front. */
import {useEffect,useRef,type ReactNode} from "react";
import {ProblemScope} from "../ds";
import type {ResolvedScreen} from "./navigation";

/** Screens that are kept alive, and the slot they share (FotoField is reached as `imageedit` and as `fotofield`). */
const KEPT:Partial<Record<ResolvedScreen["kind"],string>>={canvas:"canvas",chat:"chat",fotofield:"fotofield",imageedit:"fotofield",image:"image","film-studio":"film-studio"};

/** The keep-alive slot for a screen, or null when the screen is rendered fresh each time. Pure, unit-tested. */
export function keptScreenKey(kind:ResolvedScreen["kind"],workspaceId:string,projectId:string|null|undefined):string|null{
  const slot=KEPT[kind];
  return slot?`${slot}:${workspaceId}:${projectId??""}`:null;
}

/** Move `key` to the most recent end of `order` and drop the oldest beyond `limit`. Pure, unit-tested. */
export function touchKeepAlive(order:readonly string[],key:string,limit:number):string[]{
  const next=order.filter(item=>item!==key);
  next.push(key);
  return next.slice(-Math.max(1,limit));
}

/** The DOM slot order after a touch: dropped keys leave, kept keys stay in place, a new key is appended. Pure, unit-tested. */
export function syncKeepAliveSlots(slots:readonly string[],order:readonly string[]):string[]{
  const alive=new Set(order);
  const next=slots.filter(key=>alive.has(key));
  for(const key of order)if(!next.includes(key))next.push(key);
  return next;
}

/** Whether an element sits in a kept screen that is hidden right now: its window key handlers must ignore the key. */
export const inHiddenScreen=(el:Element|null|undefined)=>!!el?.closest(".cf-team__kept[hidden]");

export function KeptScreens({activeKey,render,limit=3}:{
  /** The keep-alive slot of the screen in front (`keptScreenKey`), or null to render it plainly. */
  activeKey:string|null;
  /** Renders the screen in front. */
  render:()=>ReactNode;
  /** How many heavy screens stay mounted at most. */
  limit?:number;
}){
  const entries=useRef(new Map<string,ReactNode>()),lru=useRef<string[]>([]),slots=useRef<string[]>([]);
  const hosts=useRef(new Map<string,HTMLDivElement>());

  if(activeKey){
    entries.current.set(activeKey,render());
    lru.current=touchKeepAlive(lru.current,activeKey,limit);
    slots.current=syncKeepAliveSlots(slots.current,lru.current);
    for(const key of [...entries.current.keys()])if(!lru.current.includes(key))entries.current.delete(key);
  }

  /* A hidden screen goes quiet: its clips, and those inside its same-origin iframes (the Film Studio editor), pause. */
  useEffect(()=>{
    for(const [key,el] of hosts.current){
      if(key===activeKey)continue;
      for(const video of el.querySelectorAll("video"))video.pause();
      for(const frame of el.querySelectorAll("iframe")){
        try{for(const video of frame.contentDocument?.querySelectorAll("video")??[])video.pause();}catch{/* another origin */}
      }
    }
  },[activeKey]);

  return <>
    {!activeKey&&render()}
    {slots.current.map(key=><div key={key} className="cf-team__kept" hidden={key!==activeKey}
      ref={el=>{if(el)hosts.current.set(key,el);else hosts.current.delete(key);}}>
      <ProblemScope muted={key!==activeKey}>{entries.current.get(key)}</ProblemScope>
    </div>)}
  </>;
}
