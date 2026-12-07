/* Showcase demos (/#ds) for the layer transform handles: TransformHandles (proportional box, rotation) and
   QuadHandles (four free corner pins), MeshHandles (warp grid). */
import {useRef,useState} from "react";
import {Meta} from "./components";
import {MeshHandles,QuadHandles,TransformHandles,type QuadCornerIndex} from "./TransformHandles";

export function TransformDemo(){
  const initial={x:70,y:50,w:60,h:34,rotation:12};
  const [box,setBox]=useState(initial),[status,setStatus]=useState("Drag or use arrow keys; Enter applies, Escape resets");
  const drag=useRef<{handle:string;x:number;y:number;box:typeof initial}|null>(null);
  return <div className="ds-crophandle-demo"><TransformHandles autoFocus={false} box={box} viewport={{x:0,y:0,w:280,h:200}} width={140} height={100}
    onStart={(handle,event)=>{drag.current={handle,x:event.clientX,y:event.clientY,box};event.currentTarget.setPointerCapture(event.pointerId);}}
    onMove={event=>{const d=drag.current;if(!d)return;const dx=(event.clientX-d.x)/2,dy=(event.clientY-d.y)/2;if(d.handle==="move")setBox({...d.box,x:d.box.x+dx,y:d.box.y+dy});else if(d.handle==="rotate")setBox({...d.box,rotation:d.box.rotation+dx});else{const w=Math.max(20,d.box.w+dx*(d.handle.includes("w")?-1:1));setBox({...d.box,w,h:w*d.box.h/d.box.w});}}}
    onEnd={()=>{drag.current=null;}} onCancel={()=>{drag.current=null;}}
    onNudge={(handle,dx,dy)=>setBox(b=>handle==="rotate"?{...b,rotation:b.rotation+dx+dy}:handle==="move"?{...b,x:b.x+dx,y:b.y+dy}:{...b,w:Math.max(20,b.w+dx+dy),h:Math.max(20,b.w+dx+dy)*b.h/b.w})}
    onApply={()=>{drag.current=null;setStatus("Applied");}} onDiscard={()=>{drag.current=null;setBox(initial);setStatus("Reset");}}/>
    <Meta>{status}</Meta></div>;
}

export function QuadDemo(){
  const initial:[{x:number;y:number},{x:number;y:number},{x:number;y:number},{x:number;y:number}]=[{x:26,y:20},{x:112,y:26},{x:120,y:82},{x:20,y:76}];
  const [quad,setQuad]=useState(initial),[status,setStatus]=useState("Mockup corner pins · drag or arrow keys");
  const drag=useRef<{idx:QuadCornerIndex;x:number;y:number;quad:typeof initial}|null>(null);
  return <div className="ds-crophandle-demo"><QuadHandles autoFocus={false} quad={quad} viewport={{x:0,y:0,w:280,h:200}} width={140} height={100}
    onStart={(idx,event)=>{drag.current={idx,x:event.clientX,y:event.clientY,quad};event.currentTarget.setPointerCapture(event.pointerId);}}
    onMove={event=>{const d=drag.current;if(!d)return;const dx=(event.clientX-d.x)/2,dy=(event.clientY-d.y)/2;const next:[{x:number;y:number},{x:number;y:number},{x:number;y:number},{x:number;y:number}]=[...d.quad] as typeof initial;next[d.idx]={x:d.quad[d.idx].x+dx,y:d.quad[d.idx].y+dy};setQuad(next);}}
    onEnd={()=>{drag.current=null;}} onCancel={()=>{drag.current=null;}}
    onNudge={(idx,dx,dy)=>setQuad(q=>{const next=[...q] as typeof initial;next[idx]={x:q[idx].x+dx,y:q[idx].y+dy};return next;})}
    onApply={()=>{drag.current=null;setStatus("Applied mockup");}} onDiscard={()=>{drag.current=null;setQuad(initial);setStatus("Reset");}}/>
    <Meta>{status}</Meta></div>;
}

/** Warp grid demo: 16 pins on a 4 x 4 grid; the lines here join neighbouring pins (FotoField draws the bent picture's lines). */
export function MeshDemo(){
  const initial=Array.from({length:16},(_,k)=>({x:30+(k%4)*27,y:22+Math.floor(k/4)*19}));
  const [points,setPoints]=useState(initial),[status,setStatus]=useState("Warp grid · drag a point or use arrow keys");
  const drag=useRef<{idx:number;x:number;y:number;points:typeof initial}|null>(null);
  const lines=[0,1,2,3].flatMap(r=>[[0,1,2,3].map(c=>points[r*4+c]),[0,1,2,3].map(c=>points[c*4+r])]);
  const move=(pts:typeof initial,idx:number,dx:number,dy:number)=>pts.map((p,k)=>k===idx?{x:p.x+dx,y:p.y+dy}:p);
  return <div className="ds-crophandle-demo"><MeshHandles autoFocus={false} points={points} lines={lines} viewport={{x:0,y:0,w:280,h:200}} width={140} height={100}
    onStart={(idx,event)=>{drag.current={idx,x:event.clientX,y:event.clientY,points};event.currentTarget.setPointerCapture(event.pointerId);}}
    onMove={event=>{const d=drag.current;if(d)setPoints(move(d.points,d.idx,(event.clientX-d.x)/2,(event.clientY-d.y)/2));}}
    onEnd={()=>{drag.current=null;}} onCancel={()=>{drag.current=null;}} onNudge={(idx,dx,dy)=>setPoints(p=>move(p,idx,dx,dy))}
    onApply={()=>{drag.current=null;setStatus("Applied warp");}} onDiscard={()=>{drag.current=null;setPoints(initial);setStatus("Reset");}}/>
    <Meta>{status}</Meta></div>;
}
