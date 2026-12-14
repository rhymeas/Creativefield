/** Corner resizing on the board (rule 81): one thing by its own corner, or every picked thing at once, scaled around
 *  the far corner of the box around them (user 2026-12-14: "multi selected elements scaling all together"). */
export type Corner="nw"|"ne"|"sw"|"se";
export type Box={x:number;y:number;w:number;h:number};
/** Nothing gets smaller than this on a side (world units). */
export const MIN_SIDE=48;

/** One box dragged by a corner by (dx, dy); `keep` keeps its shape (pictures, clips, 3D cards). */
export function resizeBox(box:Box,corner:Corner,dx:number,dy:number,keep:boolean):Box{
  const left=corner.endsWith("w"),top=corner.startsWith("n");
  let w=Math.max(MIN_SIDE,box.w+(left?-dx:dx)),h=Math.max(MIN_SIDE,box.h+(top?-dy:dy));
  if(keep){const ratio=box.w/box.h;if(Math.abs(dx)>=Math.abs(dy))h=w/ratio;else w=h*ratio;}
  return {x:Math.round(left?box.x+box.w-w:box.x),y:Math.round(top?box.y+box.h-h:box.y),w:Math.round(w),h:Math.round(h)};
}

/** A picked thing in a group resize. `fixed`: a block sizes itself from its fields, so it only moves with the group. */
export type GroupPart=Box&{id:string;fixed?:boolean};

/** Every part scaled by one factor around the group box's corner opposite `corner`, so they keep their layout and
 *  shapes. The factor follows the larger pointer move; no scaled part gets a side under MIN_SIDE. */
export function scaleGroup(parts:readonly GroupPart[],corner:Corner,dx:number,dy:number):GroupPart[]{
  if(!parts.length)return [];
  const x=Math.min(...parts.map(p=>p.x)),y=Math.min(...parts.map(p=>p.y));
  const w=Math.max(...parts.map(p=>p.x+p.w))-x,h=Math.max(...parts.map(p=>p.y+p.h))-y;
  const left=corner.endsWith("w"),top=corner.startsWith("n");
  const sx=(w+(left?-dx:dx))/w,sy=(h+(top?-dy:dy))/h;
  const sides=parts.filter(p=>!p.fixed).flatMap(p=>[p.w,p.h]);
  const floor=sides.length?MIN_SIDE/Math.min(...sides):0.05;
  const s=Math.max(floor,Math.abs(dx)>=Math.abs(dy)?sx:sy);
  const ax=left?x+w:x,ay=top?y+h:y;
  return parts.map(p=>{
    if(p.fixed){/* Its centre moves with the group; its size stays. */
      const cx=ax+(p.x+p.w/2-ax)*s,cy=ay+(p.y+p.h/2-ay)*s;
      return {...p,x:Math.round(cx-p.w/2),y:Math.round(cy-p.h/2)};
    }
    return {...p,x:Math.round(ax+(p.x-ax)*s),y:Math.round(ay+(p.y-ay)*s),w:Math.round(p.w*s),h:Math.round(p.h*s)};
  });
}
