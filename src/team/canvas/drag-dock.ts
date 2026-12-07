/* Carrying onto a card (user 2026-12-07): "when I drag a picture from the canvas over a node, it should become small over
   the reference input and show that I can drop it now." Every block takes wired pictures (connectProblem decides which
   may land), so this works for every card: the card under the pointer that would take the carried picture (or the wire
   being drawn) lights its input box, and the carried picture shrinks to a reference-sized thumbnail at the pointer. */
import {connectProblem,isBlock,itemById,type Board} from "./board";

type Carry={kind:"move";ids:string[];last:{x:number;y:number}}|{kind:"wire";from:string}|{kind:string};
/** On screen, the carried picture shrinks to about a reference thumbnail (px). */
export const DOCK_PX=64;

/** The block that would take what is carried or wired, when the pointer is over it. */
export function dockTarget(board:Board|null|undefined,drag:Carry|null|undefined,hover:string|null):string|undefined{
  if(!board||!drag||!hover||!isBlock(itemById(board,hover)))return undefined;
  const from=drag.kind==="move"&&"ids" in drag&&drag.ids.length===1?drag.ids[0]:drag.kind==="wire"&&"from" in drag?drag.from:undefined;
  return from&&!connectProblem(board,from,hover)?hover:undefined;
}

/** How the carried picture shrinks: around the pointer, to DOCK_PX on screen (never grows a small one). */
export function dockAt(item:{x:number;y:number;w:number;h:number},pointer:{x:number;y:number},zoom:number){
  const scale=Math.min(1,DOCK_PX/Math.max(1,Math.max(item.w,item.h)*zoom));
  return {x:pointer.x-item.x,y:pointer.y-item.y,scale};
}
