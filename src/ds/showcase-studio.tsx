/* Showcase demos (/#ds) for the studio panel: ModelSelect (card, model row, dropdown) and DurationPicker. */
import {useState} from "react";
import {IconLink,ModelMark} from "./components";
import {Workflow} from "lucide-react";
import {ModelSelect} from "./model-select";
import {DurationPicker} from "./duration-picker";

export function ModelSelectDemo(){
  const [model,setModel]=useState("pi");
  return <ModelSelect action={<IconLink label="Edit in nodes" target="_self" href="#ds"><Workflow size={16}/></IconLink>} title="Picture to video" subtitle="pi-H3 · Local ComfyUI" video="/reels/wan22-flf-14b.mp4" value={model} onChange={setModel} options={[
    {value:"pi",label:"pi-H3",note:"Picture to video",icon:<ModelMark name="pi-H3" size="sm"/>},
    {value:"hf",label:"HyperFlow H3 Flash",note:"Picture to video",icon:<ModelMark name="HyperFlow H3 Flash" size="sm"/>},
    {value:"wan",label:"Wan 2.1 VACE",note:"Picture to video",icon:<ModelMark name="Wan 2.1 VACE" size="sm"/>,status:"missing",disabled:true},
  ]}/>;
}

export function DurationDemo(){
  const [seconds,setSeconds]=useState(10);
  return <DurationPicker value={seconds} min={2} max={45} onChange={setSeconds}/>;
}
