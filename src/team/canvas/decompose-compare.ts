/* Compare the models of one layer block side by side ( step 2): the same picture is split once per ready model
   of the block, every other block unchanged, and each result lands on the board named with its letter, model and time
   ("A · LaMa · 8.3 s"), so a sheet needs no editing. Asked for in Developer Mode (Settings › Workers › Layer split
   models › Compare) and run by the next Canvas Decompose. */
import {modelName} from "../../capabilities/model-names";
import type {LayerBlock,LayerBlocks} from "../../image/layer-blocks";
import type {DecomposedLayers,DecomposeOptions} from "../../image/layer-decompose-dom";

/** What each block changes, and so what its comparison shows and how the background is made for it. */
const SHOWN:Record<LayerBlock,{pick:(out:DecomposedLayers)=>HTMLCanvasElement;polish:DecomposeOptions["polish"]}>={
  objects:{pick:out=>out.foreground,polish:"skip"},
  edges:{pick:out=>out.foreground,polish:"skip"},
  fill:{pick:out=>out.cleanPlate,polish:"skip"},
  plate:{pick:out=>out.cleanPlate,polish:false},
  draw:{pick:out=>out.cleanPlate,polish:false},
};

export const compareLabel=(index:number,title:string,ms:number)=>`${String.fromCharCode(65+index)} · ${modelName(title)} · ${(ms/1000).toFixed(1)} s`;

export async function compareSplit<R extends {manifest:{title:string}}>(o:{
  block:LayerBlock;blocks:LayerBlocks<R>;candidates:readonly R[];
  split:(blocks:LayerBlocks<R>,polish:DecomposeOptions["polish"])=>Promise<DecomposedLayers>;
  place:(picture:HTMLCanvasElement,label:string)=>Promise<void>;
}):Promise<string[]>{
  const failed:string[]=[];
  for(const [index,route] of o.candidates.entries()){
    const started=performance.now();
    try{
      const out=await o.split({...o.blocks,[o.block]:route},SHOWN[o.block].polish);
      await o.place(SHOWN[o.block].pick(out),compareLabel(index,route.manifest.title,out.timings?.total??performance.now()-started));
    }catch{failed.push(modelName(route.manifest.title));}
  }
  return failed;
}
