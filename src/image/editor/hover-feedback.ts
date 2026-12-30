import {previewLayer} from "../drop-preview";
/* Quick select's "analysing" light (user 2026-12-10: "some sort of analysing feedback when I hover over a section").
   While the whole picture is read, a light band sweeps all of it; while SAM reads the point under the resting pointer
   (0.1 s to a few seconds), the same band sweeps only that section: the part lit there now, or a small round patch at
   the pointer until a part is known. Answers that come back at once show nothing (no flicker). Drawn on the overlay. */
import {pendingPoint,tintedRegion} from "./part-select";
import type {ObjectRegion} from "./region-tools";
import {drawSelectionShimmer} from "./mask-outline";
import {prepareOverlay} from "./stage-overlay";
import {drawQuickBox} from "./quick-box";

/** A point answer shorter than this shows no light. */
const SHOW_AFTER_MS=150;
/** Radius (screen pixels) of the patch lit at the pointer before any part is known there. */
const PATCH_RADIUS=36;

type Area={left:number;top:number;width:number;height:number};

/** The analysing band: a soft white stripe (`half` pixels each side of its middle) crossing `area` from left to right
 *  every 1.4 s; `floor` is the white left everywhere else. */
export function drawAnalysingSheen(ctx:CanvasRenderingContext2D,area:Area,now:number,strength=.22,floor=0,half=110){
  const {left,top,width,height}=area,sweep=left-half-10+((now/1400)%1)*(width+2*half+20);
  const sheen=ctx.createLinearGradient(sweep-half,0,sweep+half,0);
  sheen.addColorStop(0,`rgba(255,255,255,${floor})`);sheen.addColorStop(.5,`rgba(255,255,255,${strength})`);sheen.addColorStop(1,`rgba(255,255,255,${floor})`);
  ctx.fillStyle=sheen;ctx.fillRect(left,top,width,height);
}

/** A region's box (0..1 of the picture), found once: the band crosses the section, not the whole picture. */
const boxes=new WeakMap<ObjectRegion,{u0:number;v0:number;u1:number;v1:number}>();
function boxOf(region:ObjectRegion){
  const known=boxes.get(region);if(known)return known;
  const {width,height}=region.canvas,{alpha}=region;let x0=width,y0=height,x1=0,y1=0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(alpha[(y*width+x)*4+3]>127){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}
  const box=x1<x0?{u0:0,v0:0,u1:1,v1:1}:{u0:x0/width,v0:y0/height,u1:(x1+1)/width,v1:(y1+1)/height};
  boxes.set(region,box);return box;
}

let scratch:HTMLCanvasElement|undefined;
/** The band over the section being read (the hovered region, drawn into `area`), while a point is read. */
export function drawPointAnalysing(ctx:CanvasRenderingContext2D,area:Area,region:ObjectRegion|undefined,now:number){
  const point=pendingPoint();
  if(!point||now-point.since<SHOW_AFTER_MS)return;
  const target=ctx.canvas as HTMLCanvasElement;
  scratch??=document.createElement("canvas");
  if(scratch.width!==target.width||scratch.height!==target.height){scratch.width=target.width;scratch.height=target.height;}
  const s=scratch.getContext("2d")!;
  s.setTransform(1,0,0,1,0,0);s.clearRect(0,0,scratch.width,scratch.height);s.setTransform(ctx.getTransform());
  let section:Area;
  if(point.box){
    /* A drawn box: the sheen sweeps the box itself while its object is found. */
    const box=point.box;
    section={left:area.left+box.u0*area.width,top:area.top+box.v0*area.height,width:(box.u1-box.u0)*area.width,height:(box.v1-box.v0)*area.height};
    s.fillStyle="rgba(255,255,255,.55)";s.fillRect(section.left,section.top,section.width,section.height);
  }else if(region){
    s.drawImage(region.canvas,area.left,area.top,area.width,area.height);
    const box=boxOf(region);
    section={left:area.left+box.u0*area.width,top:area.top+box.v0*area.height,width:(box.u1-box.u0)*area.width,height:(box.v1-box.v0)*area.height};
  }else{
    const x=area.left+point.u*area.width,y=area.top+point.v*area.height,glow=s.createRadialGradient(x,y,0,x,y,PATCH_RADIUS);
    glow.addColorStop(0,"rgba(255,255,255,1)");glow.addColorStop(1,"rgba(255,255,255,0)");
    s.fillStyle=glow;s.fillRect(x-PATCH_RADIUS,y-PATCH_RADIUS,2*PATCH_RADIUS,2*PATCH_RADIUS);
    section={left:x-PATCH_RADIUS,top:y-PATCH_RADIUS,width:2*PATCH_RADIUS,height:2*PATCH_RADIUS};
  }
  /* The band, shaped by the section (it lies inside its box); a faint wash keeps it lit between two passes. */
  s.globalCompositeOperation="source-in";
  drawAnalysingSheen(s,section,now,.5,.1,Math.max(18,section.width*.22));
  s.globalCompositeOperation="source-over";
  ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(scratch,0,0);ctx.restore();
}

/** One frame of Quick select's overlay: the whole-picture sheen while it is read, the hovered part tinted (with the
 *  material-drop shimmer while a material is dragged), the point's analysing light and a box being drawn. */
export function drawQuickOverlay(o:{overlay:HTMLCanvasElement;stage:HTMLElement;canvas:HTMLElement;doc:{width:number;height:number};hovered:ObjectRegion|undefined;analysing:boolean;dragging:boolean;now:number}){
  const {ctx,canvasRect,left,top}=prepareOverlay(o.overlay,o.stage,o.canvas),scale=canvasRect.width/Math.max(1,o.doc.width);
  const area={left,top,width:canvasRect.width,height:canvasRect.height};
  if(o.analysing)drawAnalysingSheen(ctx,area,o.now);
  if(o.hovered){
    const accent=getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()||"#2fa8ff";
    ctx.save();ctx.translate(left,top);ctx.scale(scale*o.doc.width/o.hovered.canvas.width,scale*o.doc.height/o.hovered.canvas.height);
    const proxy=o.dragging&&previewLayer(o.hovered.canvas);
    ctx.globalAlpha=proxy?.55:o.dragging?.2:.42;
    if(proxy)ctx.drawImage(proxy,0,0,o.hovered.canvas.width,o.hovered.canvas.height);
    else ctx.drawImage(tintedRegion(o.hovered,accent),0,0);
    if(o.dragging)drawSelectionShimmer(ctx,o.hovered.canvas,0,o.doc.width/Math.max(1,canvasRect.width),accent);
    ctx.restore();
  }
  if(!o.analysing&&!o.dragging)drawPointAnalysing(ctx,area,o.hovered,o.now);
  drawQuickBox(ctx,area);
}
