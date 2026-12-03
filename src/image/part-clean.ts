/** A part as one clean shape (user 2026-12-02: "never show fractured selection previews"). SAM leaves a part ragged
 *  where a reflection or a print looked different (a mug's rim came back shredded into bays and specks); the preview,
 *  the drop's mask and so the result then showed the same patches. Every consumer of a part (the lit preview, the drop's
 *  mask, the vision crop, FotoField's quick select) draws this shape, made once per part:
 *  1. a ragged part (its edge a third longer than after a fine closing) is closed: bays and cracks narrower than
 *     about 12 % of its shorter side are bridged; a closing that would add more than a quarter (real gaps: chair slats)
 *     is retried smaller, then skipped. A clean outline is never closed: that webbed a mug handle's loop (2026-12-02);
 *  2. enclosed holes up to 6 % of the part are filled (a handle's loop, about 12 %, stays open);
 *  3. the outline is smoothed: SAM's edge wobbles by a few pixels and the preview's grow turned every bump into a tooth
 *     (the mug body, 2026-12-02); a blur of about 2.5 % of the part's shorter side, cut at half, removes bumps and notches
 *     narrower than that and keeps the outline where it was (thin parts, under 80 px across, are left alone);
 *  4. specks under 3 % of the largest piece go. */
import {edt2d} from "./seamless-composite";

export const CLEAN={radius:0.12,maxRadius:48,maxGrowth:0.25,ragged:1.35,maxHole:0.06,minPiece:0.03,smooth:0.025,maxSmooth:4,guideRadius:0.012,minGuide:4,maxGuide:14,guideEps:0.002,guideMinR2:0.15,guideBandRatio:0.85,snapRagged:1.06,snapReach:6/1024};

/** `inside` (1 on, width x height) cleaned; the input is not changed. With `guide` (RGBA at width x height),
 *  snaps the boundary to luminance and colour contrast edges instead of blind-blurring corners. */
export function cleanMask(inside:Uint8Array,width:number,height:number,guide?:Uint8ClampedArray):Uint8Array{
  let x0=width,y0=height,x1=-1,y1=-1,area=0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(inside[y*width+x]){area++;if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}
  if(!area)return inside.slice();
  let r=Math.min(CLEAN.maxRadius,Math.round(CLEAN.radius*Math.min(x1-x0+1,y1-y0+1)));
  const k=Math.min(CLEAN.maxSmooth,Math.round(CLEAN.smooth*Math.min(x1-x0+1,y1-y0+1)));
  const g=Math.max(CLEAN.minGuide,Math.min(CLEAN.maxGuide,Math.round(CLEAN.guideRadius*Math.min(width,height))));
  const band=Math.max(3,Math.round(g*CLEAN.guideBandRatio));
  /* Work in the part's box with room for the closing, guided filter and smoothing, clipped to the picture (a part on the edge stays on it). */
  const pad=Math.max(r,g+band,2*k)+2,bx=Math.max(0,x0-pad),by=Math.max(0,y0-pad),bw=Math.min(width,x1+pad+1)-bx,bh=Math.min(height,y1+pad+1)-by;
  const box=new Uint8Array(bw*bh);
  for(let y=0;y<bh;y++)for(let x=0;x<bw;x++)box[y*bw+x]=inside[(by+y)*width+bx+x];
  let shape=box;
  /* Ragged is judged at a fine scale (a quarter of the radius): fraying loses much of its edge to a small closing, a clean
     outline with a loop or a waist hardly any. */
  if(edge(box,bw,bh)<edge(close(box,bw,bh,Math.max(2,Math.round(r/4))),bw,bh)*CLEAN.ragged)r=0;
  for(;r>=2;r=Math.floor(r/2)){
    const closed=close(box,bw,bh,r);let grown=0;for(let i=0;i<closed.length;i++)grown+=closed[i];
    if(grown<=area*(1+CLEAN.maxGrowth)){shape=closed;break;}
  }
  shape=fillHoles(shape,bw,bh,area*CLEAN.maxHole);
  if(guide&&guide.length===width*height*4){
    /* The snap without hairs and notches narrower than 3 px, unless it is still more ragged than SAM's outline: then the
       smoothed outline (user 2026-12-03: a plain woven lampshade's rim came back as a comb of one-pixel hairs, the snap
       following the fabric's threads; deciding piece by piece left steps where the pieces met). */
    const reach=Math.max(3,Math.round(CLEAN.snapReach*Math.min(width,height)));
    /* The pixels the snap changed, found once: the steps below only look at them (a 1024 part stays fast). */
    const raw=guidedSnap(shape,guide,width,bx,by,bw,bh,g,band),changes=changedPixels(shape,raw);
    const snapped=noDeepCuts(shape,noHairs(shape,raw,bw,bh,changes),bw,bh,reach,changes);
    /* A snap that does not lengthen the outline is taken as it is; only a longer one is weighed against SAM's length. */
    const longer=lengthChange(shape,snapped,bw,changes);
    shape=longer<=0||longer<=outlineLength(shape,bw,bh)*(CLEAN.snapRagged-1)?snapped:k>=2?smooth(shape,bw,bh,k):shape;
  }else if(k>=2)shape=smooth(shape,bw,bh,k);
  shape=fillHoles(shape,bw,bh,area*CLEAN.maxHole);
  shape=dropSpecks(shape,bw,bh,CLEAN.minPiece);
  const out=new Uint8Array(width*height);
  for(let y=0;y<bh;y++)for(let x=0;x<bw;x++)out[(by+y)*width+bx+x]=shape[y*bw+x];
  return out;
}

/** Edge pixels: on, with a 4-neighbour off. */
function edge(on:Uint8Array,w:number,h:number){
  let n=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=y*w+x;if(on[p]&&(x===0||y===0||x===w-1||y===h-1||!on[p-1]||!on[p+1]||!on[p-w]||!on[p+w]))n++;}
  return n;
}
/** The snap's changes without those narrower than 3 px: opening and closing with a 3 x 3 square take hairs off and fill
 *  notches, and keep square corners and 45-degree edges exactly. Done in both orders: where they disagree the change is a
 *  comb (hairs or notches a pixel apart) and SAM's outline stays there. Only pixels the snap changed are touched, so a
 *  thin part SAM found (a strap, a stem) stays. */
/** Where `after` differs from `before`, as pixel indexes. */
function changedPixels(before:Uint8Array,after:Uint8Array):Int32Array{
  let n=0;for(let i=0;i<before.length;i++)if(before[i]!==after[i])n++;
  const out=new Int32Array(n);n=0;for(let i=0;i<before.length;i++)if(before[i]!==after[i])out[n++]=i;
  return out;
}
function noHairs(before:Uint8Array,snapped:Uint8Array,w:number,h:number,changes:Int32Array):Uint8Array{
  /* Min (erode) or max (dilate) over 3 x 3 in a window ww x wh, outside it counting as off: a row pass, then a column. */
  const pass=(on:Uint8Array,ww:number,wh:number,keepIfAll:boolean)=>{
    const across=new Uint8Array(ww*wh),out=new Uint8Array(ww*wh);
    for(let y=0;y<wh;y++){
      const r=y*ww;
      for(let x=0;x<ww;x++){const l=x>0?on[r+x-1]:0,m=on[r+x],n=x+1<ww?on[r+x+1]:0;across[r+x]=keepIfAll?l&m&n:l|m|n;}
    }
    for(let i=0;i<ww*wh;i++){const u=i>=ww?across[i-ww]:0,m=across[i],d=i+ww<ww*wh?across[i+ww]:0;out[i]=keepIfAll?u&m&d:u|m|d;}
    return out;
  };
  /* Only tiles holding a change are worked, each with a margin wider than the four passes reach (so its core comes out
     as if the whole box had been worked). */
  const T=32,M=5,out=snapped.slice(),across=Math.ceil(w/T),tiles=new Set<number>();
  for(const i of changes){const x=i%w;tiles.add(((i-x)/w/T|0)*across+(x/T|0));}
  for(const tile of tiles){
    const tx=(tile%across)*T,ty=Math.floor(tile/across)*T,cx1=Math.min(w,tx+T),cy1=Math.min(h,ty+T);
    const x0=Math.max(0,tx-M),y0=Math.max(0,ty-M),ww=Math.min(w,cx1+M)-x0,wh=Math.min(h,cy1+M)-y0,win=new Uint8Array(ww*wh);
    for(let y=0;y<wh;y++)win.set(snapped.subarray((y0+y)*w+x0,(y0+y)*w+x0+ww),y*ww);
    const open=(on:Uint8Array)=>pass(pass(on,ww,wh,true),ww,wh,false),close=(on:Uint8Array)=>pass(pass(on,ww,wh,false),ww,wh,true);
    const first=close(open(win)),second=open(close(win));
    for(let y=ty;y<cy1;y++)for(let x=tx;x<cx1;x++){
      const i=y*w+x;if(before[i]===snapped[i])continue;
      const j=(y-y0)*ww+x-x0;out[i]=first[j]===second[j]?first[j]:before[i];
    }
  }
  return out;
}
/** The snap's changes, each connected piece kept only when it stays within `reach` pixels of SAM's outline: a snap
 *  moves an edge onto the photo's, it does not cut the part anew (user 2026-12-03: on a lampshade's shadowed lower rim,
 *  as grey as the wall, it carved a 12 px hook out of the corner). A piece ends where the snap and SAM agree, so putting
 *  one back leaves no step. */
function noDeepCuts(before:Uint8Array,snapped:Uint8Array,w:number,h:number,reach:number,changes:Int32Array):Uint8Array{
  const out=snapped.slice(),total=w*h;
  /* Only the changed pixels are walked: mark 0 unchanged, 1 changed and not reached yet, 2 taken into a piece. */
  const mark=new Uint8Array(total);let count=0;
  for(const i of changes)if(before[i]!==snapped[i]){mark[i]=1;count++;}
  if(!count)return out;
  const piece=new Int32Array(count),ring=new Int32Array(count),depth=new Map<number,number>();
  for(const start of changes){
    if(mark[start]!==1)continue;
    /* The piece (8-connected changed pixels), then how deep it reaches: steps from the pixels on SAM's outline. */
    let size=0,head=0,tail=0,deepest=0;piece[size++]=start;mark[start]=2;depth.clear();
    for(let k=0;k<size;k++){
      const p=piece[k],x=p%w,y=(p-x)/w;let onEdge=false;
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        const nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=w||ny>=h||(!dx&&!dy))continue;
        const q=ny*w+nx;
        if(mark[q]===1){mark[q]=2;piece[size++]=q;}
        else if(!mark[q]&&!dx!==!dy&&before[q]!==before[p])onEdge=true;
      }
      if(onEdge){depth.set(p,1);ring[tail++]=p;}
    }
    while(head<tail){
      const p=ring[head++],x=p%w,y=(p-x)/w,d=depth.get(p)!;if(d>deepest)deepest=d;
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        const nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=w||ny>=h)continue;
        const q=ny*w+nx;if(mark[q]===2&&!depth.has(q)){depth.set(q,d+1);ring[tail++]=q;}
      }
    }
    if(deepest>reach)for(let k=0;k<size;k++)out[piece[k]]=before[piece[k]];
  }
  return out;
}
/** How much longer (or shorter) the outline gets from before to after, counting only the pairs a change touches:
 *  each once, from its changed pixel (a pair of two changed pixels from the one on the left or above). `changes` holds
 *  every pixel that may differ. */
function lengthChange(before:Uint8Array,after:Uint8Array,w:number,changes:Int32Array){
  let change=0;const total=before.length,moved=(q:number)=>before[q]!==after[q];
  for(const p of changes){
    if(!moved(p))continue;
    const x=p%w,pair=(q:number)=>{change+=(after[p]!==after[q]?1:0)-(before[p]!==before[q]?1:0);};
    if(x+1<w)pair(p+1);if(p+w<total)pair(p+w);
    if(x>0&&!moved(p-1))pair(p-1);if(p>=w&&!moved(p-w))pair(p-w);
  }
  return change;
}
/** Length of the outline: neighbours (left-right, up-down) on either side of it. A square corner and a rounded one are
 *  as long; hairs and notches add to it. */
function outlineLength(on:Uint8Array,w:number,h:number){
  let n=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=y*w+x;if(x+1<w&&on[p]!==on[p+1])n++;if(y+1<h&&on[p]!==on[p+w])n++;}
  return n;
}
/** Dilate then erode by `r` (exact distances): gaps narrower than 2r close, the outline elsewhere stays. */
function close(on:Uint8Array,w:number,h:number,r:number){
  const toPart=edt2d(on,w,h),grown=new Uint8Array(w*h);
  for(let i=0;i<grown.length;i++)grown[i]=toPart[i]<=r?1:0;
  const outside=new Uint8Array(w*h);for(let i=0;i<outside.length;i++)outside[i]=grown[i]?0:1;
  const toOutside=edt2d(outside,w,h),closed=new Uint8Array(w*h);
  for(let i=0;i<closed.length;i++)closed[i]=grown[i]&&toOutside[i]>r?1:0;
  return closed;
}

/** Two box blurs of radius `k` each way (about a Gaussian), cut at half: bumps and notches narrower than about 2k go,
 *  straight runs stay where they are. Running sums, so the 1024 map stays fast. */
function smooth(on:Uint8Array,w:number,h:number,k:number){
  let a=new Float32Array(w*h),b=new Float32Array(w*h);
  for(let i=0;i<on.length;i++)a[i]=on[i];
  const pass=(from:Float32Array,to:Float32Array,horizontal:boolean)=>{
    const lines=horizontal?h:w,len=horizontal?w:h,step=horizontal?1:w,n=2*k+1;
    for(let line=0;line<lines;line++){
      const base=horizontal?line*w:line;let sum=0;
      for(let i=-k;i<=k;i++)sum+=i<0||i>=len?0:from[base+i*step];
      for(let i=0;i<len;i++){
        to[base+i*step]=sum/n;
        const out=i-k,into=i+k+1;
        if(out>=0)sum-=from[base+out*step];if(into<len)sum+=from[base+into*step];
      }
    }
  };
  for(let round=0;round<2;round++){pass(a,b,true);pass(b,a,false);}
  const out=new Uint8Array(w*h);for(let i=0;i<out.length;i++)out[i]=a[i]>=0.5?1:0;
  return out;
}
/** Valid-window separable box mean: divides by actual in-bounds pixel count so image borders never darken. */
function boxMean(src:Float32Array,dst:Float32Array,w:number,h:number,r:number,tmp:Float32Array){
  for(let y=0;y<h;y++){
    const row=y*w;let sum=0;const end=Math.min(r,w-1);
    for(let x=0;x<=end;x++)sum+=src[row+x];
    for(let x=0;x<w;x++){
      const lo=Math.max(0,x-r),hi=Math.min(w-1,x+r);
      tmp[row+x]=sum/(hi-lo+1);
      const out=x-r,into=x+r+1;
      if(out>=0)sum-=src[row+out];if(into<w)sum+=src[row+into];
    }
  }
  for(let x=0;x<w;x++){
    let sum=0;const end=Math.min(r,h-1);
    for(let y=0;y<=end;y++)sum+=tmp[y*w+x];
    for(let y=0;y<h;y++){
      const lo=Math.max(0,y-r),hi=Math.min(h-1,y+r);
      dst[y*w+x]=sum/(hi-lo+1);
      const out=y-r,into=y+r+1;
      if(out>=0)sum-=tmp[out*w+x];if(into<h)sum+=tmp[into*w+x];
    }
  }
}
/** Confidence-weighted RGB guided filter inside `band` pixels of SAM's outline: snaps to photo contrast edges and preserves corners. */
function guidedSnap(shape:Uint8Array,guide:Uint8ClampedArray,fullWidth:number,bx:number,by:number,bw:number,bh:number,radius:number,band:number):Uint8Array{
  const total=bw*bh,boundary=new Uint8Array(total);
  for(let y=0;y<bh;y++)for(let x=0;x<bw;x++){
    const p=y*bw+x,v=shape[p];
    if((x>0&&shape[p-1]!==v)||(x<bw-1&&shape[p+1]!==v)||(y>0&&shape[p-bw]!==v)||(y<bh-1&&shape[p+bw]!==v))boundary[p]=1;
  }
  const dist=edt2d(boundary,bw,bh);
  const ir=new Float32Array(total),ig=new Float32Array(total),ib=new Float32Array(total);
  for(let y=0;y<bh;y++){
    const srcRow=(by+y)*fullWidth+bx,dstRow=y*bw;
    for(let x=0;x<bw;x++){const s=(srcRow+x)*4,d=dstRow+x;ir[d]=guide[s]/255;ig[d]=guide[s+1]/255;ib[d]=guide[s+2]/255;}
  }
  const sub=Math.max(bw,bh)>512?2:1,sw=Math.ceil(bw/sub),sh=Math.ceil(bh/sub),rs=Math.max(2,Math.round(radius/sub)),n=sw*sh;
  let sr:Float32Array,sg:Float32Array,sb:Float32Array;
  if(sub===1){
    sr=ir;sg=ig;sb=ib;
  }else{
    sr=new Float32Array(n);sg=new Float32Array(n);sb=new Float32Array(n);
    for(let sy=0;sy<sh;sy++){
      const y0=sy*2,y1=Math.min(bh-1,y0+1),r0=y0*bw,r1=y1*bw;
      for(let sx=0;sx<sw;sx++){
        const x0=sx*2,x1=Math.min(bw-1,x0+1),d=sy*sw+sx;
        const a=r0+x0,b=r0+x1,c=r1+x0,e=r1+x1;
        sr[d]=(ir[a]+ir[b]+ir[c]+ir[e])*0.25;
        sg[d]=(ig[a]+ig[b]+ig[c]+ig[e])*0.25;
        sb[d]=(ib[a]+ib[b]+ib[c]+ib[e])*0.25;
      }
    }
  }
  const tmp=new Float32Array(n),prod=new Float32Array(n);
  const mr=new Float32Array(n),mg=new Float32Array(n),mb=new Float32Array(n);
  boxMean(sr,mr,sw,sh,rs,tmp);boxMean(sg,mg,sw,sh,rs,tmp);boxMean(sb,mb,sw,sh,rs,tmp);
  const meanProd=(a:Float32Array,b:Float32Array,dst=new Float32Array(n))=>{for(let i=0;i<n;i++)prod[i]=a[i]*b[i];boxMean(prod,dst,sw,sh,rs,tmp);return dst;};
  const mrr=meanProd(sr,sr),mrg=meanProd(sr,sg),mrb=meanProd(sr,sb),mgg=meanProd(sg,sg),mgb=meanProd(sg,sb),mbb=meanProd(sb,sb);
  const sp=new Float32Array(n),mp=new Float32Array(n),mpp=new Float32Array(n);
  const mrp=new Float32Array(n),mgp=new Float32Array(n),mbp=new Float32Array(n);
  const war=new Float32Array(n),wag=new Float32Array(n),wab=new Float32Array(n),wb=new Float32Array(n),ww=new Float32Array(n);
  const mwar=new Float32Array(n),mwag=new Float32Array(n),mwab=new Float32Array(n),mwb=new Float32Array(n),mw=new Float32Array(n);
  const out=shape.slice(),eps=CLEAN.guideEps;
  for(let iter=0;iter<2;iter++){
    if(sub===1)for(let i=0;i<n;i++)sp[i]=out[i];
    else{
      for(let sy=0;sy<sh;sy++){
        const y0=sy*2,y1=Math.min(bh-1,y0+1),r0=y0*bw,r1=y1*bw;
        for(let sx=0;sx<sw;sx++){
          const x0=sx*2,x1=Math.min(bw-1,x0+1);
          sp[sy*sw+sx]=(out[r0+x0]+out[r0+x1]+out[r1+x0]+out[r1+x1])*0.25;
        }
      }
    }
    if(iter>0){war.fill(0);wag.fill(0);wab.fill(0);wb.fill(0);ww.fill(0);}
    boxMean(sp,mp,sw,sh,rs,tmp);meanProd(sp,sp,mpp);
    meanProd(sr,sp,mrp);meanProd(sg,sp,mgp);meanProd(sb,sp,mbp);
    for(let i=0;i<n;i++){
      const vp=mpp[i]-mp[i]*mp[i];
      if(vp<1e-4)continue;
      const c00=mrr[i]-mr[i]*mr[i]+eps,c01=mrg[i]-mr[i]*mg[i],c02=mrb[i]-mr[i]*mb[i];
      const c11=mgg[i]-mg[i]*mg[i]+eps,c12=mgb[i]-mg[i]*mb[i],c22=mbb[i]-mb[i]*mb[i]+eps;
      const k00=c11*c22-c12*c12,k01=c02*c12-c01*c22,k02=c01*c12-c02*c11;
      const k11=c00*c22-c02*c02,k12=c01*c02-c00*c12,k22=c00*c11-c01*c01;
      const det=c00*k00+c01*k01+c02*k02;
      if(det<=1e-12)continue;
      const cr=mrp[i]-mr[i]*mp[i],cg=mgp[i]-mg[i]*mp[i],cb=mbp[i]-mb[i]*mp[i];
      const ar=(k00*cr+k01*cg+k02*cb)/det,ag=(k01*cr+k11*cg+k12*cb)/det,ab=(k02*cr+k12*cg+k22*cb)/det;
      const b=mp[i]-(ar*mr[i]+ag*mg[i]+ab*mb[i]);
      const r2=Math.max(0,Math.min(1,(ar*cr+ag*cg+ab*cb)/vp));
      const wt=r2>CLEAN.guideMinR2?(r2-CLEAN.guideMinR2)*vp:0;
      war[i]=wt*ar;wag[i]=wt*ag;wab[i]=wt*ab;wb[i]=wt*b;ww[i]=wt;
    }
    boxMean(war,mwar,sw,sh,rs,tmp);boxMean(wag,mwag,sw,sh,rs,tmp);boxMean(wab,mwab,sw,sh,rs,tmp);boxMean(wb,mwb,sw,sh,rs,tmp);boxMean(ww,mw,sw,sh,rs,tmp);
    for(let y=0;y<bh;y++){
      const fy=sub===1?y:Math.max(0,Math.min(sh-1,(y-0.5)*0.5)),y0=Math.floor(fy),y1=Math.min(sh-1,y0+1),ty=fy-y0;
      for(let x=0;x<bw;x++){
        const i=y*bw+x;
        if(dist[i]>band)continue;
        let ar:number,ag:number,ab:number,b:number,w:number;
        if(sub===1){ar=mwar[i];ag=mwag[i];ab=mwab[i];b=mwb[i];w=mw[i];}
        else{
          const fx=Math.max(0,Math.min(sw-1,(x-0.5)*0.5)),x0=Math.floor(fx),x1=Math.min(sw-1,x0+1),tx=fx-x0;
          const w00=(1-tx)*(1-ty),w10=tx*(1-ty),w01=(1-tx)*ty,w11=tx*ty;
          const i00=y0*sw+x0,i10=y0*sw+x1,i01=y1*sw+x0,i11=y1*sw+x1;
          w=mw[i00]*w00+mw[i10]*w10+mw[i01]*w01+mw[i11]*w11;
          ar=mwar[i00]*w00+mwar[i10]*w10+mwar[i01]*w01+mwar[i11]*w11;
          ag=mwag[i00]*w00+mwag[i10]*w10+mwag[i01]*w01+mwag[i11]*w11;
          ab=mwab[i00]*w00+mwab[i10]*w10+mwab[i01]*w01+mwab[i11]*w11;
          b=mwb[i00]*w00+mwb[i10]*w10+mwb[i01]*w01+mwb[i11]*w11;
        }
        if(w>1e-4)out[i]=(ar*ir[i]+ag*ig[i]+ab*ib[i]+b)/w>=0.5?1:0;
      }
    }
  }
  for(const piece of pieces(out,bw,bh,1))if(!piece.pixels.some(p=>shape[p]===1))for(const p of piece.pixels)out[p]=0;
  return out;
}
/** Pieces of `value` pixels, 4-connected: each piece's pixels and whether it touches the box's edge. */
function pieces(mask:Uint8Array,w:number,h:number,value:0|1){
  const seen=new Uint8Array(w*h),found:{pixels:number[];edge:boolean}[]=[];
  for(let start=0;start<mask.length;start++){
    if(mask[start]!==value||seen[start])continue;
    const pixels:number[]=[],stack=[start];seen[start]=1;let edge=false;
    while(stack.length){
      const p=stack.pop()!,x=p%w,y=(p-x)/w;pixels.push(p);
      if(x===0||y===0||x===w-1||y===h-1)edge=true;
      const near=[x>0?p-1:-1,x<w-1?p+1:-1,y>0?p-w:-1,y<h-1?p+w:-1];
      for(const q of near)if(q>=0&&!seen[q]&&mask[q]===value){seen[q]=1;stack.push(q);}
    }
    found.push({pixels,edge});
  }
  return found;
}
function fillHoles(on:Uint8Array,w:number,h:number,maxPixels:number){
  const out=on.slice();
  for(const hole of pieces(on,w,h,0))if(!hole.edge&&hole.pixels.length<=maxPixels)for(const p of hole.pixels)out[p]=1;
  return out;
}
function dropSpecks(on:Uint8Array,w:number,h:number,minShare:number){
  const found=pieces(on,w,h,1),largest=Math.max(0,...found.map(piece=>piece.pixels.length)),out=on.slice();
  for(const piece of found)if(piece.pixels.length<largest*minShare)for(const p of piece.pixels)out[p]=0;
  return out;
}
