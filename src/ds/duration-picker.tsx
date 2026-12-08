/* DurationPicker: the duration button of a studio. A click opens a small card above it with the total duration and a
   slider: drag anywhere on the track, or use the arrow keys (Shift: bigger steps), Home and End. The value changes
   while dragging; Escape or a click outside closes the card. The card lives in a portal so a scrolling panel never clips
   it, and spans the panel the button sits in. A click glides the thumb there; while dragging, the fill follows the
   pointer exactly; on release it eases onto the chosen value. */
import "./duration-picker.css";
import {useEffect,useLayoutEffect,useRef,useState,type CSSProperties,type ReactNode} from "react";
import {createPortal} from "react-dom";
import {Clock} from "lucide-react";

const seconds=(value:number)=>`${Math.round(value*10)/10}s`;

/** The nearest scrollable ancestor: the panel the card stays inside. */
function clipBox(node:HTMLElement|null):DOMRect|undefined{
  for(let el=node?.parentElement;el&&el!==document.body;el=el.parentElement){const o=getComputedStyle(el);if(/(auto|scroll)/.test(o.overflowY))return el.getBoundingClientRect();}
}

/** Up to five labels under the track: both ends and round numbers between them. */
export function durationTicks(min:number,max:number,stops?:number[]):number[]{
  if(stops?.length)return stops.length<=5?stops:[0,0.25,0.5,0.75,1].map(t=>stops[Math.round(t*(stops.length-1))]);
  const span=max-min,step=[1,2,5,10,15,20,30,60].find(s=>span/s<=4)??Math.ceil(span/4);
  const inner:number[]=[];for(let v=Math.ceil((min+step*0.5)/step)*step;v<=max-step*0.5;v+=step)inner.push(v);
  return [min,...inner,max];
}

export function DurationPicker({value,min,max,step=1,stops,onChange,disabled=false,label="Total duration",icon=<Clock size={16}/>,format:fmt=seconds}:{
  value:number;min:number;max:number;step?:number;
  /** Only these values (a model with fixed lengths); the slider snaps to the nearest. */stops?:number[];
  onChange:(value:number)=>void;disabled?:boolean;label?:string;icon?:ReactNode;
  /** How a value reads ("10s"); a model counting frames passes its own. */format?:(value:number)=>string;
}){
  const [open,setOpen]=useState(false),[place,setPlace]=useState<CSSProperties>(),[drag,setDrag]=useState<number>(),[moving,setMoving]=useState(false),root=useRef<HTMLDivElement>(null),card=useRef<HTMLDivElement>(null),track=useRef<HTMLDivElement>(null);
  const lo=stops?.length?stops[0]:min,hi=stops?.length?stops[stops.length-1]:max;
  const snap=(v:number)=>stops?.length?stops.reduce((a,b)=>Math.abs(b-v)<Math.abs(a-v)?b:a):Math.min(hi,Math.max(lo,Math.round((v-lo)/step)*step+lo));
  const at=(v:number)=>hi===lo?0:(v-lo)/(hi-lo)*100;
  useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
  useEffect(()=>{
    if(!open)return;
    const away=(event:PointerEvent)=>{const t=event.target as Node;if(!root.current?.contains(t)&&!card.current?.contains(t))setOpen(false);};
    document.addEventListener("pointerdown",away);track.current?.focus({preventScroll:true});
    return ()=>document.removeEventListener("pointerdown",away);
  },[open]);
  useLayoutEffect(()=>{
    if(!open)return;
    const put=()=>{
      const button=root.current?.getBoundingClientRect();if(!button)return;
      const panel=clipBox(root.current),gap=8,lo=Math.max(gap,panel?panel.left+gap:gap),hi=Math.min(innerWidth,panel?panel.right:innerWidth)-gap,width=Math.min(hi-lo,320),left=Math.max(lo,Math.min(hi-width,button.left+button.width/2-width/2));
      setPlace({position:"fixed",left,bottom:innerHeight-button.top+gap,width});
    };
    put();addEventListener("resize",put);addEventListener("scroll",put,true);
    return ()=>{removeEventListener("resize",put);removeEventListener("scroll",put,true);};
  },[open]);
  const set=(v:number)=>{const next=snap(v);if(next!==value)onChange(next);};
  const fromPointer=(event:React.PointerEvent)=>{const box=track.current!.getBoundingClientRect(),raw=lo+Math.min(1,Math.max(0,(event.clientX-box.left)/box.width))*(hi-lo);setDrag(raw);set(raw);};
  const shown=at(drag??value),release=()=>{setDrag(undefined);setMoving(false);};
  function keys(event:React.KeyboardEvent){
    const index=stops?.indexOf(value)??-1,move=(dir:number)=>stops?.length?stops[Math.min(stops.length-1,Math.max(0,index+dir))]:value+dir*step*(event.shiftKey?5:1);
    const next=event.key==="ArrowRight"||event.key==="ArrowUp"?move(1):event.key==="ArrowLeft"||event.key==="ArrowDown"?move(-1):event.key==="Home"?lo:event.key==="End"?hi:undefined;
    if(event.key==="Escape"||event.key==="Enter"){event.preventDefault();event.stopPropagation();setOpen(false);root.current?.querySelector<HTMLButtonElement>(".ds-param")?.focus();return;}
    if(next===undefined)return;
    event.preventDefault();set(next);
  }
  return <div className="ds-popwrap ds-duration" ref={root} data-open={open||undefined}>
    <button type="button" className="ds-param" disabled={disabled} aria-haspopup="dialog" aria-expanded={open} aria-label={`Duration ${fmt(value)}`} onClick={()=>setOpen(o=>!o)}>
      {icon}<span className="ds-param__label">{fmt(value)}</span>
    </button>
    {open&&createPortal(<div ref={card} className="ds-duration__card" role="dialog" aria-label={label} style={place??{position:"fixed",visibility:"hidden"}}>
      <span className="ds-duration__label">{label}</span>
      <span className="ds-duration__value">{fmt(value)}</span>
      <div className="ds-duration__field">
        <div ref={track} className="ds-duration__track" data-dragging={moving||undefined} role="slider" tabIndex={0} aria-label={label} aria-valuemin={lo} aria-valuemax={hi} aria-valuenow={value} aria-valuetext={fmt(value)}
          onKeyDown={keys} onPointerDown={event=>{event.currentTarget.setPointerCapture(event.pointerId);fromPointer(event);}} onPointerMove={event=>{if(event.currentTarget.hasPointerCapture(event.pointerId)){setMoving(true);fromPointer(event);}}}
          onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}>
          <span className="ds-duration__fill" style={{width:`${shown}%`}}/>
          <span className="ds-duration__thumb" style={{left:`${shown}%`}}/>
        </div>
        <div className="ds-duration__ticks" aria-hidden>{durationTicks(lo,hi,stops).map(t=><span key={t} style={{left:`${at(t)}%`}}>{fmt(t).replace(/s$/,"")}</span>)}</div>
      </div>
    </div>,document.body)}
  </div>;
}
