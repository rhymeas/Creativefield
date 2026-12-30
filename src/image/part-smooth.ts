/* A part at a picture's size without saw teeth (user 2026-12-10: "not a saw tooth border" on a hovered person).
   partAlpha samples the part's grid (512 or 1024 a side) bilinearly and cuts at one half: every grid cell's corner
   shows as a step of 2 to 4 picture pixels wherever the picture has no edge for the snap to follow (a blurred person,
   a soft background). Here the grid shape is first softened twice with a 3 x 3 box (a small tent, about one cell):
   its one-half line runs through the steps' middles, a curve instead of a staircase. Each picture pixel then gets
   an alpha from how far it lies from that line, so the edge is anti-aliased like a drawn path. Pure arithmetic, no
   canvas readback: hovering stays as fast as before (partAlpha's own reason). */
import {partShape,type PartMap} from "./part-map";
import {snapEdge} from "./part-edge";
import {applyPhotoAlpha} from "./part-photo-map";

/** The part's grid shape softened (values 0..1), cached per map and part: hovering asks again and again. */
const softened=new WeakMap<PartMap,Map<number,Float32Array>>();
function softShape(map:PartMap,part:number):Float32Array{
  let parts=softened.get(map);if(!parts){parts=new Map();softened.set(map,parts);}
  const known=parts.get(part);if(known)return known;
  const {size}=map,shape=partShape(map,part);
  const a=Float32Array.from(shape),b=new Float32Array(a.length);
  for(let pass=0;pass<2;pass++){
    for(let y=0;y<size;y++){const row=y*size;for(let x=0;x<size;x++){
      const l=x>0?a[row+x-1]:a[row+x],r=x<size-1?a[row+x+1]:a[row+x];b[row+x]=(l+a[row+x]+r)/3;}}
    for(let y=0;y<size;y++){const up=y>0?(y-1)*size:y*size,dn=y<size-1?(y+1)*size:y*size,row=y*size;
      for(let x=0;x<size;x++)a[row+x]=(b[up+x]+b[row+x]+b[dn+x])/3;}
  }
  // A one-cell stem falls below half coverage after two tent passes.
  // Keep only narrow runs confirmed by the guide on both flanks.
  if(map.guide?.length===shape.length*4)preserveFineRuns(a,shape,map.guide,size);
  parts.set(part,a);
  return a;
}

function preserveFineRuns(soft:Float32Array,shape:Uint8Array,guide:Uint8ClampedArray,size:number){
  const contrast=(i:number,j:number)=>{
    const p=4*i,q=4*j;
    return Math.abs(guide[p]-guide[q])+Math.abs(guide[p+1]-guide[q+1])+Math.abs(guide[p+2]-guide[q+2]);
  };
  const keep=(i:number,step:number,along:number)=>{
    const value=shape[i],before=i-step;
    if(shape[before]===value||shape[i-along]!==value||shape[i+along]!==value)return;
    // A long edge and a single noisy pixel both fail this test.
    let end=i+step;
    if(shape[end]===value)end+=step;
    if(shape[end]===value)end+=step;
    if(shape[end]===value||contrast(before,i)<90||contrast(end-step,end)<90)return;
    for(let k=before;k<=end;k+=step)soft[k]=shape[k];
  };
  for(let y=1;y<size-1;y++)for(let x=1,i=y*size+1;x<size-1;x++,i++){
    if(soft[i]===0||soft[i]===1)continue;
    if(x+3<size&&shape[i-1]!==shape[i])keep(i,1,size);
    if(y+3<size&&shape[i-size]!==shape[i])keep(i,size,1);
  }
}

/** One part at a picture's size as white RGBA whose alpha is the part with a smooth, anti-aliased edge; `area` counts
 *  the pixels at least half inside. Same shape and place as partAlpha, without its grid steps. */
export function partAlphaSmooth(map:PartMap,part:number,width:number,height:number):{rgba:Uint8ClampedArray;area:number}{
  const {size}=map,soft=softShape(map,part);
  const rgba=new Uint8ClampedArray(width*height*4);
  /* Across an edge the softened value climbs from 0 to 1 over about 1.5 cells (the tent): in picture pixels that is
     1.5 x the cells' size. `sharp` turns the value into an alpha that ramps over one picture pixel. */
  const sharp=Math.max(1,1.5*Math.min(width,height)/size);
  const axis=(n:number)=>{const lo=new Int32Array(n),hi=new Int32Array(n),f=new Float32Array(n);
    for(let i=0;i<n;i++){const s=Math.min(size-1,Math.max(0,(i+0.5)*size/n-0.5)),c=Math.floor(s);lo[i]=c;hi[i]=Math.min(size-1,c+1);f[i]=s-c;}return {lo,hi,f};};
  const xs=axis(width),ys=axis(height);let area=0;
  const words=new Uint32Array(rgba.buffer);
  const little=new Uint8Array(new Uint32Array([1]).buffer)[0]===1;
  for(let y=0;y<height;y++){
    const r0=ys.lo[y]*size,r1=ys.hi[y]*size,fy=ys.f[y];
    for(let x=0;x<width;x++){
      const x0=xs.lo[x],x1=xs.hi[x],fx=xs.f[x];
      const a=soft[r0+x0],b=soft[r0+x1],c=soft[r1+x0],d=soft[r1+x1];
      let alpha:number;
      if(a===b&&a===c&&a===d&&(a===0||a===1)){
        alpha=a*255;
      }else{
        const v=(a*(1-fx)+b*fx)*(1-fy)+(c*(1-fx)+d*fx)*fy;
        alpha=Math.round(Math.max(0,Math.min(1,0.5+(v-0.5)*sharp))*255);
      }
      words[y*width+x]=little?(alpha<<24)|0xffffff:0xffffff00|alpha;
      if(alpha>127)area++;
    }
  }
  return {rgba,area};
}

/** Lays a smooth part onto the picture's edges (part-edge.ts) and keeps its anti-aliasing wherever the snap left the
 *  side alone; only pixels the snap moved get its hard 0 or 255. Returns the area (pixels at least half inside). */
export function snapSmooth(rgba:Uint8ClampedArray,picture:ArrayLike<number>,width:number,height:number):number{
  // Only the watershed band ever changes. Preserve fractional coverage in place
  // instead of copying, restoring and counting the entire image a second time.
  return snapEdge(rgba,picture,width,height,undefined,true);
}

/** One part as a mask at a picture's size: the quick-select shape (smooth, anti-aliased, laid onto the picture's own
 *  edges when `picture` is given). The one shape every workspace uses for a picked part: FotoField quick select, the
 *  canvas and chat material drop (its drop mask and colour swatch). User 2026-12-14: a feature built in one workspace is
 *  the same module in every other; the canvas drop had its own stepped version (partAlpha + snapEdge). */
export function partMaskAt(map:PartMap,part:number,width:number,height:number,picture?:ArrayLike<number>):{rgba:Uint8ClampedArray;area:number}{
  if(map.photo && (map.photo.native||map.photo.channels[part]>0)){
    const rgba=new Uint8ClampedArray(width*height*4).fill(255);
    return {rgba,area:applyPhotoAlpha(map,part,width,height,rgba)};
  }
  const scaled=partAlphaSmooth(map,part,width,height);
  if(picture&&picture.length===width*height*4)scaled.area=snapEdge(scaled.rgba,picture,width,height,undefined,true,true);
  if(map.photo)scaled.area=applyPhotoAlpha(map,part,width,height,scaled.rgba);
  return scaled;
}
