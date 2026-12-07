import "./quad-handles.css";
import {useEffect,useRef,type CSSProperties,type PointerEventHandler} from "react";
import {RotateCw} from "lucide-react";
type Handle="move"|"rotate"|"nw"|"ne"|"se"|"sw"|"n"|"e"|"s"|"w";
const SIDES={n:"Stretch top",e:"Stretch right",s:"Stretch bottom",w:"Stretch left"} as const;
/** Screen-sized targets follow the existing proportional layer geometry. */
export function TransformHandles({box,viewport,width,height,onStart,onMove,onEnd,onCancel,onNudge,onApply,onDiscard,autoFocus=true}:{
  box:{x:number;y:number;w:number;h:number;rotation:number};viewport:{x:number;y:number;w:number;h:number};width:number;height:number;
  onStart:(handle:Handle,event:React.PointerEvent<HTMLButtonElement>)=>void;onMove:PointerEventHandler<HTMLButtonElement>;onEnd:PointerEventHandler<HTMLButtonElement>;
  onCancel:()=>void;onNudge:(handle:Handle,dx:number,dy:number)=>void;onApply:()=>void;onDiscard:()=>void;autoFocus?:boolean;
}){
  const root=useRef<HTMLDivElement>(null);useEffect(()=>{if(autoFocus)root.current?.querySelector<HTMLButtonElement>("button")?.focus({preventScroll:true});},[autoFocus]);
  const button=(handle:Handle,label:string)=>({"aria-label":label,onPointerDown:(event:React.PointerEvent<HTMLButtonElement>)=>{event.preventDefault();event.stopPropagation();event.currentTarget.focus({preventScroll:true});onStart(handle,event);},onPointerMove:onMove,onPointerUp:onEnd,onPointerCancel:onCancel,onLostPointerCapture:onCancel,
    onKeyDown:(event:React.KeyboardEvent<HTMLButtonElement>)=>{
      if(event.key==="Escape"||((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="z")){event.preventDefault();event.stopPropagation();onDiscard();return;}
      if(event.key==="Enter"){event.preventDefault();event.stopPropagation();onApply();return;}
      if(!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(event.key))return;
      event.preventDefault();event.stopPropagation();const d=event.shiftKey?10:1;onNudge(handle,event.key==="ArrowLeft"?-d:event.key==="ArrowRight"?d:0,event.key==="ArrowUp"?-d:event.key==="ArrowDown"?d:0);
    }});
  return <div className="ds-transformhandles" role="group" aria-label="Free transform handles" ref={root}>
    <div className="ds-transformbox" style={{left:viewport.x+box.x/width*viewport.w,top:viewport.y+box.y/height*viewport.h,width:box.w/width*viewport.w,height:box.h/height*viewport.h,transform:`translate(-50%, -50%) rotate(${box.rotation}deg)`} as CSSProperties}>
      <button type="button" className="ds-transformmove" {...button("move","Move transformed layer")}/>
      {(["nw","ne","se","sw"] as const).map(handle=><button key={handle} type="button" className="ds-transformhandle" data-handle={handle} {...button(handle,`Scale ${handle}`)}/>)}
      {(["n","e","s","w"] as const).map(handle=><button key={handle} type="button" className="ds-transformhandle" data-handle={handle} {...button(handle,SIDES[handle])}/>)}
      <button type="button" className="ds-transformrotate" {...button("rotate","Rotate transformed layer")}><RotateCw size={14}/></button>
    </div>
  </div>;
}

export type QuadCornerIndex = 0 | 1 | 2 | 3;
const QUAD_LABELS = ["Top-left corner", "Top-right corner", "Bottom-right corner", "Bottom-left corner"] as const;

/** Four draggable screen-space corner handles for perspective & surface mockup warping. */
export function QuadHandles({ quad, viewport, width, height, onStart, onMove, onEnd, onCancel, onNudge, onApply, onDiscard, autoFocus = true }: {
  quad: [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
  viewport: { x: number; y: number; w: number; h: number };
  width: number;
  height: number;
  onStart: (index: QuadCornerIndex, event: React.PointerEvent<HTMLButtonElement>) => void;
  onMove: PointerEventHandler<HTMLButtonElement>;
  onEnd: PointerEventHandler<HTMLButtonElement>;
  onCancel: () => void;
  onNudge: (index: QuadCornerIndex, dx: number, dy: number) => void;
  onApply: () => void;
  onDiscard: () => void;
  autoFocus?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (autoFocus) root.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }, [autoFocus]);
  const pts = quad.map(p => ({
    x: viewport.x + (p.x / width) * viewport.w,
    y: viewport.y + (p.y / height) * viewport.h,
  }));
  const poly = pts.map(p => `${p.x},${p.y}`).join(" ");
  return (
    <div className="ds-transformhandles" role="group" aria-label="Mockup perspective handles" ref={root}>
      <svg className="ds-quadsvg" aria-hidden="true">
        <polygon className="ds-quadpoly" points={poly} />
      </svg>
      {([0, 1, 2, 3] as const).map(idx => (
        <button
          key={idx}
          type="button"
          className="ds-transformhandle"
          data-handle="pin"
          aria-label={QUAD_LABELS[idx]}
          style={{ left: pts[idx].x, top: pts[idx].y } as CSSProperties}
          onPointerDown={event => {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.focus({ preventScroll: true });
            onStart(idx, event);
          }}
          onPointerMove={onMove}
          onPointerUp={onEnd}
          onPointerCancel={onCancel}
          onLostPointerCapture={onCancel}
          onKeyDown={event => {
            if (event.key === "Escape" || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z")) {
              event.preventDefault();
              event.stopPropagation();
              onDiscard();
              return;
            }
            if (event.key === "Enter") {
              event.preventDefault();
              event.stopPropagation();
              onApply();
              return;
            }
            if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            const d = event.shiftKey ? 10 : 1;
            onNudge(idx, event.key === "ArrowLeft" ? -d : event.key === "ArrowRight" ? d : 0, event.key === "ArrowUp" ? -d : event.key === "ArrowDown" ? d : 0);
          }}
        />
      ))}
    </div>
  );
}

/** Warp grid: every point drags on its own; `lines` are the bent grid lines between them, in document pixels. */
export function MeshHandles({ points, lines, viewport, width, height, onStart, onMove, onEnd, onCancel, onNudge, onApply, onDiscard, autoFocus = true }: {
  points: { x: number; y: number }[]; lines: { x: number; y: number }[][];
  viewport: { x: number; y: number; w: number; h: number }; width: number; height: number;
  onStart: (index: number, event: React.PointerEvent<HTMLButtonElement>) => void; onMove: PointerEventHandler<HTMLButtonElement>; onEnd: PointerEventHandler<HTMLButtonElement>;
  onCancel: () => void; onNudge: (index: number, dx: number, dy: number) => void; onApply: () => void; onDiscard: () => void; autoFocus?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { if (autoFocus) root.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true }); }, [autoFocus]);
  const screen = (p: { x: number; y: number }) => ({ x: viewport.x + (p.x / width) * viewport.w, y: viewport.y + (p.y / height) * viewport.h });
  return (
    <div className="ds-transformhandles" role="group" aria-label="Warp grid" ref={root}>
      <svg className="ds-quadsvg" aria-hidden="true">
        {lines.map((line, k) => <polyline key={k} className="ds-quadpoly" points={line.map(p => { const q = screen(p); return `${q.x},${q.y}`; }).join(" ")} />)}
      </svg>
      {points.map((p, idx) => { const q = screen(p); return (
        <button key={idx} type="button" className="ds-transformhandle" data-handle="pin" aria-label={`Warp point ${idx + 1}`} style={{ left: q.x, top: q.y } as CSSProperties}
          onPointerDown={event => { event.preventDefault(); event.stopPropagation(); event.currentTarget.focus({ preventScroll: true }); onStart(idx, event); }}
          onPointerMove={onMove} onPointerUp={onEnd} onPointerCancel={onCancel} onLostPointerCapture={onCancel}
          onKeyDown={event => {
            if (event.key === "Escape" || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z")) { event.preventDefault(); event.stopPropagation(); onDiscard(); return; }
            if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); onApply(); return; }
            if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
            event.preventDefault(); event.stopPropagation(); const d = event.shiftKey ? 10 : 1;
            onNudge(idx, event.key === "ArrowLeft" ? -d : event.key === "ArrowRight" ? d : 0, event.key === "ArrowUp" ? -d : event.key === "ArrowDown" ? d : 0);
          }} />
      ); })}
    </div>
  );
}
