/* The Simple panel's chips (rule 80): images, shape, size and length, read from the chosen model's manifest, so only
   what the model really supports is shown. A chip left alone sends nothing: the run keeps the model's default.
   "More" holds the model's rare settings and the tools that are opened from the input. */
import {useState,type ReactNode} from "react";
import {Gauge,Images,Maximize2,MoreHorizontal,RectangleHorizontal,SlidersHorizontal,Sparkles} from "lucide-react";
import {Button,Dialog,DurationPicker,ParamButton,Params,PillMenu,PromptField,TextField} from "../../ds";
import {countOptions,frameControls} from "../../capabilities/frame-controls";
import type {CapabilityManifestV2,Control} from "../../capabilities/types";
import {VIDEO_TIERS,currentTier,offersTiers,shapeLabel,shapeOf,shapes,tierById,tierControls,tierNote} from "../../capabilities/video-tiers";
import {defaultImageDraft} from "../../image/image-state";
import type {RunSettings} from "../intent/plan";
import {defaultDraft} from "../state";

type Value=string|number|boolean;

/** Which of the model's controls become chips. */
export function chipControls(manifest:CapabilityManifestV2,kind:"image"|"video"){
  const frame=frameControls(manifest),tiered=kind==="video"&&offersTiers(manifest);
  return {
    count:frame.count,aspect:frame.aspect,
    /* A picture's megapixels are a chip only where the manifest declares them as the person's choice. */
    size:tiered||kind==="image"&&!frame.size?.sizeChoice?undefined:frame.size,
    length:kind==="video"?frame.length:undefined,tiered,
    resolutions:kind==="video"&&!tiered&&!frame.size?Object.entries(manifest.resolutions??{}):[],
    more:manifest.controls.filter(control=>(control.id==="negative_prompt"||control.id==="steps")&&!!control.binding&&!control.disabledReason),
  };
}

/** The model's defaults with what was picked on top: what the chips show and the run sends. */
export function chosenControls(manifest:CapabilityManifestV2,kind:"image"|"video",picks:RunSettings){
  const base=kind==="video"?defaultDraft(manifest):defaultImageDraft(manifest);
  return {controls:{...base.controls,...picks.controls} as Record<string,Value>,tier:picks.tier??(base as {tier?:string}).tier};
}

/** What was picked, kept for another model of the same kind: only controls it has, with values it offers. A quality
 *  tier is drawn with that model's own sizes and finish. */
export function carriedPicks(manifest:CapabilityManifestV2,picks:RunSettings):RunSettings{
  const fits=([id,value]:[string,Value])=>{
    const control=manifest.controls.find(item=>item.id===id);
    if(!control||control.disabledReason)return false;
    if(control.options?.length)return (control.options as Value[]).includes(value);
    return typeof value!=="number"||value>=(control.min??value)&&value<=(control.max??value);
  };
  let controls=Object.fromEntries(Object.entries(picks.controls??{}).filter(fits));
  const tier=picks.tier&&offersTiers(manifest)?picks.tier:undefined;
  if(tier){
    const drawn=tierControls(manifest,{...defaultDraft(manifest).controls,...controls},tierById(tier));
    controls={...controls,width:drawn.width as number,height:drawn.height as number,quality:drawn.quality as string};
  }
  return Object.keys(controls).length?{controls,...(tier?{tier}:{})}:{};
}

const text=(control:Control,value:unknown)=>control.id==="megapixels"&&Number.isFinite(Number(value))?`${value} MP`:String(value??"Choose");

type Picked={manifest:CapabilityManifestV2;kind:"image"|"video";picks:RunSettings;onPicks:(next:RunSettings)=>void;disabled?:boolean};

/** The values the chips and "More settings" show, and how one is changed. */
function picking({manifest,kind,picks,onPicks,disabled}:Picked){
  const chips=chipControls(manifest,kind),now=chosenControls(manifest,kind,picks);
  const value=(control:Control)=>(now.controls[control.id]??control.default??control.options?.[0]??control.min??"") as string|number;
  const set=(changed:Record<string,Value>,tier=picks.tier)=>onPicks({controls:{...picks.controls,...changed},tier});
  /* A tier or a shape moves several controls at once; only what really changes is kept. */
  const retier=(tierId:string,shape?:string)=>{
    const next=tierControls(manifest,now.controls,tierById(tierId),shape);
    set(Object.fromEntries(Object.entries(next).filter(([id,v])=>v!==now.controls[id])),tierId);
  };
  const choice=(control:Control,icon:JSX.Element,title:string,label:(value:unknown)=>string)=><ParamButton<string|number> title={title} icon={icon} disabled={disabled}
    label={label(value(control))} value={value(control)} options={(control.options??[]).map(option=>({value:option as string|number,label:label(option)}))} onChange={v=>set({[control.id]:v})}/>;
  return {chips,now,value,set,retier,choice};
}

export function ComposeSettings(props:Picked){
  const {manifest,disabled}=props,{chips,now,value,set,retier,choice}=picking(props);
  const tier=chips.tiered?currentTier(manifest,now):undefined,shape=chips.tiered?shapeOf(manifest,now.controls):undefined;
  const resolution=chips.resolutions.find(([,size])=>size.width===Number(now.controls.width)&&size.height===Number(now.controls.height));
  const length=chips.length;
  if(!chips.count&&!chips.aspect&&!chips.size&&!length&&!chips.tiered&&!chips.resolutions.length)return null;
  return <Params>
      {chips.count&&<ParamButton<number> title={chips.count.label} icon={<Images size={16}/>} disabled={disabled} label={`${Number(value(chips.count))} ${Number(value(chips.count))===1?"image":"images"}`}
        value={Number(value(chips.count))} options={countOptions(chips.count).map(n=>({value:n,label:String(n)}))} onChange={n=>set({[chips.count!.id]:n})}/>}
      {chips.aspect&&choice(chips.aspect,<RectangleHorizontal size={16}/>,"Aspect ratio",v=>String(v))}
      {chips.tiered&&<ParamButton title="Shape" icon={<RectangleHorizontal size={16}/>} disabled={disabled} label={shape?shapeLabel(shape[1]):"Choose shape"} value={shape?.[0]??""}
        options={shapes(manifest).map(([key,size])=>({value:key,label:shapeLabel(size)}))} onChange={key=>retier(tier!.id,key)}/>}
      {tier&&<ParamButton title="Quality" icon={<Sparkles size={16}/>} disabled={disabled} label={tier.label} value={tier.id}
        options={VIDEO_TIERS.map(item=>({value:item.id,label:item.label,note:tierNote(manifest,shape?.[1],item)}))} onChange={id=>retier(id)}/>}
      {chips.size&&choice(chips.size,<Maximize2 size={16}/>,"Size",v=>text(chips.size!,v))}
      {!!chips.resolutions.length&&<ParamButton title="Size" icon={<Maximize2 size={16}/>} disabled={disabled} label={resolution?shapeLabel(resolution[1]):"Size"} value={resolution?.[0]??""}
        options={chips.resolutions.map(([key,size])=>({value:key,label:shapeLabel(size)}))} onChange={key=>{const size=manifest.resolutions![key];set({width:size.width,height:size.height});}}/>}
      {length&&(length.type==="select"&&!length.options?.every(o=>Number.isFinite(Number(o)))?choice(length,<Gauge size={16}/>,"Length",v=>String(v))
        :<DurationPicker disabled={disabled} value={Number(value(length))} min={length.min??1} max={length.max??10} step={length.step??1}
          stops={length.options?.length?length.options.map(Number):undefined} format={v=>`${v}s`} onChange={v=>set({[length.id]:v})}/>)}
    </Params>;
}

type Tool={id:string;label:string;icon:ReactNode};
/** The "More" chip: the model's rare settings (`settings`), the tools the input opens, and the way back to Auto. */
export function ComposeMore({settings,tools,onTool,onAuto}:{settings?:Picked;tools:Tool[];onTool:(id:string)=>void;
  /** Set while a kind was picked by hand: lets the words decide again. */onAuto?:()=>void}){
  const [open,setOpen]=useState(false);
  const rare=settings?chipControls(settings.manifest,settings.kind).more:[];
  const items=[...(rare.length?[{id:"settings",label:"More settings",icon:<SlidersHorizontal size={14}/>}]:[]),...tools,
    ...(onAuto?[{id:"auto",label:"Let the words decide",icon:<Sparkles size={14}/>}]:[])];
  if(!items.length)return null;
  return <>
    <PillMenu name="More" align="left" icon={<MoreHorizontal size={14}/>} label="More" items={items}
      onPick={id=>{if(id==="settings")setOpen(true);else if(id==="auto")onAuto?.();else onTool(id);}}/>
    {settings&&open&&<MoreDialog {...settings} onClose={()=>setOpen(false)}/>}
  </>;
}

function MoreDialog({onClose,...props}:Picked&{onClose:()=>void}){
  const {chips,now,value,set,choice}=picking(props);
  return <Dialog open title="More settings" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
    {chips.more.map(control=>control.type==="string"?<PromptField key={control.id} compact label={control.label} placeholder={`Enter ${control.label.toLowerCase()}`}
        value={String(now.controls[control.id]??"")} onChange={v=>set({[control.id]:v})}/>
      :control.options?.length?<Params key={control.id}>{choice(control,<Gauge size={16}/>,control.label,v=>`${String(v)} ${control.label.toLowerCase()}`)}</Params>
      :<TextField key={control.id} label={control.label} type="number" min={control.min} max={control.max} step={1} value={String(value(control))} onChange={v=>{if(v!=="")set({[control.id]:Number(v)});}}/>)}
  </Dialog>;
}
