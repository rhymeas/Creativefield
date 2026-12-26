import type {ApiGraph} from "../workflow/build";
import type {GraphBuilderContext} from "./graph-builders";
import {EDIT_SOURCE_FORMAT,sourceCanvas} from "./edit-size";

// M32. Keep the reader, noise seed and OPD + DMD stack identical in both passes.
export function mossCascade(graph:ApiGraph,{values,invocation,manifest}:GraphBuilderContext):ApiGraph {
  const selector=graph["19"].inputs;
  const original=graph.source&&selector.aspect_ratio===EDIT_SOURCE_FORMAT;
  const aspect=String(selector.aspect_ratio).match(/^(\d+):(\d+)/);
  const mp=Number(values.megapixels??selector.megapixels);
  const source=invocation.sourceSize;
  const size=original?sourceCanvas(source,mp,16):undefined;
  if(original&&!size)throw new Error("Cannot read Picture 1 dimensions. Choose an explicit aspect ratio or reconnect the picture.");
  if(!original&&!aspect)throw new Error("Missing MOSS aspect ratio");
  const [w,h]=original?[source!.width,source!.height]:aspect!.slice(1).map(Number);
  const uhd=mp===8;
  const [width,height]=[w,h].map(n=>Math.max(128,16*Math.round(240*n/Math.max(w,h))));
  const draft=graph["18:6"].inputs;
  if(uhd){
    draft.width=32*Math.round(width/64);
    draft.height=32*Math.round(height/64);
    delete graph["19"];
  }else if(size){
    Object.assign(draft,size);
    delete graph["19"];
  }
  const add=(id:string,class_type:string,inputs:Record<string,unknown>)=>{
    graph[id]={class_type,inputs};
    return [id,0];
  };
  const vae=["18:3",0],sampler=graph["18:7"].inputs;
  if(graph.source){
    // Original keeps the frame. An explicit change of shape fills the frame without baking white bars into the latent.
    const fill=manifest.controls?.some(c=>c.id==="aspect_ratio"&&c.options?.includes(EDIT_SOURCE_FORMAT));
    const pixels=fill
      ?add("fit","ImageScale",{image:["source",0],width:draft.width,height:draft.height,upscale_method:"lanczos",crop:original?"disabled":"center"})
      :add("fit","ResizeAndPadImage",{image:["source",0],target_width:draft.width,target_height:draft.height,padding_color:"white",interpolation:"lanczos"});
    sampler.latent_image=add("start","VAEEncode",{pixels,vae});
    sampler.denoise=0.84;
    delete graph["18:6"];
  }
  if(!uhd)return graph;
  const pixels=add("enlarge","ImageScale",{image:["18:8",0],width,height,upscale_method:"lanczos",crop:"center"});
  const latent_image=add("encode","VAEEncode",{pixels,vae});
  const guider=add("guide","BasicGuider",{model:sampler.model,conditioning:sampler.positive});
  const noise=add("noise","RandomNoise",{noise_seed:sampler.seed});
  const euler=add("euler","KSamplerSelect",{sampler_name:"euler"});
  const sigmas=add("schedule","ManualSigmas",{sigmas:"0.30,0.0"});
  const samples=add("finish","SamplerCustomAdvanced",{noise,guider,sampler:euler,sigmas,latent_image});
  graph["9"].inputs.images=add("decoded","VAEDecode",{samples,vae});
  return graph;
}
