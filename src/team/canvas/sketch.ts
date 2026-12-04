/** Sketch on the board (key P, rule 81): strokes in world units while the tool is on; when it is put away they become
 *  one picture (ink over white paper or faint underlay, the longest side 1024 px) placed where they were drawn, so
 *  Render drawing and every other block take it like any picture. */
export type SketchPoint={x:number;y:number};
export type SketchInk="ink"|"blue"|"red"|"graphite";
export const SKETCH_INKS=[
  {id:"ink",label:"Black",hex:"#141414"},
  {id:"blue",label:"Blueprint",hex:"#2fa8ff"},
  {id:"red",label:"Red pencil",hex:"#d9483b"},
  {id:"graphite",label:"Graphite",hex:"#5a6068"},
] as const;

export type Stroke={points:SketchPoint[];width:number;ink?:SketchInk;color?:string;straight?:boolean;timestamps?:number[]};
export type SketchBox={x:number;y:number;w:number;h:number};
export type SketchUnderlay={box:SketchBox;source:CanvasImageSource;opacity?:number};

/** A new point joins a stroke only once it is this far (screen pixels) from the last one: fewer points, smoother lines. */
export const SKETCH_STEP_PX=1.5;
/** The stroke width on screen; stored in world units, so it looks the same at any zoom it was drawn at. */
export const SKETCH_WIDTH_PX=3;
const PAD=24,LONGEST=1024;

export function strokeInkHex(stroke:Pick<Stroke,"ink"|"color">):string{
  if(stroke.color)return stroke.color;
  return SKETCH_INKS.find(entry=>entry.id===stroke.ink)?.hex??"#141414";
}

export function addPoint(stroke:Stroke,point:SketchPoint,zoom:number,timestamp?:number):Stroke{
  if(stroke.straight&&stroke.points.length>=1){
    const anchor=stroke.points[0],t0=stroke.timestamps?.[0]??0,t1=timestamp??t0;
    return {...stroke,points:[anchor,point],...(stroke.timestamps||timestamp!==undefined?{timestamps:[t0,t1]}:{})};
  }
  const last=stroke.points.at(-1);
  if(last&&Math.hypot(point.x-last.x,point.y-last.y)*zoom<SKETCH_STEP_PX)return stroke;
  return {
    ...stroke,
    points:[...stroke.points,point],
    ...(stroke.timestamps||timestamp!==undefined?{timestamps:[...(stroke.timestamps??stroke.points.map((_,i)=>i*16)),timestamp??Date.now()]}:{}),
  };
}

/** Centripetal Catmull-Rom interpolation (alpha = 0.5) eliminating cusps and self-intersections on rapid hand sketches. */
export function catmullRomPoints(points:readonly SketchPoint[],samplesPerSegment=6):SketchPoint[]{
  if(points.length<=2)return [...points];
  const pts:SketchPoint[]=[
    {x:2*points[0].x-points[1].x,y:2*points[0].y-points[1].y},
    ...points,
    {x:2*points[points.length-1].x-points[points.length-2].x,y:2*points[points.length-1].y-points[points.length-2].y},
  ];
  const out:SketchPoint[]=[points[0]];
  const alpha=0.5;
  const stepT=(tPrev:number,a:SketchPoint,b:SketchPoint)=>{
    const d=Math.hypot(b.x-a.x,b.y-a.y);
    return tPrev+Math.max(1e-4,Math.pow(d,alpha));
  };
  for(let i=1;i<pts.length-2;i++){
    const p0=pts[i-1],p1=pts[i],p2=pts[i+1],p3=pts[i+2];
    const t0=0,t1=stepT(t0,p0,p1),t2=stepT(t1,p1,p2),t3=stepT(t2,p2,p3);
    for(let s=1;s<=samplesPerSegment;s++){
      const t=t1+(t2-t1)*(s/samplesPerSegment);
      const blend=(a:SketchPoint,b:SketchPoint,ta:number,tb:number)=>({
        x:((tb-t)/(tb-ta))*a.x+((t-ta)/(tb-ta))*b.x,
        y:((tb-t)/(tb-ta))*a.y+((t-ta)/(tb-ta))*b.y,
      });
      const A1=blend(p0,p1,t0,t1),A2=blend(p1,p2,t1,t2),A3=blend(p2,p3,t2,t3);
      const B1=blend(A1,A2,t0,t2),B2=blend(A2,A3,t1,t3);
      out.push(blend(B1,B2,t1,t2));
    }
  }
  return out;
}

/** Velocity-based fountain/brush taper w(v) = wMin + (wMax - wMin) * exp(-k * v): slow strokes anchor corners, fast strokes taper crisply. */
export function velocityStrokeWidths(
  points:readonly SketchPoint[],
  timestamps:readonly number[]|undefined,
  baseWidth:number,
):number[]{
  if(!points.length)return [];
  if(points.length===1)return [baseWidth];
  const wMin=baseWidth*0.45,wMax=baseWidth*1.35,k=0.7;
  const out:number[]=[baseWidth];
  for(let i=1;i<points.length;i++){
    const dx=points[i].x-points[i-1].x,dy=points[i].y-points[i-1].y;
    const dt=timestamps&&timestamps[i]!==undefined&&timestamps[i-1]!==undefined?Math.max(1,timestamps[i]-timestamps[i-1]):16;
    const v=Math.hypot(dx,dy)/dt;
    out.push(wMin+(wMax-wMin)*Math.exp(-k*v));
  }
  return out;
}

/** Snap a line segment to 15-degree increments (Shift) or toward the nearer horizon vanishing point / vertical in 2-point perspective. */
export function snapPoint(
  start:SketchPoint,
  current:SketchPoint,
  options:{shift?:boolean;vanishingPoints?:readonly [SketchPoint,SketchPoint]}={},
):SketchPoint{
  const dx=current.x-start.x,dy=current.y-start.y,len=Math.hypot(dx,dy);
  if(len<1e-3)return current;
  if(options.vanishingPoints){
    const [vp1,vp2]=options.vanishingPoints;
    const dirs:SketchPoint[]=[
      {x:0,y:1},
      ...([vp1,vp2].map(vp=>{
        const vx=vp.x-start.x,vy=vp.y-start.y,vl=Math.hypot(vx,vy)||1;
        return {x:vx/vl,y:vy/vl};
      })),
    ];
    let bestDir=dirs[0],bestDot=0;
    for(const dir of dirs){
      const dot=(dx*dir.x+dy*dir.y)/len;
      if(Math.abs(dot)>Math.abs(bestDot)){bestDot=dot;bestDir=dir;}
    }
    const signedLen=bestDot*len;
    return {x:start.x+bestDir.x*signedLen,y:start.y+bestDir.y*signedLen};
  }
  if(options.shift){
    const step=Math.PI/12; // 15 deg
    const angle=Math.round(Math.atan2(dy,dx)/step)*step;
    return {x:start.x+Math.cos(angle)*len,y:start.y+Math.sin(angle)*len};
  }
  return current;
}

/** Find a board picture or 3D card underneath >= 50% of sketch points so tracing can lock to its frame as an underlay. */
export function findSketchUnderlay<T extends SketchBox&{kind:string}>(
  strokes:readonly Stroke[],
  items:readonly T[],
):T|undefined{
  const allPts=strokes.flatMap(s=>s.points);
  if(!allPts.length)return undefined;
  let best:T|undefined,bestRatio=0;
  for(const item of [...items].reverse()){
    if(item.kind!=="image")continue;
    let hits=0;
    for(const p of allPts){
      if(p.x>=item.x&&p.x<=item.x+item.w&&p.y>=item.y&&p.y<=item.y+item.h)hits++;
    }
    const ratio=hits/allPts.length;
    if(ratio>=0.5&&ratio>bestRatio){best=item;bestRatio=ratio;}
  }
  return best;
}

/** The box around all strokes (their width included), with room around it; undefined when nothing was drawn. */
export function sketchBounds(strokes:readonly Stroke[],pad=PAD):SketchBox|undefined{
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  for(const s of strokes)for(const p of s.points){x0=Math.min(x0,p.x-s.width);y0=Math.min(y0,p.y-s.width);x1=Math.max(x1,p.x+s.width);y1=Math.max(y1,p.y+s.width);}
  if(!Number.isFinite(x0))return undefined;
  return {x:Math.floor(x0-pad),y:Math.floor(y0-pad),w:Math.ceil(x1-x0+2*pad),h:Math.ceil(y1-y0+2*pad)};
}

/** An SVG path through the points, smoothed with centripetal Catmull-Rom subdivision; a single point is a dot. */
export function strokePath(points:readonly SketchPoint[]):string{
  if(!points.length)return "";
  const f=(n:number)=>Math.round(n*10)/10,[a]=points;
  if(points.length===1)return `M${f(a.x)} ${f(a.y)}l0.1 0`;
  if(points.length===2)return `M${f(a.x)} ${f(a.y)}L${f(points[1].x)} ${f(points[1].y)}`;
  const smooth=catmullRomPoints(points,4);
  let d=`M${f(smooth[0].x)} ${f(smooth[0].y)}`;
  for(let i=1;i<smooth.length-1;i++){const p=smooth[i],q=smooth[i+1];d+=`Q${f(p.x)} ${f(p.y)} ${f((p.x+q.x)/2)} ${f((p.y+q.y)/2)}`;}
  const z=smooth[smooth.length-1];return `${d}L${f(z.x)} ${f(z.y)}`;
}

/** The picture's size: the longest side 1024 px, so a small sketch still reaches a render model at a useful size. */
export function sketchRaster(box:{w:number;h:number},longest=LONGEST){
  const scale=longest/Math.max(box.w,box.h,1);
  return {width:Math.max(1,Math.round(box.w*scale)),height:Math.max(1,Math.round(box.h*scale)),scale};
}

const PAPER="white";

/** The strokes as a PNG file and the world box it covers (composites over an optional translucent traced underlay). */
export async function sketchFile(
  strokes:readonly Stroke[],
  underlay?:SketchUnderlay,
):Promise<{file:File;box:SketchBox}|undefined>{
  const box=underlay?underlay.box:sketchBounds(strokes);
  if(!box)return undefined;
  const {width,height,scale}=sketchRaster(box),canvas=new OffscreenCanvas(width,height),c=canvas.getContext("2d")!;
  c.fillStyle=PAPER;c.fillRect(0,0,width,height);
  if(underlay){
    c.save();
    c.globalAlpha=underlay.opacity??0.35;
    c.drawImage(underlay.source,0,0,width,height);
    c.restore();
  }
  c.lineCap="round";c.lineJoin="round";
  c.setTransform(scale,0,0,scale,-box.x*scale,-box.y*scale);
  for(const s of strokes){
    const color=strokeInkHex(s);
    c.strokeStyle=color;
    if(s.points.length<=2||s.straight){
      c.lineWidth=s.width;
      c.stroke(new Path2D(strokePath(s.points)));
      continue;
    }
    const smooth=catmullRomPoints(s.points,4);
    const widths=velocityStrokeWidths(s.points,s.timestamps,s.width);
    for(let i=1;i<smooth.length;i++){
      const t=(i-1)/Math.max(1,smooth.length-1),wi=Math.min(widths.length-1,Math.floor(t*(widths.length-1)));
      c.lineWidth=widths[wi];
      c.beginPath();
      c.moveTo(smooth[i-1].x,smooth[i-1].y);
      c.lineTo(smooth[i].x,smooth[i].y);
      c.stroke();
    }
  }
  const blob=await canvas.convertToBlob({type:"image/png"});
  return {file:new File([blob],"sketch.png",{type:"image/png"}),box};
}
