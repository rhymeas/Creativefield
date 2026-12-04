/** Extract › Color: the main colours of a picture, read from its real pixels in the browser
 *  (free and instant, no run). Perceptual OKLab weighted k-means++ on opaque pixels, heaviest clusters first. */
import {extractPaletteOklab} from "../../image/oklab";

/** Up to `count` colours, the most common first, from RGBA bytes. Perceptually close duplicates are merged. */
export function paletteOf(rgba:ArrayLike<number>,count=6):string[]{
  return extractPaletteOklab(rgba,count);
}

/** Reads a picture's colours by drawing it small on a canvas. */
export async function readPalette(src:string,count=6):Promise<string[]>{
  const image=new Image();image.crossOrigin="anonymous";image.src=src;await image.decode();
  const scale=Math.min(1,96/Math.max(image.naturalWidth,image.naturalHeight)),w=Math.max(1,Math.round(image.naturalWidth*scale)),h=Math.max(1,Math.round(image.naturalHeight*scale));
  const canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;
  const context=canvas.getContext("2d");if(!context)return [];
  context.drawImage(image,0,0,w,h);
  return paletteOf(context.getImageData(0,0,w,h).data,count);
}
