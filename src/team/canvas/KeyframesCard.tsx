/** The Keyframes node's body (rule 81): Studio's Keyframes panel on a canvas block, from the same DS parts
 *  (KeyframeStrip, KeyframeSegment, KeyframeOptions) and the same timing rules (keyframe-plan.ts). The wired pictures
 *  are the keyframes; dragging a keyframe on the strip moves it to a time the model can end on, and dragging a picture
 *  across the strip changes the order of the wires. */
import {useState} from "react";
import {InlineSelect,Meta,PromptField,Thumb} from "../../ds";
import {KeyframeOptions,KeyframeSegment,KeyframeStrip} from "../../ds/KeyframeStrip";
import type {CapabilityManifestV2} from "../../capabilities/types";
import {keyframePositions} from "../keyframe-plan";
import {keyframeSteps} from "../keyframe-submission";
import {keyframePortraitOk} from "../keyframe-run";
import {defaultDraft,h3GeneratedAudio} from "../state";
import {framesParam,nodeFrames,nodeOptions,nodePrompts} from "./keyframes-node";
import type {BlockItem,MediaItem} from "./board";
import {modelSelect} from "../model-option";

export function KeyframesBody({block,inputs,model,thumb,onParams,onReorder,models=[],onModel}:{
  block:BlockItem;inputs:MediaItem[];model?:CapabilityManifestV2;thumb:(item:MediaItem)=>string;
  onParams:(params:BlockItem["params"])=>void;/** Change the order of the wired pictures (the keyframes' order). */onReorder:(from:number,to:number)=>void;
  /** The models that can animate keyframes: the choice sits in the options row, so this node needs no Settings. */models?:CapabilityManifestV2[];onModel?:(id:string)=>void;
}){
  const [open,setOpen]=useState(0);
  const pictures=inputs.filter(item=>item.kind==="image"),{frames,problem}=nodeFrames(block,pictures,model),fps=model?.timing?.fps??16;
  const prompts=nodePrompts(block,frames.length),options=nodeOptions(block),steps=keyframeSteps(model),sound=!!model&&h3GeneratedAudio(model);
  const set=(patch:BlockItem["params"])=>onParams({...block.params,...patch});
  const time=(frame:number)=>`${Number((frame/fps).toFixed(2))}s`;
  function move(index:number,value:number){
    if(!model)return;const allowed=keyframePositions(frames,index,model);if(!allowed.length)return;
    const closest=allowed.reduce((best,v)=>Math.abs(v-value)<Math.abs(best-value)?v:best);
    set({frames:framesParam(frames.map((frame,i)=>i===index?{...frame,frame:closest}:frame))});
  }
  if(frames.length<2)return null;
  return <>
    <KeyframeStrip frames={frames.map(frame=>({frame:frame.frame,filled:true}))} fps={fps} maxFrame={15*fps} activeSegment={Math.min(open,frames.length-2)}
      positions={index=>model&&index>0?keyframePositions(frames,index,model):[]} insertPositions={[]} onInsert={()=>undefined}
      onMove={move} onReorder={onReorder} media={index=><Thumb mini src={thumb(pictures[index])} label={`Keyframe ${index+1}: ${pictures[index].name??"Picture"}`}/>}/>
    {problem&&<Meta>{problem}</Meta>}
    <div>{frames.slice(1).map((frame,index)=><KeyframeSegment key={index} time={`${time(frames[index].frame).replace(/s$/,"")}–${time(frame.frame)}`} title={`Segment ${index+1}`}
      summary={prompts[index]} open={open===index} onToggle={()=>setOpen(open===index?-1:index)}>
      <PromptField compact label={`Transition ${index+1}`} placeholder="Describe the transition, or leave it empty: the keyframes are read" value={prompts[index]} onChange={value=>set({[`segment_${index+1}`]:value})}/>
    </KeyframeSegment>)}</div>
    <KeyframeOptions silent={!sound}>
      {models.length>1&&onModel&&<InlineSelect label="Model" value={model?.id??""} onChange={onModel} options={models.map(modelSelect)}/>}
      <InlineSelect label="Aspect ratio" value={options.orientation} disabled={!keyframePortraitOk(model)} onChange={value=>set({orientation:value})} options={[{value:"landscape",label:"16:9"},{value:"portrait",label:"9:16"}]}/>
      {steps.length>1&&<InlineSelect label="Quality" value={String(options.steps??(model?Number(defaultDraft(model).controls.steps):steps[0]))} onChange={value=>set({steps:Number(value)})} options={steps.map((value,index)=>({value:String(value),label:index===0?"Fast":index===steps.length-1?"Quality":"Standard"}))}/>}
      {sound&&<InlineSelect label="Audio" value={options.sound?"on":"off"} onChange={value=>set({sound:value==="on"})} options={[{value:"on",label:"Sound"},{value:"off",label:"Muted"}]}/>}
    </KeyframeOptions>
  </>;
}
