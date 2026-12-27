import {Check,Camera,ArrowDown,ArrowDownLeft,ArrowDownRight,ArrowLeft,ArrowRight,ArrowUp,ArrowUpFromLine,ArrowUpLeft,ArrowUpRight} from "lucide-react";
import {useId,type ReactNode} from "react";

export type CameraAngleItem={id:string;label:string;src?:string;status?:string};
export const CAMERA_ANGLE_PREVIEW_SIZE=250;

/* Where the camera goes, drawn as an arrow, so a slot with no result still says something. Each arrow belongs to its own
   id: a view this list does not know shows a camera, never a guessed direction. */
const DIRECTION:Record<string,ReactNode>={
  "high-left":<ArrowUpLeft size={22}/>,high:<ArrowUp size={22}/>,"high-right":<ArrowUpRight size={22}/>,
  "left-45":<ArrowLeft size={22}/>,"right-45":<ArrowRight size={22}/>,
  "low-left":<ArrowDownLeft size={22}/>,low:<ArrowDown size={22}/>,"low-right":<ArrowDownRight size={22}/>,
  /* A walk around the subject seen from above: its front is down, behind it is up. */
  "front-left-quarter":<ArrowDownLeft size={22}/>,"left-side":<ArrowLeft size={22}/>,"back-left-quarter":<ArrowUpLeft size={22}/>,back:<ArrowUp size={22}/>,
  "back-right-quarter":<ArrowUpRight size={22}/>,"right-side":<ArrowRight size={22}/>,"front-right-quarter":<ArrowDownRight size={22}/>,"high-angle":<ArrowUpFromLine size={22}/>,
};
/* Where a walk-around view sits on the board, so its arrow points away from the middle. Other ids keep their order. */
const BOARD=["back-left-quarter","back","back-right-quarter","left-side","right-side","front-left-quarter","high-angle","front-right-quarter"];

/** Angle selection as a compact 3 x 3 board around the original. Only model outputs appear as angle thumbnails. */
export function CameraAngleSheet({items,source,selected,onChange,disabled=false,label="Camera angles",multiple=true,compact=false}:{
  items:CameraAngleItem[];
  source?:{src?:string;label?:string};
  selected:string[];
  onChange?:(ids:string[])=>void;
  disabled?:boolean;
  label?:string;
  multiple?:boolean;
  compact?:boolean;
}){
  const slots=items.slice(0,8).sort((a,b)=>BOARD.indexOf(a.id)-BOARD.indexOf(b.id)),descriptionId=useId();
  const pick=(id:string)=>{
    if(disabled||!onChange)return;
    const next=selected.includes(id)?selected.filter(value=>value!==id):multiple?[...selected,id]:[id];
    onChange(slots.filter(item=>next.includes(item.id)).map(item=>item.id));
  };
  const tiles=slots.map((item,index)=>{
    const on=selected.includes(item.id);
    const state=item.src?(item.status??"Generated result"):(item.status??"Not generated");
    const stateId=`${descriptionId}-${index}`;
    return <button key={item.id} type="button" className="ds-angle-sheet__tile" aria-label={item.label} aria-describedby={stateId} aria-pressed={on} title={`${item.label} · ${state}`} disabled={disabled||!onChange} onClick={()=>pick(item.id)}>
      <span className="ds-angle-sheet__frame" data-result={item.src?true:undefined}>
        {item.src&&<img src={item.src} alt={`${item.label} result`} width={CAMERA_ANGLE_PREVIEW_SIZE} height={CAMERA_ANGLE_PREVIEW_SIZE} decoding="async"/>}
        <span className="ds-angle-sheet__arrow" aria-hidden>{DIRECTION[item.id]??<Camera size={22}/>}</span>
        {on&&<span className="ds-angle-sheet__check" aria-hidden><Check size={14}/></span>}
      </span>
      <span className="ds-angle-sheet__label">{item.label}</span>
      <span id={stateId} className="ds-sr-only">{state}</span>
    </button>;
  });
  tiles.splice(4,0,<div key="original" className="ds-angle-sheet__original" aria-label="Original source">
    <span className="ds-angle-sheet__frame">{source?.src?<img src={source.src} alt={source.label??"Original source"} width={CAMERA_ANGLE_PREVIEW_SIZE} height={CAMERA_ANGLE_PREVIEW_SIZE} decoding="async"/>:<span className="ds-angle-sheet__empty">Choose a source image</span>}</span>
    <span className="ds-angle-sheet__label">Original</span>
  </div>);
  return <div className="ds-angle-sheet" data-compact={compact||undefined} role="group" aria-label={label}>{tiles}</div>;
}
