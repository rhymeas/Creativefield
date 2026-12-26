import type {CapabilityManifestV2} from "../../capabilities/types";
import {assetUrl,type Call,type Worker} from "../api";
import {manualUpscalers,upscaleOptions,type UpscaleOption} from "../picture-upscale";
import {awaitRun} from "../run-poll";
import type {MediaItem} from "./board";
import type {useCanvasActions} from "./useCanvasActions";

type MenuContext={
  call:Call;workspace:string;pic:MediaItem;src:string;
  pixels?:{width:number;height:number};ready:readonly CapabilityManifestV2[];workers:Worker[];
  actions:ReturnType<typeof useCanvasActions>;canEdit:boolean;onError:(message:string)=>void;
};

function save(href:string,name:string){
  const a=document.createElement("a");
  a.href=href;a.download=name;a.click();
}

/** Both menu entries submit exactly the chosen workflow, even when the default is unavailable. */
export function pictureMenu({call,workspace,pic,src,pixels,ready,workers,actions,canEdit,onError}:MenuContext){
  const choices=canEdit&&pic.kind==="image"
    ?upscaleOptions(actions.pictureModel("upscale",[pic]),manualUpscalers(ready,workers),pixels):[];
  async function run(option:UpscaleOption,download=false){
    try{
      const {model,megapixels,label,id}=option;
      const sent=await actions.runPicture("upscale",pic,[pic],model.manualUpscale?.restoration?label:megapixels?`Upscaled ${label}`:"Upscaled",
        megapixels?{megapixels}:model.manualUpscale?.restoration?{keep_size:true}:undefined,false,model);
      if(!download)return;
      for(const run of sent){
        const done=await awaitRun(call,workspace,run,2000);
        const made=done.state==="succeeded"?done.output_ids[0]:undefined;
        if(made)save(assetUrl(workspace,made),`${(pic.name??"picture").replace(/\.[^.]+$/,"")}-${id}.png`);
        else onError(done.error||`The ${label} upscale did not finish.`);
      }
    }catch(error){onError((error as Error).message);}
  }
  const upscales=choices.map(c=>({id:c.id,label:c.label,onSelect:()=>void run(c)}));
  const downloads=[
    {id:"original",label:"Original",onSelect:()=>save(src,pic.name??"download")},
    ...choices.filter(c=>c.megapixels||c.model.manualUpscale?.restoration).map(c=>({id:c.id,label:c.model.manualUpscale?.restoration?c.label:c.label+" upscale",onSelect:()=>void run(c,true)})),
  ];
  const first=choices[0];
  return {upscales,downloads,singleLabel:first?.model.manualUpscale?.restoration?first.label:first?.megapixels?"Upscale to "+first.label:"Upscale"};
}
