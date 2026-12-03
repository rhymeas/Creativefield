/** A part's outline as straight runs and real corners, in a few milliseconds (user 2026-12-03: "a millisecond layer where
 *  we figure out all the corners"). A part map is a grid of pixels: drawn as is, a slanted or curved edge shows its
 *  pixel steps, and SAM's edge wobbles by a pixel or so. The outline is traced along the pixel edges, then straightened:
 *  every step or wobble within `tolerance` pixels of a straight run goes, every corner that turns further stays where
 *  it is (Douglas and Peucker, "Algorithms for the reduction of the number of points required to represent a digitized
 *  line or its caricature", 1973). The result is drawn at any size as a path: sharp corners, clean runs, no steps. */

/** One closed outline: x, y pairs in the map's pixel-corner coordinates (0..size). The inside is on the right when it
 *  is walked (y points down): outer outlines run clockwise on screen, holes the other way. */
export type Loop=number[];

/** Every closed outline of a shape (1 on, size x size), traced along the pixel edges, collinear points dropped. */
export function traceLoops(shape:ArrayLike<number>,size:number):Loop[]{
  const side=size+1,on=(x:number,y:number)=>x>=0&&y>=0&&x<size&&y<size&&shape[y*size+x]===1;
  /* Each pixel edge between inside and outside is one step from a corner to the next, inside on the right. A corner
     where two parts touch diagonally has two steps leaving it. */
  const first=new Int32Array(side*side).fill(-1),second=new Int32Array(side*side).fill(-1);
  const add=(from:number,to:number)=>{if(first[from]<0)first[from]=to;else second[from]=to;};
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    if(!on(x,y))continue;
    if(!on(x,y-1))add(y*side+x,y*side+x+1);
    if(!on(x+1,y))add(y*side+x+1,(y+1)*side+x+1);
    if(!on(x,y+1))add((y+1)*side+x+1,(y+1)*side+x);
    if(!on(x-1,y))add((y+1)*side+x,y*side+x);
  }
  const loops:Loop[]=[];
  const take=(at:number)=>{const to=first[at];if(to>=0){first[at]=second[at];second[at]=-1;}return to;};
  for(let start=0;start<first.length;start++){
    while(first[start]>=0){
      const points:number[]=[];let at=start,dx=0,dy=0;
      for(;;){
        const to=take(at);if(to<0)break;
        const nx=to%side-at%side,ny=Math.floor(to/side)-Math.floor(at/side);
        /* Only where the direction changes is a point kept. */
        if(nx!==dx||ny!==dy){points.push(at%side,Math.floor(at/side));dx=nx;dy=ny;}
        at=to;if(at===start)break;
      }
      if(points.length>=6)loops.push(points);
    }
  }
  return loops;
}

/** A closed outline with every point within `tolerance` of a straight run between kept points removed. */
export function simplifyLoop(loop:Loop,tolerance:number):Loop{
  const n=loop.length/2;if(n<=4)return loop;
  const x=(i:number)=>loop[2*(i%n)],y=(i:number)=>loop[2*(i%n)+1];
  /* Split the ring at its first point and the point farthest from it: two open runs, each simplified alone. */
  let far=0,best=-1;
  for(let i=1;i<n;i++){const d=(x(i)-x(0))**2+(y(i)-y(0))**2;if(d>best){best=d;far=i;}}
  const keep=new Uint8Array(n+1);keep[0]=keep[far]=keep[n]=1;
  const stack:[number,number][]=[[0,far],[far,n]],limit=tolerance*tolerance;
  while(stack.length){
    const [a,b]=stack.pop()!;if(b-a<2)continue;
    const ax=x(a),ay=y(a),bx=x(b),by=y(b),vx=bx-ax,vy=by-ay,length=vx*vx+vy*vy;
    let worst=-1,at=-1;
    for(let i=a+1;i<b;i++){
      const px=x(i)-ax,py=y(i)-ay;
      const d=length?(px*vy-py*vx)**2/length:px*px+py*py;
      if(d>worst){worst=d;at=i;}
    }
    if(worst>limit){keep[at]=1;stack.push([a,at],[at,b]);}
  }
  const out:Loop=[];for(let i=0;i<n;i++)if(keep[i])out.push(x(i),y(i));
  return out;
}

/** How the outline is cleaned, in pixels of a 1024 map (scaled to the map's size). */
export const OUTLINE={/** A corner turns this far (degrees) over cornerSpan pixels each way. */cornerAngle:35,
  /** Teeth, ledges and wobbles shorter than this barely turn over it: they are smoothed, corners are not. */cornerSpan:12,
  /** The Gaussian along the outline between corners. */smooth:4,/** Points closer than this to a straight run go. */tolerance:0.5};

/** A traced loop as one point per pixel of its length (the loop's runs are whole pixels). */
function densify(loop:Loop):Float64Array{
  const n=loop.length/2;let length=0;
  for(let i=0;i<n;i++){const j=(i+1)%n;length+=Math.abs(loop[2*j]-loop[2*i])+Math.abs(loop[2*j+1]-loop[2*i+1]);}
  const out=new Float64Array(length*2);let k=0;
  for(let i=0;i<n;i++){
    const j=(i+1)%n,x=loop[2*i],y=loop[2*i+1],dx=Math.sign(loop[2*j]-x),dy=Math.sign(loop[2*j+1]-y);
    const steps=Math.abs(loop[2*j]-x)+Math.abs(loop[2*j+1]-y);
    for(let t=0;t<steps;t++){out[k++]=x+dx*t;out[k++]=y+dy*t;}
  }
  return out;
}
/** Indexes of the loop's real corners: where it turns more than cornerAngle between the runs `span` points before and
 *  after, the most turning point among its neighbours. */
function cornersOf(p:Float64Array,span:number,angle:number):number[]{
  const n=p.length/2,turn=new Float64Array(n),cos=Math.cos(angle*Math.PI/180),at=(i:number)=>((i%n)+n)%n;
  for(let i=0;i<n;i++){
    const a=at(i-span),b=at(i+span);
    const ax=p[2*i]-p[2*a],ay=p[2*i+1]-p[2*a+1],bx=p[2*b]-p[2*i],by=p[2*b+1]-p[2*i+1];
    const la=Math.hypot(ax,ay),lb=Math.hypot(bx,by);
    turn[i]=la&&lb?1-(ax*bx+ay*by)/(la*lb):0;
  }
  const corners:number[]=[];
  for(let i=0;i<n;i++){
    if(turn[i]<1-cos)continue;
    /* The most turning point within `span` each way; of equals, the first. */
    let top=true;for(let k=1;k<=span&&top;k++)if(turn[at(i-k)]>=turn[i]||turn[at(i+k)]>turn[i])top=false;
    if(!top)continue;
    /* The apex itself: of the points near it, the one farthest from the chord across the corner (the most turning
       point can sit a pixel beside a sharp tip, and the runs mirrored through it would bend). */
    const a=at(i-span),b=at(i+span),cx=p[2*b]-p[2*a],cy=p[2*b+1]-p[2*a+1];
    let apex=i,far=-1;
    for(let k=-(span>>1);k<=span>>1;k++){
      const j=at(i+k),d=Math.abs((p[2*j]-p[2*a])*cy-(p[2*j+1]-p[2*a+1])*cx);
      if(d>far){far=d;apex=j;}
    }
    if(!corners.includes(apex))corners.push(apex);
  }
  return corners.sort((x,y)=>x-y);
}
/** Where a corner really is: where the straight lines through its two sides meet (each fitted to the pixels of that side
 *  by least squares). A pixel corner on a staircase sits up to half a pixel off its side's line; the runs mirrored
 *  through it would bend at their ends. Kept at the pixel when the sides are nearly parallel. Undefined for a rounded
 *  corner: its sides meet more than ROUNDED pixels outside it, and it is smoothed like the run it is part of (a
 *  lampshade's rounded corner got a point sticking out). */
const ROUNDED=1.25;
function placeCorner(p:Float64Array,c:number,before:number,after:number):[number,number]|undefined{
  const n=p.length/2,at=(i:number)=>((i%n)+n)%n,px=p[2*c],py=p[2*c+1];
  const fit=(from:number,to:number)=>{
    let mx=0,my=0;const m=to-from+1;for(let k=from;k<=to;k++){const j=at(c+k);mx+=p[2*j];my+=p[2*j+1];}mx/=m;my/=m;
    let xx=0,xy=0,yy=0;for(let k=from;k<=to;k++){const j=at(c+k),dx=p[2*j]-mx,dy=p[2*j+1]-my;xx+=dx*dx;xy+=dx*dy;yy+=dy*dy;}
    const t=0.5*Math.atan2(2*xy,xx-yy);return {mx,my,dx:Math.cos(t),dy:Math.sin(t)};
  };
  if(before<3||after<3)return [px,py];
  const l=fit(-before,0),r=fit(0,after),det=l.dx*r.dy-l.dy*r.dx;
  if(Math.abs(det)<Math.sin(10*Math.PI/180))return [px,py];
  const u=((r.mx-l.mx)*r.dy-(r.my-l.my)*r.dx)/det,x=l.mx+u*l.dx,y=l.my+u*l.dy;
  return Math.hypot(x-px,y-py)<=ROUNDED?[x,y]:undefined;
}
/** The points between two corners (open run a..b, ends at (ax, ay) and (bx, by)) smoothed with a Gaussian of `sigma`;
 *  past an end the run is mirrored through it, so a straight run stays straight and the corner does not move. */
function smoothRun(p:Float64Array,out:Float64Array,a:number,b:number,sigma:number,ax:number,ay:number,bx:number,by:number){
  const n=p.length/2,len=b-a,reach=Math.ceil(3*sigma),weights:number[]=[];
  let total=0;for(let k=-reach;k<=reach;k++){const w=Math.exp(-(k*k)/(2*sigma*sigma));weights.push(w);total+=w;}
  const point=(t:number):[number,number]=>{
    if(t<0){const [x,y]=point(-t);return [2*ax-x,2*ay-y];}
    if(t>len){const [x,y]=point(2*len-t);return [2*bx-x,2*by-y];}
    if(t===0)return [ax,ay];if(t===len)return [bx,by];
    const i=(a+t)%n;return [p[2*i],p[2*i+1]];
  };
  for(let t=1;t<len;t++){
    let sx=0,sy=0;
    for(let k=-reach;k<=reach;k++){const [x,y]=point(t+k),w=weights[k+reach];sx+=w*x;sy+=w*y;}
    const i=(a+t)%n;out[2*i]=sx/total;out[2*i+1]=sy/total;
  }
}
/** One loop cleaned: corners found at a scale where pixel steps, teeth and ledges do not turn, everything between them
 *  smoothed along the outline (corners stay sharp and where they were), then straightened. */
export function cleanLoop(loop:Loop,scale=1):Loop{
  const p=densify(loop),n=p.length/2;
  const span=Math.max(6,Math.round(OUTLINE.cornerSpan*scale)),sigma=Math.max(2,OUTLINE.smooth*scale);
  if(n<4*span)return simplifyLoop(loop,OUTLINE.tolerance);
  const out=p.slice(),found=cornersOf(p,span,OUTLINE.cornerAngle),corners:number[]=[],placed:[number,number][]=[];
  {
    const m=found.length,gap=(c:number)=>((found[(c+1)%m]-found[c])%n+n)%n||n;
    found.forEach((c,k)=>{const at=placeCorner(p,c,Math.min(span,gap((k-1+m)%m)>>1),Math.min(span,gap(k)>>1));if(at){corners.push(c);placed.push(at);}});
  }
  if(!corners.length){
    /* No corner: the whole ring is one run, smoothed around (a circle, an ellipse). */
    const reach=Math.ceil(3*sigma);let total=0;const weights:number[]=[];
    for(let k=-reach;k<=reach;k++){const w=Math.exp(-(k*k)/(2*sigma*sigma));weights.push(w);total+=w;}
    for(let i=0;i<n;i++){let sx=0,sy=0;for(let k=-reach;k<=reach;k++){const j=((i+k)%n+n)%n,w=weights[k+reach];sx+=w*p[2*j];sy+=w*p[2*j+1];}out[2*i]=sx/total;out[2*i+1]=sy/total;}
  }else{
    const m=corners.length;
    for(let c=0;c<m;c++){
      const a=corners[c],b=c+1<m?corners[c+1]:corners[0]+n,[ax,ay]=placed[c],[bx,by]=placed[(c+1)%m];
      smoothRun(p,out,a,b,sigma,ax,ay,bx,by);out[2*a]=ax;out[2*a+1]=ay;
    }
  }
  return simplifyLoop(Array.from(out),OUTLINE.tolerance);
}

/** A part's outlines, cleaned: what the lit part is drawn from (user 2026-12-03: "mathematically clean it up and avoid
 *  those weird tooth"). Corners keep their place and angle, teeth and ledges SAM or the photo snap left melt into the
 *  run they sit on, curves come out smooth. A few milliseconds for a 1024 map. */
export const partOutline=(shape:ArrayLike<number>,size:number):Loop[]=>traceLoops(shape,size).map(loop=>cleanLoop(loop,size/1024)).filter(loop=>loop.length>=6);
