/** Extract › Color: the main colours of a picture, read from its real pixels in the browser
 *  (free and instant, no run). Median cut on the opaque pixels, largest boxes first. */

type Pixel=[number,number,number];
const hex=([r,g,b]:Pixel)=>`#${[r,g,b].map(v=>Math.round(v).toString(16).padStart(2,"0")).join("")}`;

/** Up to `count` colours, the most common first, from RGBA bytes. Near-duplicates are merged. */
export function paletteOf(rgba:ArrayLike<number>,count=6):string[]{
  const pixels:Pixel[]=[];
  for(let i=0;i+3<rgba.length;i+=4)if(rgba[i+3]>=128)pixels.push([rgba[i],rgba[i+1],rgba[i+2]]);
  if(!pixels.length)return [];
  let boxes:Pixel[][]=[pixels];
  while(boxes.length<count*2){
    /* Split the most common box that still holds more than one colour. */
    let index=-1;
    boxes.forEach((box,i)=>{if(box.length>1&&spread(box).range>0&&(index<0||box.length>boxes[index].length))index=i;});
    if(index<0)break;
    const box=boxes[index],{channel}=spread(box);
    const sorted=[...box].sort((a,b)=>a[channel]-b[channel]),middle=sorted.length>>1;
    boxes=[...boxes.slice(0,index),sorted.slice(0,middle),sorted.slice(middle),...boxes.slice(index+1)];
  }
  const colours=boxes.filter(box=>box.length).sort((a,b)=>b.length-a.length).map(box=>({size:box.length,mean:mean(box)}));
  const picked:Pixel[]=[];
  for(const colour of colours){
    if(picked.some(other=>distance(other,colour.mean)<24))continue;
    picked.push(colour.mean);
    if(picked.length===count)break;
  }
  return picked.map(hex);
}

function spread(box:Pixel[]){
  let best=0,range=0;
  for(const channel of [0,1,2]){
    let lo=255,hi=0;for(const p of box){if(p[channel]<lo)lo=p[channel];if(p[channel]>hi)hi=p[channel];}
    if(hi-lo>range){range=hi-lo;best=channel;}
  }
  return {channel:best,range};
}
const mean=(box:Pixel[]):Pixel=>{const s=[0,0,0];for(const p of box){s[0]+=p[0];s[1]+=p[1];s[2]+=p[2];}return [s[0]/box.length,s[1]/box.length,s[2]/box.length];};
const distance=(a:Pixel,b:Pixel)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);

/** Reads a picture's colours by drawing it small on a canvas. */
export async function readPalette(src:string,count=6):Promise<string[]>{
  const image=new Image();image.crossOrigin="anonymous";image.src=src;await image.decode();
  const scale=Math.min(1,96/Math.max(image.naturalWidth,image.naturalHeight)),w=Math.max(1,Math.round(image.naturalWidth*scale)),h=Math.max(1,Math.round(image.naturalHeight*scale));
  const canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;
  const context=canvas.getContext("2d");if(!context)return [];
  context.drawImage(image,0,0,w,h);
  return paletteOf(context.getImageData(0,0,w,h).data,count);
}
