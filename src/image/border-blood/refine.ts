import {edgeBand,type MaskExtent} from "../part-edge";
import type {GuideSolver} from "../part-clean";

export type BorderRefiner=(rgba:Uint8ClampedArray,picture:Uint8ClampedArray,
  width:number,height:number,box:MaskExtent)=>number|undefined;

type Kernel={
  memory:WebAssembly.Memory;
  __wasm_call_ctors():void;
  blood_alloc(bytes:number,alignment:number):number;
  blood_free(ptr:number,bytes:number):void;
  cf_border(...args:number[]):number;
  cf_guide(...args:number[]):number;
};

/** One reusable arena per worker. Commit the result only after the entire
 * contour succeeded: the caller can always retry the untouched TS mask. */
export function bloodKernels(instance:WebAssembly.Instance){
  const wasm=instance.exports as unknown as Kernel;
  wasm.__wasm_call_ctors();
  let base=0,capacity=0,failed=false;
  function reserve(bytes:number){
    if(bytes>capacity){
      if(base)wasm.blood_free(base,capacity);
      base=wasm.blood_alloc(bytes,16);
      if(!base)throw new Error("Could not allocate contour memory");
      capacity=bytes;
    }
  }
  const guide:GuideSolver=(sp,sr,sg,sb,dist,w,h,rs,band,eps,threshold)=>{
    if(failed||w>512||h>512)return;
    const n=w*h;
    try{
      // Four inputs, two nine-channel scratch planes, five fitted weights
      // and one distance byte per cell. No retained copy after refinement.
      reserve(109*n);
      const data=new Float32Array(wasm.memory.buffer,base,27*n);
      data.set(sp.subarray(0,n));
      data.set(sr.subarray(0,n),n);
      data.set(sg.subarray(0,n),2*n);
      data.set(sb.subarray(0,n),3*n);
      new Uint8Array(wasm.memory.buffer,base+108*n,n).set(dist.subarray(0,n));
      const ok=wasm.cf_guide(base,n,base+4*n,n,base+8*n,n,base+12*n,n,base+108*n,n,
        base+16*n,9*n,base+52*n,9*n,base+88*n,5*n,w,h,rs,band,eps,threshold);
      // Consumed synchronously by guidedSnap before any other arena user.
      if(ok)return new Float32Array(wasm.memory.buffer,base+88*n,5*n);
    }catch{failed=true;}
  };
  const border:BorderRefiner=(rgba,picture,width,height,box)=>{
    const n=width*height;
    if(failed||n>4_194_304||n<1||width>16384||height>16384||
        rgba.length!==4*n||picture.length!==4*n)return;
    if(!box.area)return 0;
    const band=edgeBand(width,height);
    const left=Math.max(0,box.x0-band-1),top=Math.max(0,box.y0-band-1);
    const right=Math.min(width-1,box.x1+band+1),bottom=Math.min(height-1,box.y1+band+1);
    // The FIFO links need one slot per pixel plus 24 head/tail pairs.
    // Dense noisy contours that overflow the bounded frontier fall back.
    const limit=Math.min(n,Math.max(65536,n>>>2));
    const bytes=14*n+48*4+limit*5;
    try{
      reserve(bytes);
      const mask=base+4*n,links=mask+4*n,order=links+(n+48)*4;
      const labels=order+4*limit,flags=labels+n,settled=flags+n;
      new Uint8Array(wasm.memory.buffer,base,4*n).set(picture);
      new Uint8Array(wasm.memory.buffer,mask,4*n).set(rgba);
      const area=wasm.cf_border(base,4*n,mask,4*n,labels,n,flags,n,order,limit,links,n+48,
        settled,limit,width,height,left,top,right,bottom,band,box.area);
      if(area<0||area>n)return;
      rgba.set(new Uint8Array(wasm.memory.buffer,mask,4*n));
      return area;
    }catch{
      failed=true;
      return;
    }
  };
  return {border,guide};
}
