import {blankCanvas,sizeOf,type Bitmap} from "./bitmaps";
import {cleanLoop} from "../part-outline";
export type Edge=[number,number,number,number];
/** Exposed pixel boundaries, including holes. The mask itself is never modified. */
export function maskEdges(data:Uint8ClampedArray,w:number,h:number,threshold=8,directed=false):Edge[]{
  if(data.length!==w*h*4)throw new Error("Invalid mask dimensions");
  // One sequential pass over alpha. Keep just the open vertical runs,
  // avoiding a second strided read down each column of a full-size image.
  const edges:Edge[]=[],columns:Edge[]=[];
  const starts=new Int32Array(w+1),directions=new Int8Array(w+1);
  for(let y=0;y<=h;y++){
    let start=0,direction=0,left=0;
    for(let x=0;x<=w;x++){
      const p=(y*w+x)*4+3;
      const below=x<w&&y<h&&data[p]>threshold?1:0;
      const above=x<w&&y>0&&data[p-4*w]>threshold?1:0;
      // A sign flip splits a diagonal contact into two distinct edges.
      const horizontal=below-above,vertical=left-below;
      if(horizontal!==direction){
        if(direction)edges.push(directed&&direction<0?[x,y,start,y]:[start,y,x,y]);
        start=x;direction=horizontal;
      }
      if(vertical!==directions[x]){
        if(directions[x])columns.push(directed&&directions[x]<0?[x,y,x,starts[x]]:[x,starts[x],x,y]);
        starts[x]=y;directions[x]=vertical;
      }
      left=below;
    }
  }
  return edges.concat(columns);
}
const cache=new WeakMap<Bitmap,{revision:number;path:Path2D}>();
/** The selection glint moves on this tick; short enough to glide, not a frame-rate repaint. */
export const OUTLINE_FRAME_MS=70;
export const OUTLINE_PHASES=8;

type Pt=[number,number];
const edgeKey=(x:number,y:number)=>`${x},${y}`;

/** Chain axis-aligned mask segments into closed polygon loops so corners and staircases can be smoothed cleanly. */
export function traceMaskLoops(edges:Edge[],directed=false):Pt[][]{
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
    add(x1,y1,e1);
    if(directed)continue;
    add(x2,y2,e2);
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
          // With the selected side on the right, a right turn at a
          // diagonal contact stays on this island and never crosses over.
          const turn=candidates.find(c=>directed
            ?prevDx*(c.to[1]-curPt[1])-prevDy*(c.to[0]-curPt[0])>0
            :(c.to[0]-curPt[0])*prevDx+(c.to[1]-curPt[1])*prevDy===0);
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
export function smoothMaskLoop(loop:Pt[]):Pt[]{
  const n=loop.length;
  if(n<=4)return loop;
  // The shared contour fitter samples by distance. Averaging the vertices
  // of unequal runs pulled tiny steps halfway along a long straight edge.
  const clean=cleanLoop(loop.flat(),.5);
  if(clean.length<6)return loop;
  if(n<=12&&loop.every(([x,y],i)=>{
    const next=loop[(i+1)%n];
    return Math.abs(x-next[0])+Math.abs(y-next[1])<=2;
  })){
    // Too short for a line fit. Round tiny steps by at most 1/4 pixel.
    return loop.map((p,i)=>{
      const a=loop[(i+n-1)%n],b=loop[(i+1)%n];
      return [(a[0]+6*p[0]+b[0])/8,(a[1]+6*p[1]+b[1])/8];
    });
  }
  return Array.from({length:clean.length/2},(_,i)=>[clean[i*2],clean[i*2+1]]);
}

/** Trace the same half-coverage boundary used by picking. A fully translucent
 * brush selection still needs an outline even if it has no opaque centre. */
export function selectionLoops(data:Uint8ClampedArray,w:number,h:number){
  let level=8;
  for(let i=3;i<data.length;i+=4)if(data[i]>127){level=127;break;}
  const loops=traceMaskLoops(maskEdges(data,w,h,level,true),true);
  return loops.map(smoothMaskLoop);
}

/** The mask's outline as a path in its own pixels, computed once per bitmap and revision. */
export function maskOutlinePath(bitmap:Bitmap,revision=0):Path2D{
  let entry=cache.get(bitmap);
  if(!entry||entry.revision!==revision){
    const {w,h}=sizeOf(bitmap),copy=blankCanvas(w,h),c=copy.getContext("2d",{willReadFrequently:true})!;c.drawImage(bitmap,0,0);
    const loops=selectionLoops(c.getImageData(0,0,w,h).data,w,h);
    const path=new Path2D();
    for(const loop of loops){
      path.moveTo(...loop[0]);
      for(let i=1;i<loop.length;i++)path.lineTo(...loop[i]);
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
