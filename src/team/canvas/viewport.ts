/** What the board draws: only what is near the view, and pictures at the size they are shown. A board with
 *  thousands of items renders the few hundred on screen; a picture shown small loads the server's cached 640 px copy
 *  (`?w=640`, immutable) instead of its full-size original. Pure, tested. */
import {toWorld,type WorkbenchView} from "../../ds/workbench-view";

type Box={x:number;y:number;w:number;h:number};

/** The world rectangle on screen, grown by `margin` screens on every side so a short pan shows nothing missing. */
export function viewRect(view:WorkbenchView,size:{w:number;h:number},margin=1):Box{
  const a=toWorld(view,{x:-size.w*margin,y:-size.h*margin}),b=toWorld(view,{x:size.w*(1+margin),y:size.h*(1+margin)});
  return {x:a.x,y:a.y,w:b.x-a.x,h:b.y-a.y};
}
const meets=(a:Box,b:Box)=>a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h;

/** The items to draw: those meeting the view rectangle, plus any the caller must keep (selected, being dragged). */
export function visibleItems<T extends Box&{id:string}>(items:readonly T[],rect:Box,keep:ReadonlySet<string>=new Set()):T[]{
  return items.filter(item=>keep.has(item.id)||meets(item,rect));
}

/** The server's small copy is 640 px wide; used while the picture is shown at or below that many device pixels. */
export const SMALL_COPY=640;
export function pictureSrc(base:string,shownWidth:number,devicePixelRatio=1){
  return shownWidth*devicePixelRatio<=SMALL_COPY?`${base}${base.includes("?")?"&":"?"}w=${SMALL_COPY}`:base;
}
