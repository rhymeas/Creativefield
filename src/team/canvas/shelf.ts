/** Where a picture carried on the board lands on the shelf (user 2026-12-09): the material tray takes pictures (saved as
 *  materials), each quick-access box takes pictures and clips. A tray offers to take one only when it comes within
 *  TRAY_WAKE_PX of it (the 2026-12-04 rule); when the material tray is hidden (no materials yet), a strip of the
 *  board's bottom-left corner stands for it. */
import {TRAY_WAKE_PX,nearBox} from "./viewport";

export const MATERIAL_TRAY="materials";
export type TrayRect={id:string;left:number;top:number;right:number;bottom:number};
type Rect=Pick<DOMRect,"left"|"top"|"right"|"bottom">;

/** The trays shown in a board, by their `data-tray`. */
export function trayRects(root:ParentNode|null|undefined):TrayRect[]{
  if(!root)return [];
  return [...root.querySelectorAll<HTMLElement>(".ds-mtray[data-tray]")].map(el=>{const r=el.getBoundingClientRect();return {id:el.dataset.tray!,left:r.left,top:r.top,right:r.right,bottom:r.bottom};});
}
/** Whether a tray takes a carried board thing of this kind. */
export const trayTakes=(trayId:string,kind:string|undefined)=>trayId===MATERIAL_TRAY?kind==="image":kind==="image"||kind==="video";

/** The tray a carried thing of `kind` at (x, y) is within `margin` of, the nearest first; null when none takes it. */
export function trayAt(rects:readonly TrayRect[],x:number,y:number,kind:string|undefined,margin=TRAY_WAKE_PX,stage?:Rect):string|null{
  const taking=rects.filter(r=>trayTakes(r.id,kind)&&nearBox(r,x,y,margin));
  if(taking.length)return taking.sort((a,b)=>gap(a,x,y)-gap(b,x,y))[0].id;
  if(stage&&kind==="image"&&!rects.some(r=>r.id===MATERIAL_TRAY)&&nearBox({left:stage.left,right:stage.left+240,top:stage.bottom-72,bottom:stage.bottom},x,y,margin))return MATERIAL_TRAY;
  return null;
}
const gap=(r:Rect,x:number,y:number)=>Math.hypot(Math.max(r.left-x,0,x-r.right),Math.max(r.top-y,0,y-r.bottom));

/** The first-time tip about dropping materials needs two pictures to try it on. Until it really shows, the shelf keeps
 *  the corner: a new board with one picture must not hide the materials. */
export const dropTipShows=(unseen:boolean,canDrop:boolean,items:readonly {kind:string}[])=>unseen&&canDrop&&items.filter(item=>item.kind==="image").length>=2;
