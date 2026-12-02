/** Sketch on the board (key P, rule 81): strokes in world units while the tool is on; when it is put away they become
 *  one picture (dark ink on white paper, the longest side 1024 px) placed where they were drawn, so Render drawing and
 *  every other block take it like any picture. Pure: no React, storage or network except `sketchFile`'s canvas. */
export type SketchPoint={x:number;y:number};
export type Stroke={points:SketchPoint[];width:number};

/** A new point joins a stroke only once it is this far (screen pixels) from the last one: fewer points, smoother lines. */
export const SKETCH_STEP_PX=1.5;
/** The stroke width on screen; stored in world units, so it looks the same at any zoom it was drawn at. */
export const SKETCH_WIDTH_PX=3;
const PAD=24,LONGEST=1024;

export function addPoint(stroke:Stroke,point:SketchPoint,zoom:number):Stroke{
  const last=stroke.points.at(-1);
  if(last&&Math.hypot(point.x-last.x,point.y-last.y)*zoom<SKETCH_STEP_PX)return stroke;
  return {...stroke,points:[...stroke.points,point]};
}

/** The box around all strokes (their width included), with room around it; undefined when nothing was drawn. */
export function sketchBounds(strokes:readonly Stroke[],pad=PAD):{x:number;y:number;w:number;h:number}|undefined{
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  for(const s of strokes)for(const p of s.points){x0=Math.min(x0,p.x-s.width);y0=Math.min(y0,p.y-s.width);x1=Math.max(x1,p.x+s.width);y1=Math.max(y1,p.y+s.width);}
  if(!Number.isFinite(x0))return undefined;
  return {x:Math.floor(x0-pad),y:Math.floor(y0-pad),w:Math.ceil(x1-x0+2*pad),h:Math.ceil(y1-y0+2*pad)};
}

/** An SVG path through the points, smoothed with quadratic curves through the midpoints; a single point is a dot. */
export function strokePath(points:readonly SketchPoint[]):string{
  if(!points.length)return "";
  const f=(n:number)=>Math.round(n*10)/10,[a]=points;
  if(points.length===1)return `M${f(a.x)} ${f(a.y)}l0.1 0`;
  let d=`M${f(a.x)} ${f(a.y)}`;
  for(let i=1;i<points.length-1;i++){const p=points[i],q=points[i+1];d+=`Q${f(p.x)} ${f(p.y)} ${f((p.x+q.x)/2)} ${f((p.y+q.y)/2)}`;}
  const z=points[points.length-1];return `${d}L${f(z.x)} ${f(z.y)}`;
}

/** The picture's size: the longest side 1024 px, so a small sketch still reaches a render model at a useful size. */
export function sketchRaster(box:{w:number;h:number},longest=LONGEST){
  const scale=longest/Math.max(box.w,box.h,1);
  return {width:Math.max(1,Math.round(box.w*scale)),height:Math.max(1,Math.round(box.h*scale)),scale};
}

/* The picture's own content, not the interface: ink and paper as a scanned drawing has them. */
const PAPER="white",INK="black";

/** The strokes as a PNG file and the world box it covers. */
export async function sketchFile(strokes:readonly Stroke[]):Promise<{file:File;box:{x:number;y:number;w:number;h:number}}|undefined>{
  const box=sketchBounds(strokes);if(!box)return undefined;
  const {width,height,scale}=sketchRaster(box),canvas=new OffscreenCanvas(width,height),c=canvas.getContext("2d")!;
  c.fillStyle=PAPER;c.fillRect(0,0,width,height);
  c.strokeStyle=INK;c.lineCap="round";c.lineJoin="round";
  c.setTransform(scale,0,0,scale,-box.x*scale,-box.y*scale);
  for(const s of strokes){c.lineWidth=s.width;c.stroke(new Path2D(strokePath(s.points)));}
  const blob=await canvas.convertToBlob({type:"image/png"});
  return {file:new File([blob],"sketch.png",{type:"image/png"}),box};
}
