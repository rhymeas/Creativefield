/** The dot glitter of a part being worked on, wrapped around the part (wrap-dots.ts): a canvas inside
 *  WorkbenchMaskOverlay's fill, drawn at most at WRAP_SIDE px on its longer side and scaled to the frame. Until the
 *  surface is read (a few milliseconds) and when the mask cannot be read, the flat dot matrix stands in. */
import {useEffect,useRef,useState} from "react";
import {drawWrapDots,wrapField,type WrapField} from "./wrap-dots";

const WRAP_SIDE=420;
/** Dot spacing and radius in CSS pixels of the frame, as the flat matrix (14 px, r 1.1). */
const SPACING=14,RADIUS=1.3;

function loadImage(src:string){
  return new Promise<HTMLImageElement>((resolve,reject)=>{const image=new Image();image.decoding="async";image.onload=()=>resolve(image);image.onerror=()=>reject(new Error("image"));image.src=src;});
}
function pixels(image:HTMLImageElement,width:number,height:number,blur=0){
  const canvas=document.createElement("canvas");canvas.width=width;canvas.height=height;
  const c=canvas.getContext("2d",{willReadFrequently:true})!;if(blur)c.filter=`blur(${blur}px)`;c.drawImage(image,0,0,width,height);
  return c.getImageData(0,0,width,height).data;
}
const inkOf=(element:Element):[number,number,number]=>{const m=/rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(element).color);return m?[+m[1],+m[2],+m[3]]:[255,255,255];};

export function WrapDots({mask,photo}:{mask:string;photo?:string}){
  const canvas=useRef<HTMLCanvasElement>(null),[field,setField]=useState<WrapField|null>(null);
  useEffect(()=>{
    let live=true;const element=canvas.current;if(!element)return;
    const box=element.parentElement!.getBoundingClientRect(),scale=Math.min(1,WRAP_SIDE/Math.max(1,box.width,box.height));
    const width=Math.max(8,Math.round(box.width*scale)),height=Math.max(8,Math.round(box.height*scale));
    void (async()=>{
      const [maskImage,photoImage]=await Promise.all([loadImage(mask),photo?loadImage(photo).catch(()=>undefined):Promise.resolve(undefined)]);
      const m=pixels(maskImage,width,height),alpha=new Uint8Array(width*height);
      for(let i=0;i<alpha.length;i++)alpha[i]=m[i*4];
      let shade:Float32Array|undefined;
      if(photoImage){const p=pixels(photoImage,width,height,Math.max(1,Math.round(width/120)));shade=new Float32Array(width*height);for(let i=0;i<shade.length;i++)shade[i]=(0.299*p[i*4]+0.587*p[i*4+1]+0.114*p[i*4+2])/255;}
      const made=wrapField(alpha,width,height,shade);
      if(live)setField(made);
    })().catch(()=>{});
    return()=>{live=false;};
  },[mask,photo]);
  useEffect(()=>{
    const element=canvas.current;if(!element||!field)return;
    element.width=field.width;element.height=field.height;
    const c=element.getContext("2d")!,frame=c.createImageData(field.width,field.height),ink=inkOf(element);
    const css=element.getBoundingClientRect().width||field.width,scale=field.width/css,spacing=SPACING*scale,radius=RADIUS*scale;
    const still=matchMedia("(prefers-reduced-motion: reduce)").matches;
    let handle=0,last=0;const start=performance.now();
    const draw=(now:number)=>{
      /* About 30 frames a second is enough for a glitter. */
      if(now-last>=33){last=now;const t=(now-start)/1000;drawWrapDots(field,frame.data,ink,spacing,radius,t*spacing*2/1.2,t);c.putImageData(frame,0,0);}
      if(!still)handle=requestAnimationFrame(draw);
    };
    handle=requestAnimationFrame(draw);
    return()=>cancelAnimationFrame(handle);
  },[field]);
  return <>{!field&&<span className="ds-wb-maskhi__glitter"/>}<canvas ref={canvas} className="ds-wb-maskhi__wrap" aria-hidden/></>;
}
