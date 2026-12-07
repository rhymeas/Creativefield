import {blankCanvas,sizeOf,type Bitmap} from "./bitmaps";
export type Edge=[number,number,number,number];
/** Exposed pixel boundaries, including holes. The mask itself is never modified. */
export function maskEdges(data:Uint8ClampedArray,w:number,h:number,threshold=8):Edge[]{
  if(data.length!==w*h*4)throw new Error("Invalid mask dimensions");
  const edges:Edge[]=[],at=(x:number,y:number)=>x>=0&&y>=0&&x<w&&y<h&&data[(y*w+x)*4+3]>threshold;
  for(let y=0;y<=h;y++){
    let start=-1;
    for(let x=0;x<=w;x++){
      const edge=x<w&&at(x,y-1)!==at(x,y);
      if(edge&&start<0)start=x;
      if(!edge&&start>=0){edges.push([start,y,x,y]);start=-1;}
    }
  }
  for(let x=0;x<=w;x++){
    let start=-1;
    for(let y=0;y<=h;y++){
      const edge=y<h&&at(x-1,y)!==at(x,y);
      if(edge&&start<0)start=y;
      if(!edge&&start>=0){edges.push([x,start,x,y]);start=-1;}
    }
  }
  return edges;
}
const cache=new WeakMap<Bitmap,{revision:number;path:Path2D}>();
/** The selection glint moves on this tick; short enough to glide, not a frame-rate repaint. */
export const OUTLINE_FRAME_MS=70;
export const OUTLINE_PHASES=8;

type Pt=[number,number];
const edgeKey=(x:number,y:number)=>`${x},${y}`;

/** Chain axis-aligned mask segments into closed polygon loops so corners and staircases can be smoothed cleanly. */
export function traceMaskLoops(edges:Edge[]):Pt[][]{
  if(!edges.length)return [];
  const adj=new Map<string,Array<{to:Pt;toKey:string;used:boolean}>>();
  const add=(ax:number,ay:number,entry:{to:Pt;toKey:string;used:boolean})=>{
    const k=edgeKey(ax,ay),list=adj.get(k);
    if(list)list.push(entry);else adj.set(k,[entry]);
  };
  for(const [x1,y1,x2,y2] of edges){
    const k1=edgeKey(x1,y1),k2=edgeKey(x2,y2);
    const e1={to:[x2,y2] as Pt,toKey:k2,used:false};
    const e2={to:[x1,y1] as Pt,toKey:k1,used:false};
    add(x1,y1,e1);add(x2,y2,e2);
    (e1 as {twin?:typeof e2}).twin=e2;(e2 as {twin?:typeof e1}).twin=e1;
  }
  const loops:Pt[][]=[];
  for(const [startKey,list] of adj){
    for(const first of list){
      if(first.used)continue;
      const [sx,sy]=startKey.split(",").map(Number);
      const pts:Pt[]=[[sx,sy]];
      let cur=first,prevDx=first.to[0]-sx,prevDy=first.to[1]-sy,curPt:Pt=[sx,sy],curKey=startKey;
      while(true){
        cur.used=true;
        const twin=(cur as {twin?:{used:boolean}}).twin;
        if(twin)twin.used=true;
        curPt=cur.to;curKey=cur.toKey;
        if(curKey===startKey)break;
        pts.push(curPt);
        const candidates=adj.get(curKey)?.filter(c=>!c.used);
        if(!candidates?.length)break;
        /* Prefer turning vs going straight only when needed so kissing 1px corners stay separated cleanly. */
        let next=candidates[0];
        if(candidates.length>1){
          const turn=candidates.find(c=>(c.to[0]-curPt[0])*prevDx+(c.to[1]-curPt[1])*prevDy===0);
          if(turn)next=turn;
        }
        prevDx=next.to[0]-curPt[0];prevDy=next.to[1]-curPt[1];
        cur=next;
      }
      if(pts.length>=3)loops.push(pts);
    }
  }
  return loops;
}

/** Smooth jagged pixel staircases into antialiased curves while keeping true long box corners crisp. */
export function smoothMaskLoop(loop:Pt[],passes=3):Pt[]{
  if(loop.length<4)return loop;
  const n=loop.length;
  const len=(a:Pt,b:Pt)=>Math.hypot(b[0]-a[0],b[1]-a[1]);
  const sharp=loop.map((p,i)=>len(loop[(i-1+n)%n],p)>=8&&len(p,loop[(i+1)%n])>=8);
  let cur=loop;
  for(let pass=0;pass<passes;pass++){
    cur=cur.map((p,i)=>{
      if(sharp[i])return p;
      const a=cur[(i-1+n)%n],b=cur[(i+1)%n];
      return [0.25*a[0]+0.5*p[0]+0.25*b[0],0.25*a[1]+0.5*p[1]+0.25*b[1]];
    });
  }
  return cur;
}

/** The mask's outline as a path in its own pixels, computed once per bitmap and revision. */
export function maskOutlinePath(bitmap:Bitmap,revision=0):Path2D{
  let entry=cache.get(bitmap);
  if(!entry||entry.revision!==revision){
    const {w,h}=sizeOf(bitmap),copy=blankCanvas(w,h),c=copy.getContext("2d",{willReadFrequently:true})!;c.drawImage(bitmap,0,0);
    const loops=traceMaskLoops(maskEdges(c.getImageData(0,0,w,h).data,w,h));
    const path=new Path2D();
    for(const raw of loops){
      const n=raw.length,len=(a:Pt,b:Pt)=>Math.hypot(b[0]-a[0],b[1]-a[1]);
      const sharp=raw.map((p,i)=>len(raw[(i-1+n)%n],p)>=8&&len(p,raw[(i+1)%n])>=8);
      const pts=smoothMaskLoop(raw);
      const mid=(a:Pt,b:Pt):Pt=>[(a[0]+b[0])/2,(a[1]+b[1])/2];
      const start=mid(pts[n-1],pts[0]);
      path.moveTo(start[0],start[1]);
      for(let i=0;i<n;i++){
        const p=pts[i],next=mid(p,pts[(i+1)%n]);
        if(sharp[i]){path.lineTo(p[0],p[1]);path.lineTo(next[0],next[1]);}
        else path.quadraticCurveTo(p[0],p[1],next[0],next[1]);
      }
      path.closePath();
    }
    entry={revision,path};cache.set(bitmap,entry);
  }
  return entry.path;
}
/** A selection: a crisp 2 px accent contour with continuous Photoshop-style marching dashes.
 * `strength` dims it for regions that are only offered (Quick select hover). */
export function drawSelectionShimmer(ctx:CanvasRenderingContext2D,bitmap:Bitmap,revision:number,pixel:number,accent:string,strength=1){
  const path=maskOutlinePath(bitmap,revision),travel=(performance.now()/45)%12;
  ctx.save();ctx.lineJoin="round";ctx.lineCap="round";
  ctx.globalAlpha=.85*strength;ctx.lineWidth=2*pixel;ctx.strokeStyle=accent;ctx.stroke(path);
  ctx.globalAlpha=.92*strength;ctx.lineWidth=2*pixel;ctx.strokeStyle="#ffffff";ctx.setLineDash([6*pixel,6*pixel]);ctx.lineDashOffset=-travel*pixel;ctx.stroke(path);
  ctx.restore();
}
export function drawMaskOutline(ctx:CanvasRenderingContext2D,bitmap:Bitmap,revision:number,pixel:number,light:string,dark:string,phase=0){
  const path=maskOutlinePath(bitmap,revision);
  ctx.save();ctx.lineWidth=2*pixel;ctx.strokeStyle=dark;ctx.stroke(path);
  ctx.lineWidth=pixel;ctx.strokeStyle=light;ctx.setLineDash([4*pixel,4*pixel]);ctx.lineDashOffset=-phase*pixel;ctx.stroke(path);ctx.restore();
}
