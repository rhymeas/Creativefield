import {Collapsible,PanelSection,PromptField,SliderField,TextField,ToggleRow} from "../../ds";
import type {VideoEditDraft} from "./state";

export function ForwardExtensionFields({draft,ready,disabled,onChange,maxGenerationFrames=81,engine="vace"}:{draft:VideoEditDraft;ready:boolean;disabled:boolean;maxGenerationFrames?:number;engine?:"vace"|"h3";onChange:(next:VideoEditDraft)=>void}){
  const extending=Number(draft.extensionFrames??0)>0;
  if(!ready&&!extending)return null;
  const h3=engine==="h3";
  const fps=h3?24:16,defaultExt=h3?"120":"8",defaultOverlap=h3?"22":"5";
  const overlap=Number(draft.overlapFrames??defaultOverlap);
  const maximum=h3?10:Math.max(.25,Math.floor((maxGenerationFrames-(Number.isFinite(overlap)?overlap:5))/4)/4);
  return <PanelSection label="Continue the shot">
    <ToggleRow label="Extend ending" hint={h3?"The model continues the clip, with sound":"Keep the selected source range and generate its continuation"} checked={extending} disabled={disabled} onChange={value=>onChange({...draft,extensionFrames:value?defaultExt:"0",overlapFrames:draft.overlapFrames??defaultOverlap})}/>
    {extending&&<>
      <SliderField label="Extend by" unit="s" min={h3?1:.25} max={maximum} step={h3?1:.25} value={Number(draft.extensionFrames)/fps} disabled={disabled} onChange={value=>onChange({...draft,extensionFrames:String(Math.round(value*fps))})}/>
      <PromptField label="Continuation" placeholder="Describe the same subjects, setting and movement in the next frames" value={draft.prompt??""} disabled={disabled} onChange={prompt=>onChange({...draft,prompt})}/>
      {!h3&&<Collapsible title="Advanced"><TextField label="Overlap frames" type="number" value={String(overlap)} disabled={disabled} onChange={value=>onChange({...draft,overlapFrames:value})}/></Collapsible>}
    </>}
  </PanelSection>;
}
