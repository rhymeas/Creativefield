/** Edge hints on a board (user 2026-12-14): a result being made, or made in the last few seconds, that lies outside the
 *  view is pointed at from the stage's edge (WorkbenchEdgeHints); a click centres it at the current zoom. */
import {useEffect,useMemo,useRef,useState} from "react";
import {fitView,toScreen,type WorkbenchEdgeTarget,type WorkbenchView} from "../../ds";
import type {Item,MediaItem} from "./board";

/** How long a landed result keeps its hint. */
export const LANDED_HINT_MS=10_000;

/** The run results that took their placeholder's place since `since` ms ago: a run seen generating whose picture is
 *  now on the board. Pure, so the hook stays a thin clock around it. */
export function landedSince(items:readonly Item[],generating:ReadonlySet<string>,landedAt:Map<string,number>,now:number,since=LANDED_HINT_MS){
  for(const item of items)if(item.kind!=="section"&&"runId" in item&&item.runId&&generating.has(item.runId)&&!landedAt.has(item.id))landedAt.set(item.id,now);
  return items.filter(item=>{const at=landedAt.get(item.id);return at!==undefined&&now-at<since;});
}

export function useEdgeHints(items:readonly Item[]|undefined,ghosts:readonly MediaItem[],view:WorkbenchView,size:{w:number;h:number},setView:(view:WorkbenchView)=>void){
  const generating=useRef(new Set<string>()),landedAt=useRef(new Map<string,number>()),[clock,setClock]=useState(()=>Date.now());
  for(const ghost of ghosts)if(ghost.runId&&!ghost.runId.startsWith("drop:"))generating.current.add(ghost.runId);
  const landed=useMemo(()=>items?landedSince(items,generating.current,landedAt.current,Date.now()):[],[items,clock]); // eslint-disable-line react-hooks/exhaustive-deps
  /* Tick while a hint is on, so a landed one fades out after its time. */
  useEffect(()=>{if(!landed.length)return;const timer=setTimeout(()=>setClock(Date.now()),1000);return()=>clearTimeout(timer);},[landed,clock]);
  const world=useMemo(()=>[...ghosts.map(g=>({id:g.id,label:"Generating",box:g})),...landed.map(item=>({id:item.id,label:"New result",box:item}))],[ghosts,landed]);
  const targets:WorkbenchEdgeTarget[]=world.map(t=>{const at=toScreen(view,t.box);return {id:t.id,label:t.label,box:{x:at.x,y:at.y,w:t.box.w*view.zoom,h:t.box.h*view.zoom}};});
  const go=(id:string)=>{
    const box=world.find(t=>t.id===id)?.box;if(!box)return;
    /* Centre it at the current zoom; zoom out only when it would not fit. */
    const fits=box.w*view.zoom<size.w-96&&box.h*view.zoom<size.h-96;
    setView(fits?{zoom:view.zoom,x:size.w/2-(box.x+box.w/2)*view.zoom,y:size.h/2-(box.y+box.h/2)*view.zoom}:fitView(box,size,72,view.zoom));
  };
  return {targets,go};
}
