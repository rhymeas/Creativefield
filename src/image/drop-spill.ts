/** Whether a material drop's answer ran past its part. The edit may change the allow mask; what lies in it
 *  but more than a few pixels away from the part itself (the neighbour) should still look as before. */
import {edt2d} from "./seamless-composite";

/** `opening` drops the part's thin spurs before its solid pieces are taken, `grow` is the room left around them,
 *  `changed` the level step that counts as repainted, `limit` the share of the ring above which the drop is drawn again.
 *  A piece of `minRing` pixels or more of which less than `filled` moved by `touched` levels was not drawn at all. */
export const SPILL={opening:4,grow:6,changed:25,limit:0.05,minRing:200,filled:0.25,touched:10};

/** Distance from every pixel to the nearest set one. */
const from=(mask:Uint8Array,width:number,height:number)=>edt2d(mask,width,height);
/** The part without its thin spurs: every solid piece of it (a sofa's two cushions are one part). */
function solidPart(part:ArrayLike<number>,width:number,height:number):Uint8Array{
  const total=width*height,outside=new Uint8Array(total),inside=new Uint8Array(total);
  for(let i=0;i<total;i++){inside[i]=part[i*4]>127?1:0;outside[i]=1-inside[i];}
  const depth=from(outside,width,height),eroded=new Uint8Array(total);
  for(let i=0;i<total;i++)eroded[i]=depth[i]>SPILL.opening?1:0;
  const back=from(eroded,width,height),opened=new Uint8Array(total);
  for(let i=0;i<total;i++)opened[i]=inside[i]&&back[i]<=SPILL.opening?1:0;
  return opened.includes(1)?opened:inside;
}
const step=(a:ArrayLike<number>,b:ArrayLike<number>,p:number)=>(Math.abs(a[p]-b[p])+Math.abs(a[p+1]-b[p+1])+Math.abs(a[p+2]-b[p+2]))/3;

/** Whether the answer left a whole piece of the part as it was (one of two cushions not recoloured). */
export function missedPiece(answer:ArrayLike<number>,original:ArrayLike<number>,part:ArrayLike<number>,width:number,height:number):boolean{
  const total=width*height,solid=solidPart(part,width,height),seen=new Uint8Array(total);
  for(let start=0;start<total;start++){
    if(!solid[start]||seen[start])continue;
    const piece=[start];seen[start]=1;let moved=0;
    for(let at=0;at<piece.length;at++){
      const k=piece[at],x=k%width;
      if(step(answer,original,k*4)>SPILL.touched)moved++;
      for(const j of [x>0?k-1:-1,x<width-1?k+1:-1,k-width,k+width])if(j>=0&&j<total&&solid[j]&&!seen[j]){seen[j]=1;piece.push(j);}
    }
    if(piece.length>=SPILL.minRing&&moved<piece.length*SPILL.filled)return true;
  }
  return false;
}

/** The share (0..1) of the ring around the part that the answer repainted. `answer` and `original` are RGBA of the same
 *  size; `part` and `allow` are RGBA masks read on red. A ring too small to judge counts as 0. */
export function spillShare(answer:ArrayLike<number>,original:ArrayLike<number>,part:ArrayLike<number>,allow:ArrayLike<number>,width:number,height:number):number{
  const total=width*height,near=from(solidPart(part,width,height),width,height),room=new Uint8Array(total);
  for(let i=0;i<total;i++)room[i]=near[i]<=SPILL.grow?1:0;
  let ring=0,changed=0;
  for(let i=0;i<total;i++){
    const p=i*4;
    if(room[i]||allow[p]<=127||original[p+3]<=250)continue;
    ring++;
    if(step(answer,original,p)>SPILL.changed)changed++;
  }
  return ring<SPILL.minRing?0:changed/ring;
}
