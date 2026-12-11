/* Developer Mode, Settings › Workers: which model each step of Decompose uses on this computer, and a side-by-side
   comparison of one step's models on the next Canvas Decompose ( step 2). Drawn only where the navigation
   model says so (SettingsNavigation.layerModels). */
import {useEffect,useState} from "react";
import {Button,DataRow,FormSection,InlineSelect,Meta,useToast} from "../ds";
import {LAYER_BLOCKS,readyBlockPacks,type LayerBlock} from "../image/layer-blocks";
import {chooseBlockPack,compareNextSplit,readBlockChoice} from "../image/layer-block-choice";
import {modelName} from "../capabilities/model-names";
import {modelSelect} from "./model-option";
import {composerReadyWorker} from "./state";
import {workspacePath,type Call,type Catalogue,type Worker} from "./api";

const STEP_NAMES:Record<LayerBlock,string>={objects:"Find objects",edges:"Soft edges",fill:"Quick fill",plate:"Remove in a mask",draw:"Redraw background"};
const AUTO="auto";

export function LayerModelChoice({call,workspaceId,workers}:{call:Call;workspaceId:string;workers:Worker[]}){
  const toast=useToast();
  const [catalogue,setCatalogue]=useState<Catalogue|null>(null);
  const [choice,setChoice]=useState(readBlockChoice);
  useEffect(()=>{let current=true;void call<Catalogue>(workspacePath(workspaceId,"catalogue")).then(c=>{if(current)setCatalogue(c);}).catch(()=>undefined);return()=>{current=false;};},[call,workspaceId]);
  if(!catalogue)return null;
  const manifest=(id:string)=>catalogue.find(m=>m.id===id);
  const readyHere=(id:string)=>{const m=manifest(id);return m&&composerReadyWorker(m,workers)?m:undefined;};
  return <FormSection title="Layer split models" meta={<Meta>Which model each step of Decompose uses here. Compare runs the next Decompose on the Canvas once per model and lays the results side by side.</Meta>}>
    {(Object.keys(LAYER_BLOCKS) as LayerBlock[]).map(block=>{
      const ready=readyBlockPacks(block,catalogue,readyHere).map(id=>readyHere(id)!);
      if(!ready.length)return null;
      const picked=choice.packs[block]&&ready.some(m=>m.id===choice.packs[block])?choice.packs[block]!:AUTO;
      const comparing=choice.compare===block;
      return <DataRow key={block} title={STEP_NAMES[block]}
        meta={<Meta>{comparing?"Compared on the next Canvas Decompose":`${ready.length} ${ready.length===1?"model":"models"} ready here`}</Meta>}
        status={<InlineSelect label={`Model for ${STEP_NAMES[block]}`} value={picked}
          options={[{value:AUTO,label:`Automatic · ${modelName(ready[0].title)}`},...ready.map(modelSelect)]}
          onChange={id=>{chooseBlockPack(block,id===AUTO?null:id);setChoice(readBlockChoice());}}/>}
        actions={ready.length>1&&<Button variant="secondary" onClick={()=>{
          compareNextSplit(comparing?null:block);setChoice(readBlockChoice());
          if(!comparing)toast(`The next Decompose on the Canvas compares the ${ready.length} ${STEP_NAMES[block].toLowerCase()} models.`);
        }}>{comparing?"Don't compare":"Compare"}</Button>}/>;
    })}
  </FormSection>;
}
