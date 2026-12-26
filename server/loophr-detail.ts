/** Work in strips so tensor and detail planes don't scale with picture height.
 * All band arithmetic stays in floating point, including dark fabric. */
type Plane=Float32Array;
const clamp=(x:number)=>Math.min(1,Math.max(0,x));
function ramp(x:number,lo:number,hi:number){
  const t=clamp((x-lo)/(hi-lo));
  return t*t*(3-2*t);
}

function box(a:Plane,w:number,r:number){
  const b=new Float32Array(a.length),c=new Float32Array(a.length);
  const d=2*r+1,last=a.length-w;
  for(let y=0;y<a.length;y+=w){
    let s=a[y]*r;
    for(let j=0;j<=r;j++)s+=a[y+Math.min(w-1,j)];
    for(let x=0;x<w;x++){
      b[y+x]=s/d;
      s+=a[y+Math.min(w-1,x+r+1)]-a[y+Math.max(0,x-r)];
    }
  }
  for(let x=0;x<w;x++){
    let s=b[x]*r;
    for(let j=0;j<=r;j++)s+=b[x+Math.min(last,j*w)];
    for(let y=0;y<a.length;y+=w){
      c[y+x]=s/d;
      s+=b[x+Math.min(last,y+(r+1)*w)]-b[x+Math.max(0,y-r*w)];
    }
  }
  return c;
}

function luminance(a:Buffer,start:number,n:number){
  const p=new Float32Array(n);
  for(let i=0,j=start*3;i<n;i++,j+=3)p[i]=a[j]*.299+a[j+1]*.587+a[j+2]*.114;
  return p;
}

/** Average along the direction of a strand, across noise but not across its edges.
 * When gradients disagree, favour the isotropic low-pass instead. */
function directional(raw:Plane,w:number){
  const n=raw.length,soft=box(raw,w,1);
  const diff=new Float32Array(n),xy=new Float32Array(n),power=new Float32Array(n);
  for(let i=w+1;i<n-w-1;i++){
    if(i%w===0||i%w===w-1)continue;
    const x=soft[i+1]-soft[i-1],y=soft[i+w]-soft[i-w];
    diff[i]=x*x-y*y;xy[i]=2*x*y;power[i]=x*x+y*y;
  }
  const a=box(diff,w,3),b=box(xy,w,3),e=box(power,w,3);
  const fine=box(soft,w,1),confidence=new Float32Array(n);
  for(let i=3*w;i<n-3*w;i++){
    const x=i%w;
    if(x<3||x>=w-3)continue;
    const length=Math.sqrt(a[i]*a[i]+b[i]*b[i]);
    const coherent=ramp(length/(e[i]+12),.12,.65);
    confidence[i]=coherent;
    if(!coherent)continue;
    // Quantize the tangent to one of eight directions on the pixel grid.
    const vertical=a[i]>0,sign=b[i]>0?-1:1;
    const ratio=Math.abs(b[i])/(length+Math.abs(a[i]));
    const minor=ratio>.75?2:ratio>.25?1:0;
    const far=vertical?2*w+sign*minor:2+sign*minor*w;
    const near=vertical?w+(minor===2?sign:0):1+(minor===2?sign*w:0);
    const along=(raw[i-far]+raw[i+far]+2*(raw[i-near]+raw[i+near])+3*raw[i])/9;
    // A coherent narrow ridge can be almost absent in the square average.
    // Restore that difference only when adjacent gradients agree.
    const ridge=ramp(length/(e[i]+1),.88,.98)*(along-soft[i]);
    fine[i]+=coherent*(.75*along+.25*soft[i]-fine[i])+7*Math.tanh(ridge/4.8);
  }
  return {fine,confidence};
}

/** The original provides colour, tone, structure and the permission to add
 * texture. A shifted model edge must never print a second outline. */
export function refineTexture(source:Buffer,model:Buffer,fallback:Buffer,w:number,h:number){
  const result=Buffer.allocUnsafe(source.length);
  const rows=128,halo=24;
  for(let top=0;top<h;top+=rows){
    const start=Math.max(0,top-halo)*w,end=Math.min(h,top+rows+halo)*w;
    const src=luminance(source,start,end-start),raw=luminance(model,start,end-start);
    const {fine,confidence}=directional(raw,w);
    const srcLow=box(box(src,w,4),w,4),modelLow=box(box(fine,w,3),w,3);
    const srcMid=box(src,w,2),texture=new Float32Array(src.length);
    for(let i=0;i<src.length;i++)texture[i]=Math.abs(src[i]-srcMid[i]);
    const energy=box(texture,w,5);
    // High contrast letters and silhouettes should retain the existing edge.
    // Spread that protection over both sides so a rim cannot form beside it.
    const contrast=new Float32Array(src.length);
    for(let i=2*w;i<src.length-2*w;i++){
      const x=i%w;
      const dx=src[i+Math.min(2,w-x-1)]-src[i-Math.min(2,x)],dy=src[i+2*w]-src[i-2*w];
      contrast[i]=dx*dx+dy*dy;
    }
    const strength=box(contrast,w,5);
    for(let pos=top*w;pos<Math.min(h,top+rows)*w;pos++){
      const i=pos-start,j=pos*3;
      const r=source[j],g=source[j+1],b=source[j+2];
      // Warm midtones get extra protection. Dark strands can still qualify
      // through strong directional evidence. No face detector is required.
      const warm=ramp(r-b,9,34)*ramp(r-g-.72*(g-b),3,22)*ramp(src[i],46,110);
      const support=ramp(energy[i],.12,.95);
      const edge=Math.abs(src[i]-srcLow[i]);
      const safe=(1-ramp(strength[i],360,1650))*(1-ramp(edge,12,32))*(1-ramp(Math.abs(srcLow[i]-modelLow[i]),14,48));
      const base=fallback[j+1]-g;
      const modelBand=fine[i]-modelLow[i];
      const sourceBand=src[i]-srcLow[i];
      const same=modelBand*sourceBand>=0;
      const aligned=same?1:1-ramp(edge,2,11);
      const detail=sourceBand*.55+1.0*(src[i]-srcMid[i])+
        modelBand*(.24+1.05*confidence[i])*aligned;
      const gain=18*Math.tanh(detail/18);
      const change=(1-warm)*(base+safe*(support*gain-base))+warm*.18*base;
      for(let k=0;k<3;k++)result[j+k]=Math.max(0,Math.min(255,Math.round(source[j+k]+change)));
    }
  }
  return result;
}
