/** Quick crop's shapes (user 2026-12-02: "quick crop should show options for cropping"). A box is 0..1 of the
 *  picture; a ratio is the crop's width / height in pixels, so it is converted with the picture's own shape. */
export type CropBox={x:number;y:number;w:number;h:number};
export const CROP_RATIOS=["Free","Original","1:1","4:5","3:4","16:9","9:16"] as const;
export type CropRatio=typeof CROP_RATIOS[number];

/** The crop's width / height in pixels, or undefined for a free crop. */
export function ratioOf(ratio:CropRatio,width:number,height:number):number|undefined{
  if(ratio==="Free")return undefined;
  if(ratio==="Original")return width/height;
  const [w,h]=ratio.split(":").map(Number);return w/h;
}
/** The largest box of that shape inside 90 % of the picture, centred (what a ratio choice starts with). */
export function fitCrop(ratio:number|undefined,width:number,height:number):CropBox{
  if(!ratio)return {x:.05,y:.05,w:.9,h:.9};
  const shape=ratio*height/width;let w=.9,h=w/shape;
  if(h>.9){h=.9;w=h*shape;}
  return {x:(1-w)/2,y:(1-h)/2,w,h};
}
/** A drag from `from` to `to` (0..1): free, or held to the ratio (the longer pull sets the size), kept inside the picture. */
export function dragCrop(from:{x:number;y:number},to:{x:number;y:number},ratio:number|undefined,width:number,height:number):CropBox{
  if(!ratio)return {x:Math.min(from.x,to.x),y:Math.min(from.y,to.y),w:Math.abs(from.x-to.x),h:Math.abs(from.y-to.y)};
  const shape=ratio*height/width,sx=to.x>=from.x?1:-1,sy=to.y>=from.y?1:-1;
  let w=Math.abs(to.x-from.x),h=Math.abs(to.y-from.y);
  if(w/shape>=h)h=w/shape;else w=h*shape;
  const roomX=sx>0?1-from.x:from.x,roomY=sy>0?1-from.y:from.y;
  if(w>roomX){w=roomX;h=w/shape;}
  if(h>roomY){h=roomY;w=h*shape;}
  return {x:sx>0?from.x:from.x-w,y:sy>0?from.y:from.y-h,w,h};
}
