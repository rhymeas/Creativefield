/** One part of a part map drawn as the lit part's mask: white on black, from the part's outline (part-outline.ts:
 *  straight runs and real corners, no pixel steps; user 2026-12-03: a coarse map's steps showed on a lampshade), at least
 *  1024 a side whatever the map's size, `grow` pixels (of a 1024 map) past the part with sharp joins, its edge only the
 *  path's anti-aliasing. Runs in the part worker (part-work.worker.ts), or on the page where no worker exists. */
import {partShape,type PartMap} from "./part-map";
import {partOutline} from "./part-outline";

export function drawPartMask(map:PartMap,part:number,grow:number):OffscreenCanvas{
  const side=Math.max(1024,map.size),scale=side/map.size,px=side/1024;
  const canvas=new OffscreenCanvas(side,side),c=canvas.getContext("2d")!;
  c.fillStyle="#000";c.fillRect(0,0,side,side);
  c.beginPath();
  for(const loop of partOutline(partShape(map,part),map.size)){c.moveTo(loop[0]*scale,loop[1]*scale);for(let i=2;i<loop.length;i+=2)c.lineTo(loop[i]*scale,loop[i+1]*scale);c.closePath();}
  c.fillStyle=c.strokeStyle="#fff";c.lineJoin="miter";c.lineWidth=2*grow*px;
  c.fill("evenodd");c.stroke();
  return canvas;
}
