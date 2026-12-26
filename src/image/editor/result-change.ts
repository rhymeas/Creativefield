/** Did an edit really change the selected area? A model can finish and hand the same object back (GitHub issue #2:
 *  "remove" left the floodlight standing). Every model redraws its crop a little, so equal pixels are not the test:
 *  small cells are compared by their mean colour and their contrast, each against the best match within one pixel
 *  (a redraw lands up to a pixel off). One clearly different cell, or two different ones, is a change; so is a light
 *  shift of the whole area. When in doubt the edit counts as changed: a hidden result is worse than a missing hint. */
import {blankCanvas} from "./bitmaps";
import type {Rect} from "./ai";

/** The model handed back the very same pixels: there is nothing to paste. */
export class UnchangedSelection extends Error{constructor(){super("The selection looks unchanged.");}}

export type Pixels={data:ArrayLike<number>;width:number;height:number};
const CELL=8,/** A cell reads as different (0 to 255 per channel). */DIFFERENT=12,/** One such cell is enough. */CLEAR=24,/** Mean of all cells. */OVERALL=4,/** Contrast of a cell. */CONTRAST=6;

function cellStats({data,width,height}:Pixels,x0:number,y0:number,w:number,h:number){
  const mean=[0,0,0];let square=0,n=0;
  for(let y=Math.max(0,y0);y<Math.min(height,y0+h);y++)for(let x=Math.max(0,x0);x<Math.min(width,x0+w);x++){
    const i=(y*width+x)*4,r=data[i],g=data[i+1],b=data[i+2],l=(r+g+b)/3;
    mean[0]+=r;mean[1]+=g;mean[2]+=b;square+=l*l;n++;
  }
  if(!n)return null;
  for(let c=0;c<3;c++)mean[c]/=n;
  const l=(mean[0]+mean[1]+mean[2])/3;
  return {mean,contrast:Math.sqrt(Math.max(0,square/n-l*l))};
}

/** `alpha` (0 to 255 per pixel) is where the result covers the picture; both pictures have the same size. */
export function looksUnchanged(before:Pixels,after:Pixels,alpha:ArrayLike<number>):boolean{
  const {width,height}=before,cell=Math.min(CELL,Math.max(2,Math.floor(Math.min(width,height)/4)));
  let cells=0,different=0,total=0;
  for(let y=0;y<height;y+=cell)for(let x=0;x<width;x+=cell){
    const w=Math.min(cell,width-x),h=Math.min(cell,height-y);let covered=0;
    for(let cy=y;cy<y+h;cy++)for(let cx=x;cx<x+w;cx++)if(alpha[cy*width+cx]>127)covered++;
    if(covered*2<w*h)continue;
    const is=cellStats(after,x,y,w,h)!;let colour=Infinity,contrast=Infinity;
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      const was=cellStats(before,x+dx,y+dy,w,h);if(!was)continue;
      colour=Math.min(colour,Math.max(...was.mean.map((value,c)=>Math.abs(value-is.mean[c]))));
      contrast=Math.min(contrast,Math.abs(was.contrast-is.contrast));
    }
    if(colour>=CLEAR)return false;
    cells++;total+=colour;if(colour>=DIFFERENT||contrast>=CONTRAST)different++;
  }
  return cells>0&&different<2&&total/cells<OVERALL;
}

/** The same question for a finished layer: `flat` is the picture as it was seen, `result` the layer's pixels, either
 *  cut to `bounds` or as large as the picture. Compared at 512 pixels at most, so it costs a few milliseconds at any picture size. */
export function layerLooksUnchanged(flat:HTMLCanvasElement,result:HTMLCanvasElement,bounds:Rect):boolean{
  const scale=Math.min(1,512/Math.max(bounds.w,bounds.h)),w=Math.max(1,Math.round(bounds.w*scale)),h=Math.max(1,Math.round(bounds.h*scale));
  const draw=(paint:(ctx:CanvasRenderingContext2D)=>void)=>{
    const ctx=blankCanvas(w,h).getContext("2d",{willReadFrequently:true})!;ctx.imageSmoothingQuality="high";paint(ctx);
    return {data:ctx.getImageData(0,0,w,h).data,width:w,height:h};
  };
  const under=(ctx:CanvasRenderingContext2D)=>ctx.drawImage(flat,bounds.x,bounds.y,bounds.w,bounds.h,0,0,w,h);
  const whole=result.width===flat.width&&result.height===flat.height;
  const over=(ctx:CanvasRenderingContext2D)=>ctx.drawImage(result,whole?bounds.x:0,whole?bounds.y:0,bounds.w,bounds.h,0,0,w,h);
  const layer=draw(over),alpha=new Uint8Array(w*h);
  for(let i=0;i<alpha.length;i++)alpha[i]=layer.data[i*4+3];
  return looksUnchanged(draw(under),draw(ctx=>{under(ctx);over(ctx);}),alpha);
}
