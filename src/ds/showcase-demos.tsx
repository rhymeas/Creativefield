import type {ComponentProps,FunctionComponent} from "react";
import {useState} from "react";
import {Sparkles,Video} from "lucide-react";
import {Button,Row,useToast} from "./index";

/* Small #ds showcase demos (hooks only: every DS component stays named in Showcase.tsx), in their own file so Showcase.tsx does not grow past its size. */

/** Every dropdown in the app (a Row with options, the team's choice triggers) opens this dialog of boxes. */
export function ChoiceDialogDemo({ChoiceDialog}:{ChoiceDialog:typeof import("./index").ChoiceDialog}){
  const [open,setOpen]=useState(false),[picked,setPicked]=useState("wan-14b");
  return <>
    <Row label="Model" display={picked==="wan-14b"?"Wan 2.2 14B (image to video)":"Object replacement"} onClick={()=>setOpen(true)} />
    <ChoiceDialog open={open} title="Model" value={picked} onPick={value=>{setPicked(value);setOpen(false);}} onClose={()=>setOpen(false)} options={[
      {value:"wan-14b",label:"Wan 2.2 14B (image to video)",note:"Image to video · 14B · 480p",icon:<Video size={16}/>,status:"ready"},
      {value:"replace",label:"Object replacement",note:"Products, clothes and props via masked edit.",icon:<Sparkles size={16}/>,status:"ready"},
      {value:"soon",label:"Needs a node",note:"Install it to use this one.",icon:<Video size={16}/>,status:"missing",detail:"The worker has no RTX node yet."},
    ]}/>
  </>;
}

export function ToastDemo(){
  const toast=useToast();
  return <Button variant="secondary" onClick={()=>toast("Saved")}>Show toast</Button>;
}

/** ClampText: a prompt at body size, and quiet for a description or a reason (L3), cut to one line with Show all. */
export function ClampTextDemo({Clamp,text}:{Clamp:FunctionComponent<ComponentProps<typeof import("./components").ClampText>>;text:string}){
  return <><Clamp text={text} lines={3} title="Prompt" /><Clamp quiet text={text} lines={1} title="Description" /></>;
}

/** Double-click the selected layer to try the shared inline rename field. */
export function LayerListDemo({LayerList,LayerRow}:Pick<typeof import("./index"),"LayerList"|"LayerRow">){
  const [layerName,setLayerName]=useState("Background");
  return <LayerList label="Layers">
    <LayerRow name={layerName} onRename={setLayerName} visible selected onSelect={() => {}} onToggle={() => {}} />
    <LayerRow name="Background colour" swatch="#f5c451" visible={false} onSelect={() => {}} onToggle={() => {}} />
  </LayerList>;
}
