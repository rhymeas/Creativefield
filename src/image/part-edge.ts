/** A part's edge laid onto the picture's own edges at full size (user 2026-12-10: "why does the outline wobble beside a
 *  clear straight contrast line?"). SAM decides a mask on a 256 grid, the part map holds it at 512 or 1024 squared, and the
 *  region is scaled up to the picture: every step can move the edge a few picture pixels off the line it should follow.
 *
 *  Marker-controlled watershed in a narrow band (Beucher and Meyer, "The morphological approach to segmentation: the
 *  watershed transformation", 1993): pixels well inside the mask and well outside it are sure; the band of uncertain pixels
 *  between them is flooded from both sides, lowest picture contrast first, so the two floods meet on the strongest edge
 *  in the band: a panel seam, a contrast step, a thin dark line. Where the band holds no edge the flood meets about where
 *  the mask was. Runs in a band of a few pixels, so it costs a few milliseconds per part. */
import {partShape,type PartMap} from "./part-map";

/** Band half-width in picture pixels, from the picture's longer side: SAM's 256 grid on a 1440 px picture is about 6 px. */
export function edgeBand(width:number,height:number):number{
  return Math.max(3,Math.min(8,Math.round(Math.max(width,height)/300)));
}

/** Moves the edge of a mask (alpha channel of `rgba`, white where inside) onto the strongest edges of `picture` (RGBA at
 *  the same size) within `band` pixels. Changes `rgba` in place and returns the new area in pixels. */
export function snapEdge(rgba:Uint8ClampedArray,picture:ArrayLike<number>,width:number,height:number,band=edgeBand(width,height),preserveSoft=false,measureCoverage=false):number{
  const n=width*height;if(picture.length!==n*4||rgba.length!==n*4)return countInside(rgba);
  /* The mask's box, grown by the band: nothing outside it can change. */
  let x0=width,y0=height,x1=-1,y1=-1;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(rgba[(y*width+x)*4+3]>127){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}
  if(x1<0)return 0;
  x0=Math.max(0,x0-band-1);y0=Math.max(0,y0-band-1);x1=Math.min(width-1,x1+band+1);y1=Math.min(height-1,y1+band+1);
  const W=x1-x0+1,H=y1-y0+1,at=(x:number,y:number)=>((y+y0)*width+x+x0);
  const inside=new Uint8Array(W*H);for(let y=0;y<H;y++)for(let x=0;x<W;x++)inside[y*W+x]=rgba[at(x,y)*4+3]>127?1:0;
  /* Distance (in 4-steps) to the mask's edge, up to the band: 0 = sure. */
  const dist=new Uint8Array(W*H);let ring:number[]=[];const inBand:number[]=[];
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const k=y*W+x,v=inside[k];
    if((x>0&&inside[k-1]!==v)||(x<W-1&&inside[k+1]!==v)||(y>0&&inside[k-W]!==v)||(y<H-1&&inside[k+W]!==v)){dist[k]=1;ring.push(k);inBand.push(k);}
  }
  for(let d=2;d<=band&&ring.length;d++){
    const next:number[]=[];
    for(const k of ring){const x=k%W;for(const j of [x>0?k-1:-1,x<W-1?k+1:-1,k-W,k+W])if(j>=0&&j<W*H&&!dist[j]){dist[j]=d;next.push(j);inBand.push(j);}}
    ring=next;
  }
  /* Contrast of a pixel: the largest colour step to a 4-neighbour (sum of |dR|+|dG|+|dB|, 0..765), in steps of
     EDGE.noise: steps below it count as flat, so in a band without an edge both floods advance alike and meet about where
     the mask was, instead of following grain and noise. */
  const contrast=(k:number)=>{
    const x=k%W,y=(k-x)/W,p=at(x,y)*4;let most=0;
    for(const [dx,dy] of NEIGHBOURS){
      const nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=W||ny>=H)continue;
      const q=at(nx,ny)*4,step=Math.abs(picture[p]-picture[q])+Math.abs(picture[p+1]-picture[q+1])+Math.abs(picture[p+2]-picture[q+2]);
      if(step>most)most=step;
    }
    return Math.floor(most/EDGE.noise);
  };
  /* Flood: label 1 inside, 2 outside; band pixels wait in buckets by contrast and take the label of the neighbour
     that floods them first (the lower-contrast side reaches every pixel before the edge does). */
  const label=new Uint8Array(W*H),queued=new Uint8Array(W*H),buckets:number[][]=Array.from({length:Math.floor(765/EDGE.noise)+1},()=>[]);
  /* Sure pixels keep their side; only the band (a list, not the whole box) is labelled and flooded. */
  for(const k of inBand){const x=k%W;for(const j of [x>0?k-1:-1,x<W-1?k+1:-1,k-W,k+W])if(j>=0&&j<W*H&&!dist[j])label[j]=inside[j]?1:2;}
  /* A pixel offered while flooding level L waits at L at least: a bucket already passed is never read again. */
  // Store contrast + 1 as the queue flag. Smoothing needs that same value.
  const offer=(k:number,from=0)=>{
    if(queued[k]||label[k])return;
    const level=contrast(k);
    queued[k]=level+1;
    buckets[Math.max(from,level)].push(k);
  };
  for(const k of inBand){
    const x=k%W;
    if((x>0&&label[k-1])||(x<W-1&&label[k+1])||(k>=W&&label[k-W])||(k+W<W*H&&label[k+W]))offer(k);
  }
  for(let level=0;level<buckets.length;level++){
    const bucket=buckets[level];
    for(let b=0;b<bucket.length;b++){
      const k=bucket[b],x=k%W;
      /* The neighbour of the closest colour decides, so a pixel on a thin seam joins the side it looks like. */
      let best=0,bestStep=Infinity;const p=at(x,(k-x)/W)*4,own=inside[k]?1:2;
      for(const j of [x>0?k-1:-1,x<W-1?k+1:-1,k-W,k+W]){
        if(j<0||j>=W*H||!label[j])continue;const jx=j%W,q=at(jx,(j-jx)/W)*4;
        const step=Math.abs(picture[p]-picture[q])+Math.abs(picture[p+1]-picture[q+1])+Math.abs(picture[p+2]-picture[q+2]);
        /* On a tie the pixel keeps the side it was on: no drift in one direction on flat ground. */
        if(step<bestStep||(step===bestStep&&label[j]===own)){bestStep=step;best=label[j];}
      }
      label[k]=best||(inside[k]?1:2);
      for(const j of [x>0?k-1:-1,x<W-1?k+1:-1,k-W,k+W])if(j>=0&&j<W*H&&dist[j])offer(j,level);
    }
    bucket.length=0;
  }
  /* One majority pass over the band smooths single-pixel teeth the flood leaves where two sides look alike. */
  const side=(k:number)=>dist[k]?label[k]:inside[k]?1:2,settled=new Uint8Array(inBand.length);
  /* Where the picture is flat there is no edge to follow, and the line SAM drew wobbles a few pixels (user 2026-12-10:
     black tyre against a black wheel arch): there the majority looks wider (7 x 7) and the outline calms down. */
  inBand.forEach((k,b)=>{
    const x=k%W,y=(k-x)/W,r=(queued[k]?queued[k]-1:contrast(k))===0?3:1;
    queued[k]=0;
    if(x<r||y<r||x>=W-r||y>=H-r){settled[b]=label[k];return;}
    let ins=0;for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++)if(side(k+dy*W+dx)===1)ins++;
    settled[b]=ins*2>(2*r+1)*(2*r+1)?1:2;
  });
  // A glint or print can have a larger gradient than the actual boundary.
  // Check the two material colours across the original contour before
  // accepting a displacement. Reuse the finished flood's queue flags.
  const support=queued;
  const sharpStep=4,sideBits=3;
  const difference=(p:number,q:number)=>Math.abs(picture[p]-picture[q])+
    Math.abs(picture[p+1]-picture[q+1])+Math.abs(picture[p+2]-picture[q+2]);
  // Of three samples beyond the uncertain band take the closest pair.
  // One outlying pixel (a nearby line) cannot define a whole material.
  const reference=(p:number,d:number)=>{
    const a=difference(p,p+d),b=difference(p+d,p+2*d),c=difference(p,p+2*d);
    if(Math.min(a,b,c)>EDGE.noise)return -1;
    return c<Math.min(a,b)?p:p+d;
  };
  const checkStep=(k:number,step:number,p:number,d:number)=>{
    const left=inside[k],right=inside[k+step];
    if(left===right)return;
    // Multiple boundaries on this short run can be a real gap or trim.
    for(let j=1;j<=band;j++)if(inside[k-j*step]!==left||inside[k+(j+1)*step]!==right)return;
    const a=reference(p-band*d,-d),b=reference(p+(band+1)*d,d);
    if(a<0||b<0)return;
    const separation=difference(a,b);
    if(separation<2*EDGE.noise)return;
    const tolerance=Math.min(EDGE.noise,separation*.25);
    // Only accept a single direct A-to-B change, with both sides present.
    // Leave ambiguous transitions and gradual ramps to the flood.
    let edge=0,found=false,previous=0,seenRight=false;
    for(let j=-band;j<=band+1;j++){
      const q=p+j*d,match=difference(q,a)<=tolerance?1:difference(q,b)<=tolerance?2:0;
      if(match===1&&seenRight)return;
      if(match===2){
        if(previous===1){found=true;edge=j;}
        seenRight=true;
      }
      previous=match;
    }
    if(!found)return;
    for(let j=1-band;j<=band;j++){
      const i=k+j*step;
      // Conflicting directions at a corner cancel rather than favouring x or y.
      support[i]|=(j<edge?left:right)?1:2;
      // The old soft contour may leave a fringe even at an exact colour step.
      // Only harden pixels indistinguishable from their own reference.
      if(difference(p+j*d,j<edge?a:b)<=separation*.035)support[i]|=sharpStep;
    }
  };
  const reach=band+2;
  for(const k of inBand){
    if(dist[k]!==1)continue;
    const x=k%W,y=(k-x)/W,p=at(x,y)*4;
    if(x>=band&&x+band+1<W&&x+x0>=reach&&x+x0+reach+1<width)checkStep(k,1,p,4);
    if(y>=band&&y+band+1<H&&y+y0>=reach&&y+y0+reach+1<height)checkStep(k,W,p,width*4);
  }
  // A narrow branch or slot attached to a large object may have no sure
  // seed even though both of its borders are visible in the photograph.
  // The global area check alone would allow that feature to disappear.
  const bounded=(k:number,step:number,stride:number,p:number)=>{
    for(const direction of [-1,1]){
      let n=1;
      while(n<=band*2&&inside[k+direction*n*step]===inside[k])n++;
      if(n>band*2)return false;
      const j=p+direction*n*stride*4,q=j-direction*stride*4;
      if(Math.abs(picture[j]-picture[q])+Math.abs(picture[j+1]-picture[q+1])+Math.abs(picture[j+2]-picture[q+2])<90)return false;
    }
    return true;
  };
  inBand.forEach((k,b)=>{
    const confirmed=support[k]&sideBits;
    if(confirmed===1||confirmed===2)settled[b]=confirmed;
    if((settled[b]===1)===!!inside[k])return;
    const x=k%W,y=(k-x)/W,p=at(x,y)*4,margin=2*band;
    if((x>=margin&&x<W-margin&&bounded(k,1,1,p))||
       (y>=margin&&y<H-margin&&bounded(k,W,width,p)))settled[b]=inside[k]?1:2;
  });
  let before=0;for(let k=0;k<W*H;k++)if(inside[k])before++;
  let area=before;inBand.forEach((k,b)=>{if((settled[b]===1)!==(inside[k]===1))area+=settled[b]===1?1:-1;});
  /* A part thinner than the band (a chrome strip, a handle) has no sure inside to flood from and would vanish: a snap
     that changes the area by more than EDGE.maxChange is not an edge correction, and the part keeps the edge it had. */
  if(!before||Math.abs(area-before)>before*EDGE.maxChange)return before;
  const sharpAt=(k:number,b:number)=>!!(support[k]&sharpStep)&&(support[k]&sideBits)===settled[b];
  if(measureCoverage){
    // Project the actual pixel onto the foreground/background colour line.
    // Only use stable samples on opposite sides of a resolved boundary.
    // This preserves sharp steps and fractional coverage without blurring
    // the whole mask or carrying the old edge across a snapped border.
    inBand.forEach((k,b)=>{label[k]=settled[b];});
    inBand.forEach((k,b)=>{
      const x=k%W,y=(k-x)/W;
      if(sharpAt(k,b))return;
      if(x<3||y<3||x>=W-3||y>=H-3)return;
      const p=at(x,y)*4;
      let best=0,coverage=-1;
      for(const step of [1,W]){
        if(side(k-step)===side(k+step))continue;
        const d=side(k-step)===1?-step:step;
        if(side(k+2*d)!==1||side(k-2*d)!==2||side(k+3*d)!==1||side(k-3*d)!==2)continue;
        const offset=(step===1?4:4*width)*Math.sign(d);
        let dot=0,norm=0,energy=0,noise=0;
        for(let c=0;c<3;c++){
          const f=picture[p+c+2*offset],bg=picture[p+c-2*offset],a=f-bg,v=picture[p+c]-bg;
          dot+=a*v;norm+=a*a;energy+=v*v;
          noise+=Math.abs(f-picture[p+c+3*offset])+Math.abs(bg-picture[p+c-3*offset]);
        }
        if(norm<1600||norm<=best||noise>Math.sqrt(norm)*.35||energy-dot*dot/norm>norm*.025)continue;
        best=norm;coverage=Math.round(255*Math.min(1,Math.max(0,dot/norm)));
      }
      if(coverage<0)return;
      if((coverage>127)!==(settled[b]===1))area+=coverage>127?1:-1;
      rgba[p+3]=coverage;
      settled[b]=3;
    });
  }
  inBand.forEach((k,b)=>{
    if(settled[b]===3)return;
    const sharp=measureCoverage&&sharpAt(k,b);
    if(preserveSoft&&!sharp&&(settled[b]===1)===!!inside[k])return;
    const x=k%W;
    rgba[at(x,(k-x)/W)*4+3]=settled[b]===1?255:0;
  });
  return area;
}

/** Colour steps (sum of |dR|+|dG|+|dB|) below `noise` count as flat. A panel seam on the car steps 60 and more, a
 *  copper edge on black over 200; grain, JPEG noise and the texture of a black tyre stay under 32 (user 2026-12-10: "a little value leeway").
 *  `maxChange`: the largest share of a part's area a snap may add or remove (car: corrections stay within 10 %). */
export const EDGE={noise:32,maxChange:0.2};
const NEIGHBOURS:readonly [number,number][]=[[1,0],[-1,0],[0,1],[0,-1]];
function countInside(rgba:Uint8ClampedArray):number{let area=0;for(let i=3;i<rgba.length;i+=4)if(rgba[i]>127)area++;return area;}

/* One snapped shape per part and map, like partShape's own cache. */
const snapped=new WeakMap<PartMap,Map<number,Uint8Array>>();
/** A part's shape (part-map.ts partShape, 1 inside) laid onto the edges of the map's own guide picture, at the map's size:
 *  for what is drawn from the square map, like the canvas's lit part (part-mask-draw.ts). The guide is the picture
 *  stretched to the square, where edges stay edges. Without a guide of the map's size, the shape as it is. */
export function snappedShape(map:PartMap,part:number):Uint8Array{
  const shape=partShape(map,part),{size,guide}=map;
  if(!guide||guide.length!==size*size*4)return shape;
  let parts=snapped.get(map);if(!parts){parts=new Map();snapped.set(map,parts);}
  let out=parts.get(part);
  if(!out){
    const rgba=new Uint8ClampedArray(size*size*4);for(let i=0;i<shape.length;i++)if(shape[i])rgba[i*4+3]=255;
    snapEdge(rgba,guide,size,size,edgeBand(size,size));
    out=new Uint8Array(size*size);for(let i=0;i<out.length;i++)out[i]=rgba[i*4+3]>127?1:0;
    parts.set(part,out);
  }
  return out;
}
