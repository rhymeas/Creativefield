/* The pixel work of an exact colour (server/exact-recolour.ts), run in its own thread (exact-recolour-thread.mjs): a large photo takes seconds, and the
   server has to keep answering meanwhile. Answers {png,width,height}, or {} when the result would not be good enough. */
import sharp from "sharp";
import {hexToOklab,mainPaintColour,recolorPartOklab} from "../src/image/oklab";

export type PaintJob={source:Uint8Array;masks:string[];hex:string};
export type Painted={png?:Uint8Array;width?:number;height?:number};
const MIN_COVER=0.0005,MAX_COVER=0.85;
/** How far the object's main colour may stay from the colour asked for (OKLab): a black chair cannot become white by
    recolouring, that is a job for the AI edit. */
const MAX_LIGHTNESS_MISS=0.18,MAX_COLOUR_MISS=0.07;

export async function paintExactColour({source,masks,hex}:PaintJob):Promise<Painted>{
  const {hasAlpha}=await sharp(source).metadata();
  const {data,info:{width,height}}=await sharp(source).rotate().toColourspace("srgb").ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const mask=new Uint8Array(width*height);
  for(const one of masks){
    /* Opaque white on black: the grey value is the mask. */
    const layer=await sharp(Buffer.from(one,"base64")).resize(width,height,{fit:"fill"}).extractChannel(0).raw().toBuffer();
    for(let i=0;i<mask.length;i++)if(layer[i]>mask[i])mask[i]=layer[i];
  }
  const inside=Float32Array.from(mask,value=>value/255);
  let covered=0;for(const value of inside)if(value>0.5)covered++;
  if(covered<mask.length*MIN_COVER||covered>mask.length*MAX_COVER)return {};
  const painted=recolorPartOklab(new Uint8ClampedArray(data.buffer,data.byteOffset,data.length),mask,width,height,hex);
  const reached=mainPaintColour(painted,inside),wanted=hexToOklab(hex);
  if(!reached||Math.abs(reached[0]-wanted[0])>MAX_LIGHTNESS_MISS||Math.hypot(reached[1]-wanted[1],reached[2]-wanted[2])>MAX_COLOUR_MISS)return {};
  const image=sharp(Buffer.from(painted.buffer),{raw:{width,height,channels:4}});
  return {png:await (hasAlpha?image:image.removeAlpha()).png().toBuffer(),width,height};
}
