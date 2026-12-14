/* Edge hints for the Workbench canvas (rule 81, user 2026-12-14): a result being made, or just made, outside the view
   gets one small chip at the edge of the stage, its arrow pointing at it; a click brings it into view. Screen space:
   the caller passes each target's box on screen; a target on screen shows nothing. */
import {ArrowUp} from "lucide-react";

export type WorkbenchEdgeTarget={id:string;label:string;/** On screen, in stage pixels. */box:{x:number;y:number;w:number;h:number}};

const INSET=16;

/** Where a target's chip sits: on the line from the stage's centre to the target's centre, where it meets the stage's
 *  edge (inset); the edge it sits on, so the chip hangs inward from that point and its arrow leads; and the arrow's angle
 *  in degrees (0 points up). Null when the target is on screen. */
export function edgeSpot(box:WorkbenchEdgeTarget["box"],size:{w:number;h:number},inset=INSET){
  if(box.x+box.w>0&&box.x<size.w&&box.y+box.h>0&&box.y<size.h)return null;
  const cx=size.w/2,cy=size.h/2,tx=box.x+box.w/2-cx,ty=box.y+box.h/2-cy;
  const sx=tx?(size.w/2-inset)/Math.abs(tx):Infinity,sy=ty?(size.h/2-inset)/Math.abs(ty):Infinity,s=Math.min(sx,sy);
  const side:"left"|"right"|"top"|"bottom"=sx<=sy?(tx>0?"right":"left"):(ty>0?"bottom":"top");
  return {x:cx+tx*s,y:cy+ty*s,side,angle:Math.atan2(tx,-ty)*180/Math.PI};
}

export function WorkbenchEdgeHints({targets,size,onGo}:{targets:readonly WorkbenchEdgeTarget[];size:{w:number;h:number};onGo:(id:string)=>void}){
  const shown=targets.map(target=>({target,spot:edgeSpot(target.box,size)})).filter(one=>one.spot).slice(0,4);
  if(!shown.length)return null;
  return <>{shown.map(({target,spot})=><button key={target.id} type="button" className={`ds-wb-edgehint ds-wb-edgehint--${spot!.side}`} style={{left:spot!.x,top:spot!.y}}
    aria-label={`${target.label}: show it`} title={`${target.label}: show it`} onPointerDown={event=>event.stopPropagation()} onClick={()=>onGo(target.id)}>
    <ArrowUp size={14} style={{transform:`rotate(${spot!.angle}deg)`}} aria-hidden/><span>{target.label}</span>
  </button>)}</>;
}
