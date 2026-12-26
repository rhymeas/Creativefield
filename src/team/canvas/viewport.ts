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

/** Progressive center-first slice for reload hydration: keeps `keep` items and the nearest items to `center`
 *  up to `limit`, preserving original z-order (`items` order). Returns `items` unchanged when already within `limit`. */
export function progressiveItems<T extends Box&{id:string}>(items:readonly T[],center:{x:number;y:number},limit:number,keep:ReadonlySet<string>=new Set()):T[]{
  if(items.length<=limit)return items as T[];
  const chosen=new Set<string>();
  const rest:{id:string;dist:number}[]=[];
  for(const item of items){
    if(keep.has(item.id)){chosen.add(item.id);continue;}
    const dx=item.x+item.w/2-center.x,dy=item.y+item.h/2-center.y;
    rest.push({id:item.id,dist:dx*dx+dy*dy});
  }
  const room=Math.max(0,limit-chosen.size);
  if(room>0){
    rest.sort((a,b)=>a.dist-b.dist);
    for(let i=0;i<Math.min(room,rest.length);i++)chosen.add(rest[i].id);
  }
  return items.filter(item=>chosen.has(item.id));
}

/** Whether a screen point is within `margin` px of a box (the material tray wakes only when a carried picture comes this close). */
export function nearBox(box:{left:number;top:number;right:number;bottom:number},x:number,y:number,margin:number){
  const dx=Math.max(box.left-x,0,x-box.right),dy=Math.max(box.top-y,0,y-box.bottom);
  return Math.hypot(dx,dy)<=margin;
}
/** How close (screen px) a carried picture must come to the material tray before the tray offers to take it. */
export const TRAY_WAKE_PX=40;

/** Under this many screen pixels wide a card is seen from far (WorkbenchFar): its fields could not be read anyway. */
export const FAR_PX=128;
export const seenFar=(item:{w:number},zoom:number)=>item.w*zoom<FAR_PX;

/** The picture pyramid: the server keeps WebP copies at these widths, each made once and cached for good. */
export const COPY_WIDTHS=[64,160,320,640,1280,2560] as const;
export const SMALL_COPY=640;
/** The smallest copy at least as wide as the picture is shown, in device pixels; the original above the largest. */
export function pictureSrc(base:string,shownWidth:number,devicePixelRatio=1){
  const need=shownWidth*devicePixelRatio,width=COPY_WIDTHS.find(w=>w>=need);
  return width?`${base}${base.includes("?")?"&":"?"}w=${width}`:base;
}
/** Whether a src is the picture's original file (its natural size is the picture's size). */
export const isOriginal=(src:string)=>!/[?&]w=\d+/.test(src);
