/** The Workbench canvas's view (rule 81): world coordinates are the board's; the screen shows world × zoom + offset.
 *  One place for this math: the stage, the board model and the tests use it. */
export type WorkbenchView={x:number;y:number;zoom:number};
/** Up to 1600 %: a detail of a large picture can be looked at closely (user 2026-12-02: "I want to zoom more"). */
export const MIN_ZOOM=.1,MAX_ZOOM=16;
export const clampZoom=(zoom:number)=>Math.min(MAX_ZOOM,Math.max(MIN_ZOOM,zoom));
export const toWorld=(view:WorkbenchView,point:{x:number;y:number})=>({x:(point.x-view.x)/view.zoom,y:(point.y-view.y)/view.zoom});
export const toScreen=(view:WorkbenchView,point:{x:number;y:number})=>({x:point.x*view.zoom+view.x,y:point.y*view.zoom+view.y});
/** Zooms by `factor` keeping the world point under `at` (screen) still: wheel and pinch zoom around the pointer. */
export function zoomAt(view:WorkbenchView,at:{x:number;y:number},factor:number):WorkbenchView{
  const zoom=clampZoom(view.zoom*factor),world=toWorld(view,at);
  return {zoom,x:at.x-world.x*zoom,y:at.y-world.y*zoom};
}
/** A view that shows `box` inside a viewport of `size`, with a margin, never above `maxZoom`: 100 % for Shift+1 and
    Shift+2; above 1 one small card fills the view (back from FotoField, user 2026-12-04 "zoom in closer"). */
export function fitView(box:{x:number;y:number;w:number;h:number},size:{w:number;h:number},margin=80,maxZoom=1):WorkbenchView{
  if(!box.w||!box.h)return {x:size.w/2-box.x,y:size.h/2-box.y,zoom:1};
  const zoom=clampZoom(Math.min(maxZoom,(size.w-margin*2)/box.w,(size.h-margin*2)/box.h));
  return {zoom,x:size.w/2-(box.x+box.w/2)*zoom,y:size.h/2-(box.y+box.h/2)*zoom};
}
/** Scrolling zooms (user 2026-12-02: "scroll zoom without shift"); only a scroll that also moves sideways (a trackpad's
 *  two-finger move) pans, and a pinch (ctrl + wheel) zooms. A notch-size test failed on high-resolution mouse wheels,
 *  which send many small steps like a trackpad. Panning with a mouse: Space + drag, middle or right drag. */
export function wheelIntent(event:Pick<WheelEvent,"ctrlKey"|"metaKey"|"deltaMode"|"deltaX"|"deltaY">):"zoom"|"pan"{
  if(event.ctrlKey||event.metaKey||event.deltaMode===1)return "zoom";
  return event.deltaX===0&&event.deltaY!==0?"zoom":"pan";
}
/** Who has the wheel: decided on a gesture's first tick (over a scrolling panel or not) and kept until no tick came
 *  for `rest` ms, so a panel that slides or starts scrolling under the pointer does not take a zoom over. */
export type WheelOwner={panel:boolean;at:number};
export const wheelOwner=(last:WheelOwner|undefined,overPanel:boolean,now:number,rest:number):WheelOwner=>
  ({panel:last&&now-last.at<rest?last.panel:overPanel,at:now});
