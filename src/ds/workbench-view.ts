/** The Workbench canvas's view (rule 81): world coordinates are the board's; the screen shows world × zoom + offset.
 *  One place for this math: the stage, the board model and the tests use it. */
export type WorkbenchView={x:number;y:number;zoom:number};
export const MIN_ZOOM=.1,MAX_ZOOM=4;
export const clampZoom=(zoom:number)=>Math.min(MAX_ZOOM,Math.max(MIN_ZOOM,zoom));
export const toWorld=(view:WorkbenchView,point:{x:number;y:number})=>({x:(point.x-view.x)/view.zoom,y:(point.y-view.y)/view.zoom});
export const toScreen=(view:WorkbenchView,point:{x:number;y:number})=>({x:point.x*view.zoom+view.x,y:point.y*view.zoom+view.y});
/** Zooms by `factor` keeping the world point under `at` (screen) still: wheel and pinch zoom around the pointer. */
export function zoomAt(view:WorkbenchView,at:{x:number;y:number},factor:number):WorkbenchView{
  const zoom=clampZoom(view.zoom*factor),world=toWorld(view,at);
  return {zoom,x:at.x-world.x*zoom,y:at.y-world.y*zoom};
}
/** A view that shows `box` inside a viewport of `size`, with a margin, never above 100 % (Shift+1, Shift+2). */
export function fitView(box:{x:number;y:number;w:number;h:number},size:{w:number;h:number},margin=80):WorkbenchView{
  if(!box.w||!box.h)return {x:size.w/2-box.x,y:size.h/2-box.y,zoom:1};
  const zoom=clampZoom(Math.min(1,(size.w-margin*2)/box.w,(size.h-margin*2)/box.h));
  return {zoom,x:size.w/2-(box.x+box.w/2)*zoom,y:size.h/2-(box.y+box.h/2)*zoom};
}
/** A mouse wheel zooms, a trackpad's two-finger scroll pans, a pinch (ctrl + wheel) zooms. A wheel notch is a whole
 *  step in device pixels: on a scaled display (150 %) it arrives as 66.67 CSS px, which once read as a trackpad and
 *  panned (user 2026-12-02: "zoom without having to press shift"). */
export function wheelIntent(event:Pick<WheelEvent,"ctrlKey"|"metaKey"|"deltaMode"|"deltaX"|"deltaY">,pixelRatio=typeof window==="undefined"?1:window.devicePixelRatio||1):"zoom"|"pan"{
  if(event.ctrlKey||event.metaKey)return "zoom";
  if(event.deltaMode===1)return "zoom";
  const device=Math.abs(event.deltaY)*pixelRatio;
  return event.deltaX===0&&Math.abs(event.deltaY)>=30&&Math.abs(device-Math.round(device))<0.05?"zoom":"pan";
}
