/** One part of a part map drawn as the lit part's mask: white on black, from the part's outline (part-outline.ts:
 *  straight runs and real corners, no pixel steps; user 2026-12-03: a coarse map's steps showed on a lampshade), at least
 *  1024 a side whatever the map's size, `grow` pixels (of a 1024 map) past the part with sharp joins, its edge only the
 *  path's anti-aliasing, the part laid onto the picture's edges first (part-edge.ts). Runs in the part worker (part-work.worker.ts), or on the page where no worker exists. */
import type {PartMap} from "./part-map";
import {snappedShape} from "./part-edge";
import {partOutline} from "./part-outline";

/** Exact vector luminance mask for CSS `mask-image`: the same `partOutline(partShape(map, part))` geometry without
 *  rasterizing or PNG-encoding a 1024 x 1024 bitmap on hover (< 0.5 ms vs ~50-100 ms per part). */
export function partMaskSvg(map:PartMap,part:number,grow:number):string{
  const side=Math.max(1024,map.size),scale=side/map.size,px=side/1024,r=(n:number)=>+n.toFixed(2);
  let d="";
  for(const loop of partOutline(snappedShape(map,part),map.size)){
    if(loop.length<4)continue;
    d+=`M${r(loop[0]*scale)} ${r(loop[1]*scale)}`;
    for(let i=2;i<loop.length;i+=2)d+=`L${r(loop[i]*scale)} ${r(loop[i+1]*scale)}`;
    d+="Z";
  }
  const stroke=r(2*grow*px);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" viewBox="0 0 ${side} ${side}" preserveAspectRatio="none"><rect width="${side}" height="${side}" fill="#000"/>${d?`<path d="${d}" fill="#fff" fill-rule="evenodd" stroke="#fff" stroke-width="${stroke}" stroke-linejoin="miter"/>`:""}</svg>`;
}

export function drawPartMask(map:PartMap,part:number,grow:number):OffscreenCanvas{
  const side=Math.max(1024,map.size),scale=side/map.size,px=side/1024;
  const canvas=new OffscreenCanvas(side,side),c=canvas.getContext("2d")!;
  c.fillStyle="#000";c.fillRect(0,0,side,side);
  c.beginPath();
  for(const loop of partOutline(snappedShape(map,part),map.size)){c.moveTo(loop[0]*scale,loop[1]*scale);for(let i=2;i<loop.length;i+=2)c.lineTo(loop[i]*scale,loop[i+1]*scale);c.closePath();}
  c.fillStyle=c.strokeStyle="#fff";c.lineJoin="miter";c.lineWidth=2*grow*px;
  c.fill("evenodd");c.stroke();
  return canvas;
}
