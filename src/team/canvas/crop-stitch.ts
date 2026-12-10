/** Crop and stitch for a material drop (user brief 2026-12-01,): a small part is edited in a crop around it
 *  with room for context, scaled up to the model's working size, and the result is put back into the full picture
 *  through the part's softened mask, so fine weave or grain on a thin leg stays sharp. Pure geometry here; the
 *  drawing is in material-drop.ts. */
export type Box={x:number;y:number;w:number;h:number};

/** A part smaller than this share of the picture is edited in a crop. */
export const CROP_BELOW=0.25;
/** Context around the part: this share of its longer side, at least CROP_MIN_PAD pixels. */
export const CROP_PAD=0.35,CROP_MIN_PAD=48;
/** The crop is scaled so its longer side is this many pixels (never scaled down). */
export const CROP_WORK=1024;

/** The box around the part (pixels of the picture), or undefined when the part is large enough to edit whole. */
export function cropFor(part:Box,width:number,height:number):Box|undefined{
  if(part.w<=0||part.h<=0||part.w*part.h>=CROP_BELOW*width*height)return undefined;
  const pad=Math.max(CROP_MIN_PAD,CROP_PAD*Math.max(part.w,part.h));
  const x0=Math.max(0,Math.floor(part.x-pad)),y0=Math.max(0,Math.floor(part.y-pad));
  const x1=Math.min(width,Math.ceil(part.x+part.w+pad)),y1=Math.min(height,Math.ceil(part.y+part.h+pad));
  return {x:x0,y:y0,w:x1-x0,h:y1-y0};
}
/** The working size of a crop: its longer side CROP_WORK pixels, its shape kept. */
export function workSize(crop:Pick<Box,"w"|"h">){
  const scale=Math.max(1,CROP_WORK/Math.max(crop.w,crop.h));
  return {width:Math.round(crop.w*scale),height:Math.round(crop.h*scale),scale};
}
/** The box of the set pixels of an RGBA mask (red above half), or undefined when none is set; `pad` adds room
 *  around it, kept inside the picture. */
export function maskBox(data:ArrayLike<number>,width:number,height:number,pad=0):Box|undefined{
  let x0=width,y0=height,x1=-1,y1=-1;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(data[(y*width+x)*4]>127){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}
  if(x1<0)return undefined;
  const x=Math.max(0,x0-pad),y=Math.max(0,y0-pad);
  return {x,y,w:Math.min(width,x1+1+pad)-x,h:Math.min(height,y1+1+pad)-y};
}
