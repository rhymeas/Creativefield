/** A part as one clean shape (user 2026-12-02: "never show fractured selection previews"). SAM leaves a part ragged
 *  where a reflection or a print looked different (a mug's rim came back shredded into bays and specks); the preview,
 *  the drop's mask and so the result then showed the same patches. Every consumer of a part (the lit preview, the drop's
 *  mask, the vision crop, FotoField's quick select) draws this shape, made once per part:
 *  1. a ragged part (its edge a third longer than after a fine closing) is closed: bays and cracks narrower than
 *     about 12 % of its shorter side are bridged; a closing that would add more than a quarter (real gaps: chair slats)
 *     is retried smaller, then skipped. A clean outline is never closed: that webbed a mug handle's loop (2026-12-02);
 *  2. enclosed holes up to 6 % of the part are filled unless the photo supports their boundaries;
 *  3. the outline is smoothed: SAM's edge wobbles by a few pixels and the preview's grow turned every bump into a tooth
 *     (the mug body, 2026-12-02); a blur of about 2.5 % of the part's shorter side, cut at half, removes bumps and notches
 *     narrower than that and keeps the outline where it was (thin parts, under 80 px across, are left alone);
 *  4. specks under 3 % of the largest piece go. */
export const CLEAN={radius:0.12,maxRadius:48,maxGrowth:0.25,ragged:1.35,maxHole:0.06,minPiece:0.03,smooth:0.025,maxSmooth:4,guideRadius:0.012,minGuide:4,maxGuide:14,guideEps:0.002,guideMinR2:0.15,guideBandRatio:1.15,snapRagged:1.06,snapReach:6/1024,highContrastTrim:55,highContrastReachMult:3};

/* Reusable typed-array scratch pools: zero per-call multi-MB allocations; returned masks are always fresh Uint8Arrays. */
const unitLevels=Float32Array.from({length:256},(_,v)=>v/255);
const fPool:Float32Array[]=[],u32Pool:Uint32Array[]=[],i32Pool:Int32Array[]=[],u16Pool:Uint16Array[]=[],u8Pool:Uint8Array[]=[];
const getF32=(i:number,n:number)=>(!fPool[i]||fPool[i].length<n)?(fPool[i]=new Float32Array(n)):fPool[i];
const getU32=(i:number,n:number)=>(!u32Pool[i]||u32Pool[i].length<n)?(u32Pool[i]=new Uint32Array(n)):u32Pool[i];
const getI32=(i:number,n:number)=>(!i32Pool[i]||i32Pool[i].length<n)?(i32Pool[i]=new Int32Array(n)):i32Pool[i];
const getU16=(i:number,n:number)=>(!u16Pool[i]||u16Pool[i].length<n)?(u16Pool[i]=new Uint16Array(n)):u16Pool[i];
const getU8=(i:number,n:number)=>(!u8Pool[i]||u8Pool[i].length<n)?(u8Pool[i]=new Uint8Array(n)):u8Pool[i];

/** `inside` (1 on, width x height) cleaned; the input is not changed. With `guide` (RGBA at width x height),
 *  snaps the boundary to luminance and colour contrast edges instead of blind-blurring corners. */
export function cleanMask(inside:Uint8Array,width:number,height:number,guide?:Uint8ClampedArray):Uint8Array{
  const firstIdx=inside.indexOf(1);
  if(firstIdx<0)return inside.slice();
  const lastIdx=inside.lastIndexOf(1),y0=(firstIdx/width)|0,y1=(lastIdx/width)|0;
  let x0=width,x1=-1,area=0;
  const u32=((width&3)===0&&(inside.byteOffset&3)===0)?new Uint32Array(inside.buffer,inside.byteOffset,inside.byteLength>>>2):null,w32=width>>>2;
  for(let y=y0;y<=y1;y++){
    if(u32){
      const r=y*w32;let a=0;while(a<w32&&u32[r+a]===0)a++;
      if(a===w32)continue;
      let b=w32-1;while(u32[r+b]===0)b--;
      let fx=a<<2;const wA=u32[r+a];if(!(wA&0xff))fx+=(wA&0xff00)?1:(wA&0xff0000)?2:3;
      let lx=(b<<2)+3;const wB=u32[r+b];if(!(wB>>>24))lx-=(wB&0xff0000)?1:(wB&0xff00)?2:3;
      if(fx<x0)x0=fx;if(lx>x1)x1=lx;
      for(let i=r+a;i<=r+b;i++){const v=u32[i];if(v===0x01010101)area+=4;else if(v)area+=(v&0xff?1:0)+(v&0xff00?1:0)+(v&0xff0000?1:0)+(v&0xff000000?1:0);}
    }else{
      const row=y*width;let first=0;while(first<width&&!inside[row+first])first++;
      if(first===width)continue;
      let last=width-1;while(!inside[row+last])last--;
      for(let x=first;x<=last;x++)if(inside[row+x])area++;
      if(first<x0)x0=first;if(last>x1)x1=last;
    }
  }
  if(!area)return inside.slice();
  let r=Math.min(CLEAN.maxRadius,Math.round(CLEAN.radius*Math.min(x1-x0+1,y1-y0+1)));
  const k=Math.min(CLEAN.maxSmooth,Math.round(CLEAN.smooth*Math.min(x1-x0+1,y1-y0+1)));
  const g=Math.max(CLEAN.minGuide,Math.min(CLEAN.maxGuide,Math.round(CLEAN.guideRadius*Math.min(width,height))));
  const band=Math.max(3,Math.round(g*CLEAN.guideBandRatio));
  const pad=Math.max(r,g+band,2*k)+2,bx=Math.max(0,x0-pad),by=Math.max(0,y0-pad),bw=Math.min(width,x1+pad+1)-bx,bh=Math.min(height,y1+pad+1)-by;
  const shape=getU8(0,bw*bh);
  for(let y=0;y<bh;y++)shape.set(inside.subarray((by+y)*width+bx,(by+y)*width+bx+bw),y*bw);
  // Preserve small real openings before closing or smoothing. A strong
  // boundary on both sides is evidence for a slot, unlike a SAM pinhole.
  const holes=guide?.length===width*height*4?visibleHoles(shape,bw,bh,guide,width,bx,by):[];
  if(r>=2){
    const words=(bw+31)>>>5,rem=bw&31,lastMask=rem?(-1>>>(32-rem)):0xffffffff,b0=getU32(0,words*bh);
    packMask(shape,b0,bw,bh);
    const fine=bitClose(b0,words,bh,Math.max(2,Math.round(r/4)),lastMask);
    if(bitEdge(b0,words,bh)<bitEdge(fine.bits,words,bh)*CLEAN.ragged)r=0;
    for(;r>=2;r=Math.floor(r/2)){
      const closed=bitClose(b0,words,bh,r,lastMask);
      if(closed.area<=area*(1+CLEAN.maxGrowth)){unpackMask(closed.bits,shape,bw,bh);break;}
    }
  }
  filterComponents(shape,bw,bh,0,area*CLEAN.maxHole);
  let active=shape;
  if(guide&&guide.length===width*height*4){
    const reach=Math.max(3,Math.round(CLEAN.snapReach*Math.min(width,height)));
    const {out:snapped,changes,nChanges}=guidedSnap(shape,guide,width,bx,by,bw,bh,g,band);
    if(nChanges>0){
      noHairs(shape,snapped,bw,bh,changes,nChanges);
      noDeepCuts(shape,snapped,bw,bh,reach,changes,nChanges,guide,width,bx,by);
      const longer=lengthChange(shape,snapped,bw,bh,changes,nChanges);
      if(longer<=0||longer<=outlineLength(shape,bw,bh)*(CLEAN.snapRagged-1)){
        active=snapped;
        filterComponents(active,bw,bh,0,area*CLEAN.maxHole);
      }else if(k>=2){smooth(active,bw,bh,k);filterComponents(active,bw,bh,0,area*CLEAN.maxHole);}
    }
  }else if(k>=2){
    smooth(active,bw,bh,k);
    filterComponents(active,bw,bh,0,area*CLEAN.maxHole);
  }
  for(const [start,end] of holes)active.fill(0,start,end);
  filterComponents(active,bw,bh,1,CLEAN.minPiece);
  const out=new Uint8Array(width*height);
  for(let y=0;y<bh;y++)out.set(active.subarray(y*bw,y*bw+bw),(by+y)*width+bx);
  return out;
}

function visibleHoles(shape:Uint8Array,w:number,h:number,guide:Uint8ClampedArray,stride:number,bx:number,by:number){
  type Hole={area:number;contrast:number;edges:number;runs:[number,number][]};
  const holes=new Map<number,Hole>();
  filterComponents(shape,w,h,0,0,(id,start,end)=>{
    let hole=holes.get(id);
    if(!hole){hole={area:0,contrast:0,edges:0,runs:[]};holes.set(id,hole);}
    hole.area+=end-start;
    hole.runs.push([start,end]);
    const row=(Math.floor(start/w)+by)*stride+bx;
    const distinct=(p:number,q:number)=>{
      const i=p*4,j=q*4;
      return Math.abs(guide[i]-guide[j])+Math.abs(guide[i+1]-guide[j+1])+Math.abs(guide[i+2]-guide[j+2])>90;
    };
    const left=row+start%w,right=left+end-start-1;
    if(left<right){
      hole.edges++;
      if(distinct(left,left-1)&&distinct(right,right+1))hole.contrast++;
    }
    for(let i=start;i<end;i++){
      const p=left+i-start;
      if(shape[i-w]){hole.edges++;if(distinct(p,p-stride))hole.contrast++;}
      if(shape[i+w]){hole.edges++;if(distinct(p,p+stride))hole.contrast++;}
    }
  });
  return [...holes.values()].filter(hole=>hole.area>=12&&hole.contrast>hole.edges*.55).flatMap(hole=>hole.runs);
}

/* 32-bit bit-packed morphology: separable 1D doubling passes over an octagon structuring element. */
function pop32(v:number){v=v-((v>>>1)&0x55555555);v=(v&0x33333333)+((v>>>2)&0x33333333);return (((v+(v>>>4))&0x0f0f0f0f)*0x01010101)>>>24;}
function packMask(src:Uint8Array,dst:Uint32Array,w:number,h:number){
  const words=(w+31)>>>5;
  for(let y=0;y<h;y++){
    const r=y*w,br=y*words;
    for(let wi=0;wi<words;wi++){let x=wi<<5,end=x+32;if(end>w)end=w;let acc=0,bit=1;for(;x<end;x++,bit<<=1)if(src[r+x])acc|=bit;dst[br+wi]=acc>>>0;}
  }
}
function unpackMask(src:Uint32Array,dst:Uint8Array,w:number,h:number){
  const words=(w+31)>>>5;
  for(let y=0;y<h;y++){
    const r=y*w,br=y*words;
    for(let wi=0;wi<words;wi++){
      let acc=src[br+wi],x=wi<<5,end=x+32;if(end>w)end=w;
      if(acc===0){for(;x<end;x++)dst[r+x]=0;}
      else if(acc===0xffffffff&&end===x+32){for(;x<end;x++)dst[r+x]=1;}
      else{for(;x<end;x++,acc>>>=1)dst[r+x]=acc&1;}
    }
  }
}
function bitEdge(bits:Uint32Array,words:number,h:number){
  let n=0;
  for(let y=0;y<h;y++){
    const br=y*words,aboveR=y>0?br-words:-1,belowR=y+1<h?br+words:-1;let prev=0;
    for(let i=0;i<words;i++){
      const c=bits[br+i];
      if(c){const next=i+1<words?bits[br+i+1]:0,e=c&~(((c<<1)|(prev>>>31))&((c>>>1)|(next<<31))&(aboveR>=0?bits[aboveR+i]:0)&(belowR>=0?bits[belowR+i]:0));if(e)n+=pop32(e);}
      prev=c;
    }
  }
  return n;
}
function dilate1D(src:Uint32Array,dst:Uint32Array,words:number,h:number,dxStep:number,dyStep:number,count:number,lastMask:number):Uint32Array{
  let a=src,b=dst,rem=count,step=1;
  while(rem>0){
    const k=rem<step?rem:step,sx=dxStep*k,sy=dyStep*k,ax=sx<0?-sx:sx,ws=ax>>>5,bs=ax&31,ibs=32-bs;
    if(ax===0){
      for(let y=0;y<h;y++){
        const br=y*words,yA=y-sy,yB=y+sy,rA=(yA>=0&&yA<h)?yA*words:-1,rB=(yB>=0&&yB<h)?yB*words:-1;
        if(rA>=0&&rB>=0){for(let i=0;i<words;i++)b[br+i]=a[br+i]|a[rA+i]|a[rB+i];}
        else if(rA>=0){for(let i=0;i<words;i++)b[br+i]=a[br+i]|a[rA+i];}
        else if(rB>=0){for(let i=0;i<words;i++)b[br+i]=a[br+i]|a[rB+i];}
        else b.set(a.subarray(br,br+words),br);
      }
    }else{
      for(let y=0;y<h;y++){
        const br=y*words,yA=y-sy,yB=y+sy,rA=(yA>=0&&yA<h)?yA*words:-1,rB=(yB>=0&&yB<h)?yB*words:-1;
        if(ws===0&&bs>0&&rA>=0&&rB>=0){
          let prevB=0,nextA=words>1?a[rA+1]:0;
          for(let i=0;i<words;i++){
            const cB=a[rB+i],cA=a[rA+i];
            nextA=i+1<words?a[rA+i+1]:0;
            b[br+i]=a[br+i]|(cB<<bs)|(prevB>>>ibs)|(cA>>>bs)|(nextA<<ibs);
            prevB=cB;
          }
        }else{
          for(let i=0;i<words;i++){
            let v=a[br+i];
            if(rB>=0&&i>=ws){const j=i-ws;v|=(a[rB+j]<<bs)|(bs&&j>0?a[rB+j-1]>>>ibs:0);}
            if(rA>=0&&i+ws<words){const j=i+ws;v|=(a[rA+j]>>>bs)|(bs&&j+1<words?a[rA+j+1]<<ibs:0);}
            b[br+i]=v;
          }
        }
        b[br+words-1]&=lastMask;
      }
    }
    const t=a;a=b;b=t;rem-=k;step<<=1;
  }
  return a;
}
function bitDilateOct(src:Uint32Array,bufA:Uint32Array,bufB:Uint32Array,words:number,h:number,r:number,lastMask:number):Uint32Array{
  const d=Math.round(r*0.2929),hv=Math.max(0,r-2*d);let cur=bufA,alt=bufB;cur.set(src.subarray(0,words*h));
  const run=(dx:number,dy:number,c:number)=>{const q=dilate1D(cur,alt,words,h,dx,dy,c,lastMask);if(q!==cur){alt=cur;cur=q;}};
  if(hv>0){run(1,0,hv);run(0,1,hv);}
  if(d>0){run(1,1,d);run(1,-1,d);}
  return cur;
}
function bitClose(src:Uint32Array,words:number,h:number,r:number,lastMask:number){
  const len=words*h,b1=getU32(1,len),b2=getU32(2,len),b3=getU32(3,len),b4=getU32(4,len);
  const grown=bitDilateOct(src,b1,b2,words,h,r,lastMask),inv=grown===b1?b2:b1;
  for(let y=0;y<h;y++){const br=y*words;for(let i=0;i<words;i++)inv[br+i]=~grown[br+i];inv[br+words-1]&=lastMask;}
  const nearOut=bitDilateOct(inv,b3,b4,words,h,r,lastMask),out=nearOut===b3?b4:b3;
  let area=0;for(let i=0;i<len;i++){const v=grown[i]&~nearOut[i];out[i]=v;if(v)area+=pop32(v);}
  return {bits:out,area};
}

/* Scanline run-length 4-connected component filter with compact growable run buffers. In place, on a 0/1 mask:
   with val 1, pieces smaller than `limit` times the largest piece are cleared; with val 0, holes of at most `limit`
   pixels that do not touch the border are filled. Also used by the layer decomposition (layer-objects.ts). */
export function filterComponents(mask:Uint8Array,w:number,h:number,val:0|1,limit:number,opening?:(id:number,start:number,end:number)=>void){
  let cap=Math.min(((w+1)>>>1)*h,Math.max(4096,h*4+256));
  let rY=getI32(0,cap),rX0=getI32(1,cap),rX1=getI32(2,cap),par=getI32(3,cap),sz=getI32(4,cap),ed=getU8(3,cap);
  const grow=()=>{
    const next=cap*2,growI=(slot:number,src:Int32Array)=>{const a=new Int32Array(next);a.set(src.subarray(0,cap));i32Pool[slot]=a;return a;};
    rY=growI(0,rY);rX0=growI(1,rX0);rX1=growI(2,rX1);par=growI(3,par);sz=growI(4,sz);
    const eu=new Uint8Array(next);eu.set(ed.subarray(0,cap));u8Pool[3]=ed=eu;cap=next;
  };
  let nRuns=0,prevStart=0,prevEnd=0;
  for(let y=0;y<h;y++){
    const row=y*w,rowStart=nRuns;let x=0,p=prevStart;
    while(x<w){
      while(x+4<=w&&mask[row+x]!==val&&mask[row+x+1]!==val&&mask[row+x+2]!==val&&mask[row+x+3]!==val)x+=4;
      while(x<w&&mask[row+x]!==val)x++;
      if(x>=w)break;
      const x0=x;
      while(x+4<=w&&mask[row+x]===val&&mask[row+x+1]===val&&mask[row+x+2]===val&&mask[row+x+3]===val)x+=4;
      while(x<w&&mask[row+x]===val)x++;
      if(nRuns===cap)grow();
      const id=nRuns++;
      rY[id]=y;rX0[id]=x0;rX1[id]=x;par[id]=id;sz[id]=x-x0;ed[id]=(y===0||y===h-1||x0===0||x===w)?1:0;
      while(p<prevEnd&&rX1[p]<=x0)p++;
      let q=p;
      while(q<prevEnd&&rX0[q]<x){
        let a=id;while(par[a]!==a)a=par[a]=par[par[a]];
        let b=q;while(par[b]!==b)b=par[b]=par[par[b]];
        if(a!==b){if(sz[a]<sz[b]){const t=a;a=b;b=t;}par[b]=a;sz[a]+=sz[b];ed[a]|=ed[b];}
        q++;
      }
      if(q>p)p=q-1;
    }
    prevStart=rowStart;prevEnd=nRuns;
  }
  if(val===0){
    if(!opening){
      let any=false;
      for(let i=0;i<nRuns;i++)if(par[i]===i&&!ed[i]&&sz[i]<=limit){any=true;break;}
      if(!any)return;
    }
    for(let i=0;i<nRuns;i++){
      let r=i;
      while(par[r]!==r)r=par[r]=par[par[r]];
      if(ed[r])continue;
      const start=rY[i]*w+rX0[i],end=rY[i]*w+rX1[i];
      if(sz[r]<=limit)mask.fill(1,start,end);
      else opening?.(r,start,end);
    }
  }else{
    let largest=0,roots=0;for(let i=0;i<nRuns;i++)if(par[i]===i){roots++;if(sz[i]>largest)largest=sz[i];}
    if(roots<=1)return;
    const minPx=largest*limit;let any=false;for(let i=0;i<nRuns;i++)if(par[i]===i&&sz[i]<minPx){any=true;break;}
    if(!any)return;
    for(let i=0;i<nRuns;i++){let r=i;while(par[r]!==r)r=par[r]=par[par[r]];if(sz[r]<minPx)mask.fill(0,rY[i]*w+rX0[i],rY[i]*w+rX1[i]);}
  }
}

/* Two box blurs of radius k each way in exact integers (mutates `on` in-place). */
function smoothH(src:ArrayLike<number>,dst:Uint16Array,w:number,h:number,k:number){
  const rEnd=k<w?k:w-1,midEnd=w-k;
  for(let y=0;y<h;y++){
    const row=y*w;let s=0;for(let x=0;x<=rEnd;x++)s+=src[row+x];
    if(w>2*k){
      for(let x=0;x<k;x++){dst[row+x]=s;s+=src[row+x+k+1];}
      for(let x=k;x<midEnd;x++){dst[row+x]=s;s+=src[row+x+k+1]-src[row+x-k];}
      for(let x=midEnd;x<w;x++){dst[row+x]=s;s-=src[row+x-k];}
    }else{for(let x=0;x<w;x++){dst[row+x]=s;if(x>=k)s-=src[row+x-k];if(x+k+1<w)s+=src[row+x+k+1];}}
  }
}
function smoothV(src:Uint16Array,dst:Uint8Array|Uint16Array,w:number,h:number,k:number,thr:number){
  const col=getI32(5,w),yEnd=k<h?k:h-1;col.fill(0,0,w);
  for(let y=0;y<=yEnd;y++){const r=y*w;for(let x=0;x<w;x++)col[x]+=src[r+x];}
  for(let y=0;y<h;y++){
    const r=y*w;
    if(thr){for(let x=0;x<w;x++)dst[r+x]=col[x]>=thr?1:0;}else{for(let x=0;x<w;x++)dst[r+x]=col[x];}
    if(y>=k){const o=(y-k)*w;for(let x=0;x<w;x++)col[x]-=src[o+x];}
    if(y+k+1<h){const o=(y+k+1)*w;for(let x=0;x<w;x++)col[x]+=src[o+x];}
  }
}
function smooth(on:Uint8Array,w:number,h:number,k:number){
  const n=w*h,win=2*k+1,a=getU16(0,n),b=getU16(1,n);
  smoothH(on,b,w,h,k);smoothV(b,a,w,h,k,0);
  smoothH(a,b,w,h,k);smoothV(b,on,w,h,k,(win*win*win*win+1)>>>1);
}

/* Sparse boundary-band confidence-weighted RGB guided filter + changes-only piece pruning. */
export type GuideSolver=(sp:Float32Array,sr:Float32Array,sg:Float32Array,sb:Float32Array,dist:Uint8Array,
  sw:number,sh:number,rs:number,bandS:number,eps:number,threshold:number)=>Float32Array|undefined;

// Registered only inside the part worker. The main thread and unsupported
// browsers retain the original filter, with the same floating-point order.
let workerSolver:GuideSolver|undefined;
export function setPartGuideSolver(solver:GuideSolver|undefined){workerSolver=solver;}

function referenceWeights(sp:Float32Array,sr:Float32Array,sg:Float32Array,sb:Float32Array,dist:Uint8Array,
  sw:number,sh:number,rs:number,bandS:number){
  const n=sw*sh,solveR=bandS+rs,hR=solveR+rs;
  const gH=getF32(4,n*9),gM=getF32(5,n*9),pH=getF32(6,n*5),wBuf=getF32(7,n*5),wH=getF32(8,n*5),mW=getF32(9,n*5);
  for(let sy=0;sy<sh;sy++){
    const row=sy*sw;let sx=0;
    while(sx<sw){
      while(sx<sw&&dist[row+sx]>hR)sx++;
      if(sx>=sw)break;
      const xStart=sx;while(sx<sw&&dist[row+sx]<=hR)sx++;
      const xEnd=sx,w0=xStart>rs?xStart-rs:0,w1=xStart+rs<sw?xStart+rs:sw-1;
      let a0=0,a1=0,a2=0,a3=0,a4=0,a5=0,a6=0,a7=0,a8=0;
      for(let xx=w0;xx<=w1;xx++){const i=row+xx,r=sr[i],g=sg[i],b=sb[i];a0+=r;a1+=g;a2+=b;a3+=r*r;a4+=r*g;a5+=r*b;a6+=g*g;a7+=g*b;a8+=b*b;}
      for(let x=xStart;x<xEnd;x++){
        const o=(row+x)*9;gH[o]=a0;gH[o+1]=a1;gH[o+2]=a2;gH[o+3]=a3;gH[o+4]=a4;gH[o+5]=a5;gH[o+6]=a6;gH[o+7]=a7;gH[o+8]=a8;
        if(x+1<xEnd){
          if(x>=rs){const i=row+x-rs,r=sr[i],g=sg[i],b=sb[i];a0-=r;a1-=g;a2-=b;a3-=r*r;a4-=r*g;a5-=r*b;a6-=g*g;a7-=g*b;a8-=b*b;}
          if(x+rs+1<sw){const i=row+x+rs+1,r=sr[i],g=sg[i],b=sb[i];a0+=r;a1+=g;a2+=b;a3+=r*r;a4+=r*g;a5+=r*b;a6+=g*g;a7+=g*b;a8+=b*b;}
        }
      }
    }
  }
  for(let sy=0;sy<sh;sy++){
    const row=sy*sw,y0=sy>rs?sy-rs:0,y1=sy+rs<sh?sy+rs:sh-1,ny=y1-y0+1;
    for(let sx=0;sx<sw;sx++){
      if(dist[row+sx]>solveR)continue;
      const x0=sx>rs?sx-rs:0,x1=sx+rs<sw?sx+rs:sw-1,inv=1/(ny*(x1-x0+1));
      let a0=0,a1=0,a2=0,a3=0,a4=0,a5=0,a6=0,a7=0,a8=0;
      for(let yy=y0;yy<=y1;yy++){const o=(yy*sw+sx)*9;a0+=gH[o];a1+=gH[o+1];a2+=gH[o+2];a3+=gH[o+3];a4+=gH[o+4];a5+=gH[o+5];a6+=gH[o+6];a7+=gH[o+7];a8+=gH[o+8];}
      const o=(row+sx)*9;gM[o]=a0*inv;gM[o+1]=a1*inv;gM[o+2]=a2*inv;gM[o+3]=a3*inv;gM[o+4]=a4*inv;gM[o+5]=a5*inv;gM[o+6]=a6*inv;gM[o+7]=a7*inv;gM[o+8]=a8*inv;
    }
  }

  const eps=CLEAN.guideEps;
  for(let iter=0;iter<2;iter++){
    const pLim=iter===0?2*rs:hR,sLim=iter===0?rs:solveR;
    for(let sy=0;sy<sh;sy++){
      const row=sy*sw;let sx=0;
      while(sx<sw){
        while(sx<sw&&dist[row+sx]>pLim)sx++;
        if(sx>=sw)break;
        const xStart=sx;while(sx<sw&&dist[row+sx]<=pLim)sx++;
        const xEnd=sx,w0=xStart>rs?xStart-rs:0,w1=xStart+rs<sw?xStart+rs:sw-1;
        let s0=0,s1=0,s2=0,s3=0,s4=0;
        for(let xx=w0;xx<=w1;xx++){const i=row+xx,p=sp[i];s0+=p;s1+=p*p;s2+=sr[i]*p;s3+=sg[i]*p;s4+=sb[i]*p;}
        for(let x=xStart;x<xEnd;x++){
          const o=(row+x)*5;pH[o]=s0;pH[o+1]=s1;pH[o+2]=s2;pH[o+3]=s3;pH[o+4]=s4;
          if(x+1<xEnd){
            if(x>=rs){const i=row+x-rs,p=sp[i];s0-=p;s1-=p*p;s2-=sr[i]*p;s3-=sg[i]*p;s4-=sb[i]*p;}
            if(x+rs+1<sw){const i=row+x+rs+1,p=sp[i];s0+=p;s1+=p*p;s2+=sr[i]*p;s3+=sg[i]*p;s4+=sb[i]*p;}
          }
        }
      }
    }
    for(let sy=0;sy<sh;sy++){
      const row=sy*sw,y0=sy>rs?sy-rs:0,y1=sy+rs<sh?sy+rs:sh-1,ny=y1-y0+1;
      for(let sx=0;sx<sw;sx++){
        const d=dist[row+sx];if(d>solveR)continue;
        const idx=row+sx,wo=idx*5;
        if(d>sLim){wBuf[wo]=wBuf[wo+1]=wBuf[wo+2]=wBuf[wo+3]=wBuf[wo+4]=0;continue;}
        const x0=sx>rs?sx-rs:0,x1=sx+rs<sw?sx+rs:sw-1,inv=1/(ny*(x1-x0+1));
        let s0=0,s1=0,s2=0,s3=0,s4=0;
        for(let yy=y0;yy<=y1;yy++){const o=(yy*sw+sx)*5;s0+=pH[o];s1+=pH[o+1];s2+=pH[o+2];s3+=pH[o+3];s4+=pH[o+4];}
        const mp=s0*inv,vp=s1*inv-mp*mp;
        if(vp<1e-4){wBuf[wo]=wBuf[wo+1]=wBuf[wo+2]=wBuf[wo+3]=wBuf[wo+4]=0;continue;}
        const go=idx*9,mr=gM[go],mg=gM[go+1],mb=gM[go+2];
        const c00=gM[go+3]-mr*mr+eps,c01=gM[go+4]-mr*mg,c02=gM[go+5]-mr*mb,c11=gM[go+6]-mg*mg+eps,c12=gM[go+7]-mg*mb,c22=gM[go+8]-mb*mb+eps;
        const k00=c11*c22-c12*c12,k01=c02*c12-c01*c22,k02=c01*c12-c02*c11,k11=c00*c22-c02*c02,k12=c01*c02-c00*c12,k22=c00*c11-c01*c01;
        const det=c00*k00+c01*k01+c02*k02;
        if(det<=1e-12){wBuf[wo]=wBuf[wo+1]=wBuf[wo+2]=wBuf[wo+3]=wBuf[wo+4]=0;continue;}
        const invDet=1/det,cr=s2*inv-mr*mp,cg=s3*inv-mg*mp,cb=s4*inv-mb*mp;
        const ar=(k00*cr+k01*cg+k02*cb)*invDet,ag=(k01*cr+k11*cg+k12*cb)*invDet,ab=(k02*cr+k12*cg+k22*cb)*invDet,b=mp-(ar*mr+ag*mg+ab*mb);
        let r2=(ar*cr+ag*cg+ab*cb)/vp;if(r2<0)r2=0;else if(r2>1)r2=1;
        const wt=r2>CLEAN.guideMinR2?(r2-CLEAN.guideMinR2)*vp:0;
        wBuf[wo]=wt*ar;wBuf[wo+1]=wt*ag;wBuf[wo+2]=wt*ab;wBuf[wo+3]=wt*b;wBuf[wo+4]=wt;
      }
    }
    for(let sy=0;sy<sh;sy++){
      const row=sy*sw;
      for(let sx=0;sx<sw;sx++){
        if(dist[row+sx]>solveR)continue;
        const x0=sx>rs?sx-rs:0,x1=sx+rs<sw?sx+rs:sw-1;
        let a0=0,a1=0,a2=0,a3=0,a4=0;
        for(let xx=x0;xx<=x1;xx++){const j=row+xx;if(dist[j]>sLim)continue;const o=j*5;a0+=wBuf[o];a1+=wBuf[o+1];a2+=wBuf[o+2];a3+=wBuf[o+3];a4+=wBuf[o+4];}
        const o=(row+sx)*5;wH[o]=a0;wH[o+1]=a1;wH[o+2]=a2;wH[o+3]=a3;wH[o+4]=a4;
      }
    }
    for(let sy=0;sy<sh;sy++){
      const row=sy*sw,y0=sy>rs?sy-rs:0,y1=sy+rs<sh?sy+rs:sh-1,ny=y1-y0+1;
      for(let sx=0;sx<sw;sx++){
        if(dist[row+sx]>bandS)continue;
        const x0=sx>rs?sx-rs:0,x1=sx+rs<sw?sx+rs:sw-1,inv=1/(ny*(x1-x0+1));
        let a0=0,a1=0,a2=0,a3=0,a4=0;
        for(let yy=y0;yy<=y1;yy++){const j=yy*sw+sx;if(dist[j]>solveR)continue;const o=j*5;a0+=wH[o];a1+=wH[o+1];a2+=wH[o+2];a3+=wH[o+3];a4+=wH[o+4];}
        const idx=row+sx,o=idx*5;mW[o]=a0*inv;mW[o+1]=a1*inv;mW[o+2]=a2*inv;mW[o+3]=a3*inv;mW[o+4]=a4*inv;
        if(iter===0&&mW[o+4]>1e-4){const q=(mW[o]*sr[idx]+mW[o+1]*sg[idx]+mW[o+2]*sb[idx]+mW[o+3])/mW[o+4];sp[idx]=q<=0?0:q>=1?1:q;}
      }
    }
  }
  return mW;
}

function guidedSnap(shape:Uint8Array,guide:Uint8ClampedArray,fullWidth:number,bx:number,by:number,bw:number,bh:number,radius:number,band:number){
  const total=bw*bh,sub=radius>=10&&Math.max(bw,bh)>256?6:Math.max(bw,bh)>512?2:1;
  const sw=Math.ceil(bw/sub),sh=Math.ceil(bh/sub),rs=Math.max(2,Math.round(radius/sub)),n=sw*sh;
  const sp=getF32(0,n),sr=getF32(1,n),sg=getF32(2,n),sb=getF32(3,n),dist=getU8(10,n);
  if(sub===1){for(let i=0;i<n;i++)sp[i]=shape[i];}
  else{
    const d1=sub>>>1;
    for(let sy=0;sy<sh;sy++){
      const y0=sy*sub,y1=y0+d1<bh?y0+d1:bh-1,r0=y0*bw,r1=y1*bw,dr=sy*sw;
      for(let sx=0;sx<sw;sx++){const x0=sx*sub,x1=x0+d1<bw?x0+d1:bw-1;sp[dr+sx]=(shape[r0+x0]+shape[r0+x1]+shape[r1+x0]+shape[r1+x1])*0.25;}
    }
  }
  for(let sy=0;sy<sh;sy++){
    const r=sy*sw;
    for(let sx=0;sx<sw;sx++){const i=r+sx,v=sp[i];dist[i]=((v>0&&v<1)||(sx>0&&sp[i-1]!==v)||(sx+1<sw&&sp[i+1]!==v)||(sy>0&&sp[i-sw]!==v)||(sy+1<sh&&sp[i+sw]!==v))?0:250;}
  }
  for(let sy=0;sy<sh;sy++){const r=sy*sw;for(let sx=0;sx<sw;sx++){const i=r+sx;let d=dist[i];if(!d)continue;if(sx>0&&dist[i-1]+1<d)d=dist[i-1]+1;if(sy>0&&dist[i-sw]+1<d)d=dist[i-sw]+1;dist[i]=d;}}
  for(let sy=sh-1;sy>=0;sy--){const r=sy*sw;for(let sx=sw-1;sx>=0;sx--){const i=r+sx;let d=dist[i];if(sx+1<sw&&dist[i+1]+1<d)d=dist[i+1]+1;if(sy+1<sh&&dist[i+sw]+1<d)d=dist[i+sw]+1;dist[i]=d;}}

  const bandS=Math.ceil(band/sub),solveR=bandS+rs,hR=solveR+rs,gR=hR+rs,level=unitLevels;
  if(sub===1){
    for(let sy=0;sy<sh;sy++){const dr=sy*sw,gr=((by+sy)*fullWidth+bx)*4;for(let sx=0;sx<sw;sx++){if(dist[dr+sx]>gR)continue;const s=gr+(sx<<2);sr[dr+sx]=level[guide[s]];sg[dr+sx]=level[guide[s+1]];sb[dr+sx]=level[guide[s+2]];}}
  }else{
    const d1=sub>>>1;
    for(let sy=0;sy<sh;sy++){
      const dr=sy*sw,y0=sy*sub,y1=y0+d1<bh?y0+d1:bh-1,g0=((by+y0)*fullWidth+bx)*4,g1=((by+y1)*fullWidth+bx)*4;
      for(let sx=0;sx<sw;sx++){
        if(dist[dr+sx]>gR)continue;
        const x0=sx*sub,x1=x0+d1<bw?x0+d1:bw-1,a=g0+(x0<<2),b=g0+(x1<<2),c=g1+(x0<<2),e=g1+(x1<<2);
        sr[dr+sx]=(level[guide[a]]+level[guide[b]]+level[guide[c]]+level[guide[e]])*0.25;
        sg[dr+sx]=(level[guide[a+1]]+level[guide[b+1]]+level[guide[c+1]]+level[guide[e+1]])*0.25;
        sb[dr+sx]=(level[guide[a+2]]+level[guide[b+2]]+level[guide[c+2]]+level[guide[e+2]])*0.25;
      }
    }
  }

  const mW=workerSolver?.(sp,sr,sg,sb,dist,sw,sh,rs,bandS,CLEAN.guideEps,CLEAN.guideMinR2)
    ??referenceWeights(sp,sr,sg,sb,dist,sw,sh,rs,bandS);
  const out=getU8(1,total);out.set(shape.subarray(0,total));
  let chCap=Math.min(total,Math.max(4096,(bw+bh)*sub*(bandS+2)));
  let changes=getI32(6,chCap),nChanges=0;
  for(let sy=0;sy<sh;sy++){
    const row=sy*sw,y0=sy*sub,y1=y0+sub<bh?y0+sub:bh;
    for(let sx=0;sx<sw;sx++){
      if(dist[row+sx]>bandS)continue;
      const o=(row+sx)*5,w=mW[o+4];if(w<=1e-4)continue;
      const ar=mW[o],ag=mW[o+1],ab=mW[o+2],b=mW[o+3],thr=0.5*w,x0=sx*sub,x1=x0+sub<bw?x0+sub:bw;
      for(let y=y0;y<y1;y++){
        const gr=((by+y)*fullWidth+bx)*4,oRow=y*bw;
        for(let x=x0;x<x1;x++){
          const s=gr+(x<<2),nv=(ar*level[guide[s]]+ag*level[guide[s+1]]+ab*level[guide[s+2]]+b)>=thr?1:0,p=oRow+x;
          if(nv!==shape[p]){
            if(nChanges===chCap){const next=Math.min(total,chCap*2),a=new Int32Array(next);a.set(changes.subarray(0,chCap));i32Pool[6]=changes=a;chCap=next;}
            out[p]=nv;changes[nChanges++]=p;
          }
        }
      }
    }
  }
  if(nChanges>0){
    const seen=getU8(2,total),grp=getI32(7,nChanges);
    for(let k=0;k<nChanges;k++){
      const start=changes[k];if(out[start]!==1||shape[start]===1||seen[start])continue;
      let size=0,kept=false;grp[size++]=start;seen[start]=1;
      for(let j=0;j<size;j++){
        const p=grp[j],x=p%bw;
        const look=(q:number)=>{if(out[q]!==1)return;if(shape[q]===1){kept=true;return;}if(!seen[q]){seen[q]=1;grp[size++]=q;}};
        if(x>0)look(p-1);if(x+1<bw)look(p+1);if(p>=bw)look(p-bw);if(p+bw<total)look(p+bw);
      }
      if(!kept)for(let j=0;j<size;j++)out[grp[j]]=0;
    }
    for(let k=0;k<nChanges;k++)seen[changes[k]]=0;
  }
  return {out,changes,nChanges};
}

function morph3Pass(src:Uint8Array,dst:Uint8Array,tmp:Uint8Array,ww:number,wh:number,keep:boolean){
  const lastX=ww-1,tot=ww*wh;
  if(keep){
    for(let y=0;y<wh;y++){
      const r=y*ww;tmp[r]=0;tmp[r+lastX]=0;
      for(let x=1;x<lastX;x++)tmp[r+x]=src[r+x-1]&src[r+x]&src[r+x+1];
    }
    dst.fill(0,0,ww);dst.fill(0,tot-ww,tot);
    for(let i=ww;i<tot-ww;i++)dst[i]=tmp[i-ww]&tmp[i]&tmp[i+ww];
  }else{
    for(let y=0;y<wh;y++){
      const r=y*ww;
      tmp[r]=ww>1?(src[r]|src[r+1]):src[r];
      tmp[r+lastX]=ww>1?(src[r+lastX-1]|src[r+lastX]):src[r+lastX];
      for(let x=1;x<lastX;x++)tmp[r+x]=src[r+x-1]|src[r+x]|src[r+x+1];
    }
    for(let x=0;x<ww;x++){dst[x]=wh>1?(tmp[x]|tmp[x+ww]):tmp[x];dst[tot-ww+x]=wh>1?(tmp[tot-2*ww+x]|tmp[tot-ww+x]):tmp[tot-ww+x];}
    for(let i=ww;i<tot-ww;i++)dst[i]=tmp[i-ww]|tmp[i]|tmp[i+ww];
  }
}
/** 3 x 3 open/close in both orders on changed 32 x 32 tiles only: removes 1 px combs and hairs. */
function noHairs(before:Uint8Array,snapped:Uint8Array,w:number,h:number,changes:Int32Array,nChanges:number){
  const T=32,M=5,across=Math.ceil(w/T),tiles=new Set<number>();
  for(let k=0;k<nChanges;k++){const i=changes[k];if(before[i]!==snapped[i]){const x=i%w;tiles.add((((i-x)/w/T)|0)*across+((x/T)|0));}}
  if(!tiles.size)return;
  const cap=(T+2*M)*(T+2*M),win=getU8(4,cap),t1=getU8(5,cap),t2=getU8(6,cap),t3=getU8(7,cap),t4=getU8(8,cap),tmp=getU8(9,cap),edits:number[]=[];
  for(const tile of tiles){
    const tx=(tile%across)*T,ty=Math.floor(tile/across)*T,cx1=Math.min(w,tx+T),cy1=Math.min(h,ty+T);
    const x0=Math.max(0,tx-M),y0=Math.max(0,ty-M),ww=Math.min(w,cx1+M)-x0,wh=Math.min(h,cy1+M)-y0;
    for(let y=0;y<wh;y++)win.set(snapped.subarray((y0+y)*w+x0,(y0+y)*w+x0+ww),y*ww);
    morph3Pass(win,t1,tmp,ww,wh,true);morph3Pass(t1,t2,tmp,ww,wh,false);morph3Pass(t2,t1,tmp,ww,wh,false);morph3Pass(t1,t3,tmp,ww,wh,true);
    morph3Pass(win,t1,tmp,ww,wh,false);morph3Pass(t1,t2,tmp,ww,wh,true);morph3Pass(t2,t1,tmp,ww,wh,true);morph3Pass(t1,t4,tmp,ww,wh,false);
    for(let y=ty;y<cy1;y++)for(let x=tx;x<cx1;x++){
      const i=y*w+x;if(before[i]===snapped[i])continue;
      const j=(y-y0)*ww+x-x0,nv=t3[j]===t4[j]?t3[j]:before[i];
      if(nv!==snapped[i])edits.push(i,nv);
    }
  }
  for(let k=0;k<edits.length;k+=2)snapped[edits[k]]=edits[k+1];
}

/** Keeps connected snap pieces within `reach` of SAM's outline, or high-contrast bleeds up to 3x `reach`. */
function noDeepCuts(before:Uint8Array,snapped:Uint8Array,w:number,h:number,reach:number,changes:Int32Array,nChanges:number,guide:Uint8ClampedArray,fullWidth:number,bx:number,by:number){
  const total=w*h,mark=getU8(2,total);let count=0;
  for(let k=0;k<nChanges;k++){const i=changes[k];if(before[i]!==snapped[i]){mark[i]=1;count++;}}
  if(!count)return;
  const depth=getU8(11,total),piece=getI32(7,count),ring=getI32(8,count);
  for(let ci=0;ci<nChanges;ci++){
    const start=changes[ci];if(mark[start]!==1)continue;
    let size=0,head=0,tail=0,deepest=0;piece[size++]=start;mark[start]=2;depth[start]=0;
    for(let k=0;k<size;k++){
      const p=piece[k],x=p%w,y=(p-x)/w;let onEdge=false;
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        const nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=w||ny>=h||(!dx&&!dy))continue;
        const q=ny*w+nx;
        if(mark[q]===1){mark[q]=2;depth[q]=0;piece[size++]=q;}
        else if(!mark[q]&&(!dx!==!dy)&&before[q]!==before[p])onEdge=true;
      }
      if(onEdge){depth[p]=1;ring[tail++]=p;}
    }
    while(head<tail){
      const p=ring[head++],x=p%w,y=(p-x)/w,d=depth[p];if(d>deepest)deepest=d;
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        const nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=w||ny>=h)continue;
        const q=ny*w+nx;if(mark[q]===2&&!depth[q]){depth[q]=d<254?d+1:254;ring[tail++]=q;}
      }
    }
    if(deepest>reach){
      let allowTrim=false;
      if(deepest<=reach*CLEAN.highContrastReachMult){
        let allTrim=true,pr=0,pg=0,pb=0,ir=0,ig=0,ib=0,ic=0,outEdges=0;
        for(let k=0;k<size;k++){
          const p=piece[k];if(before[p]!==1||snapped[p]!==0){allTrim=false;break;}
          const x=p%w,y=(p-x)/w,gi=((by+y)*fullWidth+bx+x)*4;
          pr+=guide[gi];pg+=guide[gi+1];pb+=guide[gi+2];
          if(x>0){if(before[p-1]===0)outEdges++;else if(snapped[p-1]===1){ir+=guide[gi-4];ig+=guide[gi-3];ib+=guide[gi-2];ic++;}}
          if(x+1<w){if(before[p+1]===0)outEdges++;else if(snapped[p+1]===1){ir+=guide[gi+4];ig+=guide[gi+5];ib+=guide[gi+6];ic++;}}
          if(y>0){const qi=gi-fullWidth*4;if(before[p-w]===0)outEdges++;else if(snapped[p-w]===1){ir+=guide[qi];ig+=guide[qi+1];ib+=guide[qi+2];ic++;}}
          if(y+1<h){const qi=gi+fullWidth*4;if(before[p+w]===0)outEdges++;else if(snapped[p+w]===1){ir+=guide[qi];ig+=guide[qi+1];ib+=guide[qi+2];ic++;}}
        }
        if(allTrim&&ic>0&&outEdges>ic*1.2&&Math.hypot(pr/size-ir/ic,pg/size-ig/ic,pb/size-ib/ic)>=CLEAN.highContrastTrim)allowTrim=true;
      }
      if(!allowTrim)for(let k=0;k<size;k++)snapped[piece[k]]=before[piece[k]];
    }
  }
  for(let k=0;k<nChanges;k++)mark[changes[k]]=0;
}

function lengthChange(before:Uint8Array,after:Uint8Array,w:number,h:number,changes:Int32Array,nChanges:number){
  let change=0;const total=w*h;
  for(let k=0;k<nChanges;k++){
    const p=changes[k];if(before[p]===after[p])continue;
    const x=p%w,pair=(q:number)=>{change+=(after[p]!==after[q]?1:0)-(before[p]!==before[q]?1:0);};
    if(x+1<w)pair(p+1);if(p+w<total)pair(p+w);
    if(x>0&&before[p-1]===after[p-1])pair(p-1);if(p>=w&&before[p-w]===after[p-w])pair(p-w);
  }
  return change;
}
function outlineLength(on:Uint8Array,w:number,h:number){
  let n=0;
  for(let y=0;y<h;y++){const r=y*w;for(let x=0;x<w;x++){const p=r+x;if(x+1<w&&on[p]!==on[p+1])n++;if(y+1<h&&on[p]!==on[p+w])n++;}}
  return n;
}
