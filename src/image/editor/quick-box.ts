/* Quick select's press: a click selects the part under the pointer as before; a press that drags draws a rough box, and
   the part finder selects the one object inside it (user 2026-12-11: "the pole in front of the tram" that a point
   missed). The click now lands on release, so a drag can become a box. Kept out of ImageEditor.tsx (at its size limit). */
import {combine,type SelectMode} from "./selection";
import {waitingForRegion,boxRegions,clickRegionIndex,scanSignature,type QuickBox} from "./part-select";
import type {ObjectRegion} from "./region-tools";
import type {Doc} from "./doc";

/** Screen pixels the pointer moves before a press counts as a box rather than a click. */
export const BOX_AFTER_PX=5;
type Point={x:number;y:number};
type Press={start:Point;end:Point;screen:Point;box:boolean;click:()=>void;boxed:(box:QuickBox)=>void;width:number;height:number};
let press:Press|undefined;
let latestPress=0;

/** A box from two corners in document pixels, as 0..1 of the picture, any drag direction. */
export function quickBoxOf(a:Point,b:Point,width:number,height:number):QuickBox{
  const clamp=(value:number)=>Math.min(1,Math.max(0,value));
  return {u0:clamp(Math.min(a.x,b.x)/width),v0:clamp(Math.min(a.y,b.y)/height),u1:clamp(Math.max(a.x,b.x)/width),v1:clamp(Math.max(a.y,b.y)/height)};
}
/** True once the pointer has moved far enough from where it went down to draw a box. */
export const isBoxDrag=(from:Point,to:Point)=>Math.hypot(to.x-from.x,to.y-from.y)>BOX_AFTER_PX;

/** The pointer moved while pressed: true while the press is a box (the caller then skips its own move handling). */
export function moveBox(p:Point,screen:Point){
  if(!press)return false;
  press.end=p;
  if(!press.box&&isBoxDrag(press.screen,screen))press.box=true;
  return press.box;
}
/** The pointer went up: a click selects as before, a box asks for its object. False when no press was open. */
export function endBox(){
  const done=press;press=undefined;
  if(!done)return false;
  const box=quickBoxOf(done.start,done.end,done.width,done.height);
  if(done.box&&box.u1>box.u0&&box.v1>box.v0)done.boxed(box);else done.click();
  return true;
}
export const clearBox=()=>{if(press)latestPress++;press=undefined;};
/** The box being drawn, a dashed accent frame on the stage overlay (the marquee's look). */
export function drawQuickBox(ctx:CanvasRenderingContext2D,area:{left:number;top:number;width:number;height:number}){
  if(!press?.box)return;
  const box=quickBoxOf(press.start,press.end,press.width,press.height);
  const accent=getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()||"#2fa8ff";
  ctx.save();ctx.strokeStyle=accent;ctx.lineWidth=1.5;ctx.setLineDash([6,4]);
  ctx.strokeRect(area.left+box.u0*area.width,area.top+box.v0*area.height,(box.u1-box.u0)*area.width,(box.v1-box.v0)*area.height);
  ctx.restore();
}

type Holder={signature:string;regions:ObjectRegion[];sourceId?:string}|null;
/** Quick select's pointer down: opens a press that ends as a click (the region under the start point) or a box. */
export function quickSelectDown(o:{
  doc:Doc;p:Point;screen:Point;mode:SelectMode;
  holder:()=>Holder;scanning:boolean;hovered:number;level:number;live:()=>Doc|null;
  apply:(doc:Doc)=>void;/** Success only. */toast:(message:string)=>void;/** Nothing was selected: said as a problem, not a toast. */missed:(title:string,text:string)=>void;analyse:()=>Promise<ObjectRegion[]|undefined>;
  scope:{workspaceId:string;projectId:string;workerId:string};
}){
  const {doc,p,mode}=o,signature=scanSignature(doc),ticket=++latestPress;
  const take=(region:ObjectRegion)=>{
    const current=o.live();if(!current||scanSignature(current)!==signature)return;
    o.apply({...current,selection:combine(current,region.canvas,mode)});
    if(region.label)o.toast(`Selected ${region.label}`);
  };
  const select=(regions:ObjectRegion[])=>{
    const current=o.live();if(!current)return;
    const index=clickRegionIndex(regions,p.x,p.y,current.width,current.height,o.hovered,o.level);
    if(index>=0)take(regions[index]);else o.missed("Nothing was selected","No region was found at this point. Click another spot or drag a box around it.");
  };
  const cached=o.holder();
  const outside=p.x<0||p.y<0||p.x>=doc.width||p.y>=doc.height;
  const click=()=>{
    /* A click beside the picture (a box may start there) clears the selection, as with the other tools. */
    if(outside){const current=o.live();if(current?.selection)o.apply({...current,selection:null});return;}
    if(cached?.signature===signature&&(!o.scanning||
      clickRegionIndex(cached.regions,p.x,p.y,doc.width,doc.height,o.hovered,o.level)>=0)){
      select(cached.regions);
      return;
    }
    // Join the running scan. Consume the first matching full-resolution
    // mask without requiring a second click or waiting on unrelated parts.
    let consumed=false;
    const valid=()=>ticket===latestPress&&(!o.scanning||cached===o.holder());
    if(o.scanning&&cached?.signature===signature)waitingForRegion.set(cached.regions,{...p,take:()=>{
      if(!valid())return true;
      if(clickRegionIndex(cached.regions,p.x,p.y,doc.width,doc.height,o.hovered,o.level)<0)return false;
      consumed=true;
      select(cached.regions);
      return true;
    }});
    void o.analyse().then(regions=>{
      if(!valid())return;
      if(cached)waitingForRegion.delete(cached.regions);
      if(!regions||consumed)return;
      const current=o.live();
      if(current&&scanSignature(current)===signature)select(regions);
    });
  };
  const boxed=(box:QuickBox)=>void (async()=>{
    let held=o.holder();
    if(held?.signature!==signature||!held.sourceId){if(!await o.analyse())return;/* a failed analysis has said why */held=o.holder();}
    const found=held?.sourceId?await boxRegions(o.scope,held.sourceId,box,doc.width,doc.height):undefined;
    if(found?.[0])take(found[0]);else o.missed("Nothing was selected","No object was found in the box. Draw it closer around one object.");
  })().catch(()=>o.missed("Nothing was selected","The box could not be read. Draw it again."));
  press={start:p,end:p,screen:o.screen,box:false,click,boxed,width:doc.width,height:doc.height};
}
