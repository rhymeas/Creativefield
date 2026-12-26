import type {ApiGraph} from "../workflow/build";

/** A Fibo 2 edit's Format: "Same as Picture 1" keeps the source's shape (width/height 0, as before). Any other Format draws
 *  the result in that shape at the chosen Size, through the graph's own ResolutionSelector; the snap-back, which pastes
 *  unchanged source pixels back, is skipped then, because a source stretched to another shape no longer lines up
 *  (a 16:9 character sheet from a portrait photo, 2026-12-14). Runs before applyEditCanvas, which leaves linked sizes alone. */
export const EDIT_SOURCE_FORMAT="Same as Picture 1";
export function sourceCanvas(sourceSize:{width:number;height:number}|undefined,megapixels:number,multiple:number){
  if(!Number.isFinite(megapixels)||megapixels<=0||!sourceSize||!(sourceSize.width>0&&sourceSize.height>0))return undefined;
  const scale=Math.sqrt((megapixels*1024*1024)/(sourceSize.width*sourceSize.height));
  return {
    width:Math.max(64,Math.round((sourceSize.width*scale)/multiple)*multiple),
    height:Math.max(64,Math.round((sourceSize.height*scale)/multiple)*multiple),
  };
}
/* Ideogram 4.6 edits work the same way (user 2026-12-14, a 16:9 character sheet from a portrait photo): the graph
   carries a ResolutionSelector and an empty latent fed by it. "Same as Picture 1" drops both and keeps the source path;
   any other Format sends every size read from the source (GetImageSize) to the selector instead, and the sampler starts
   from the selector's empty latent rather than the source's reference latent. Only an edit (a Format list with
   "Same as Picture 1") and only Fibo or Ideogram graphs: MiniMax H3 edits have their own Format step. */
export function applyEditAspect(graph:ApiGraph,values:Record<string,unknown>,controls:readonly {id:string;default?:unknown;options?:readonly unknown[];binding?:{node:string}}[]){
  const control=controls.find(candidate=>candidate.id==="aspect_ratio");
  const selectorId=control?.binding?.node;
  if(!control||!selectorId||graph[selectorId]?.class_type!=="ResolutionSelector")return;
  const encoders=Object.values(graph).filter(node=>node.class_type==="TextEncodeFibo2"&&!Array.isArray(node.inputs.width));
  const ideogram=!!control.options?.includes(EDIT_SOURCE_FORMAT)&&Object.values(graph).some(node=>node.class_type==="Ideogram4Scheduler");
  if(!encoders.length&&!ideogram)return;
  const fromSelector=(value:unknown)=>Array.isArray(value)&&String(value[0])===selectorId;
  const latents=Object.keys(graph).filter(id=>graph[id].class_type==="EmptyFlux2LatentImage"&&fromSelector(graph[id].inputs.width));
  if(String(values[control.id]??control.default)===EDIT_SOURCE_FORMAT){delete graph[selectorId];for(const id of latents)delete graph[id];return;}
  const size=controls.find(candidate=>candidate.id==="megapixels");
  graph[selectorId].inputs.megapixels=Number(values.megapixels??size?.default??1);
  for(const encoder of encoders){
    encoder.inputs.width=[selectorId,0];encoder.inputs.height=[selectorId,1];
    /* Fibo lines Picture 1 up with the result as it is: a portrait put into a 16:9 Format came back cut off at the
       left edge (a jacket sketch, run 3c42e182, 2026-12-18). Fitting it whole into the new frame first, centred, gives
       Fibo the composition the Format asks for. */
    const first=encoder.inputs["images.image_1"];
    if(Array.isArray(first)&&graph[String(first[0])]?.class_type!=="ResizeAndPadImage"){
      const fitId=`${selectorId}:fit`;
      graph[fitId]={class_type:"ResizeAndPadImage",inputs:{image:first,target_width:[selectorId,0],target_height:[selectorId,1],padding_color:"white",interpolation:"lanczos"}};
      encoder.inputs["images.image_1"]=[fitId,0];
    }
  }
  if(ideogram){
    for(const node of Object.values(graph))for(const field of ["width","height"] as const){
      const value=node.inputs[field];
      if(Array.isArray(value)&&graph[String(value[0])]?.class_type==="GetImageSize")node.inputs[field]=[selectorId,field==="width"?0:1];
    }
    if(latents[0])for(const node of Object.values(graph)){
      const value=node.inputs.latent_image;
      if(node.class_type==="SamplerCustomAdvanced"&&Array.isArray(value)&&graph[String(value[0])]?.class_type==="ReferenceMultiLatent")node.inputs.latent_image=[latents[0],0];
    }
  }
  for(const [id,node] of Object.entries(graph)){
    if(node.class_type!=="Ideogram46Snapback")continue;
    for(const other of Object.values(graph))for(const [field,value] of Object.entries(other.inputs))
      if(Array.isArray(value)&&String(value[0])===id)other.inputs[field]=node.inputs.image;
    delete graph[id];
  }
}

/** Qwen Image 2.1 and Fibo 2 edits follow the source picture; a Size above 1 MP turns the canvas
 *  into the source's proportions at that megapixel count. Both graphs build their latent at the
 *  source size by default (Qwen picks the text encoder latent, Fibo passes width/height 0), so the
 *  computed numbers replace that source-size path. 1 MP keeps the existing behaviour. */
export function applyEditCanvas(graph:ApiGraph,values:Record<string,unknown>,controls:readonly {id:string;default?:unknown}[],sourceSize?:{width:number;height:number}){
  const control=controls.find(candidate=>candidate.id==="megapixels");
  if(!control)return;
  const megapixels=Number(values[control.id]??control.default);
  const canvas=(multiple:number,includeSmall=false)=>includeSmall||megapixels>1?sourceCanvas(sourceSize,megapixels,multiple):undefined;
  // Ming always starts from an empty latent. Its shift schedule must use the
  // same dimensions, even at 1 MP. "Original" isn't a ComfyUI selector option.
  if(Object.values(graph).some(n=>n.class_type==="TextEncodeMingImageEdit")){
    for(const [id,node] of Object.entries(graph)){
      if(node.class_type!=="ResolutionSelector"||node.inputs.aspect_ratio!==EDIT_SOURCE_FORMAT)continue;
      const size=canvas(16,true);
      if(!size)throw new Error("Cannot read Picture 1 dimensions. Choose an explicit aspect ratio or reconnect the picture.");
      for(const consumer of Object.values(graph)){
        for(const field of ["width","height"] as const){
          const link=consumer.inputs[field];
          if(Array.isArray(link)&&String(link[0])===id)consumer.inputs[field]=size[field];
        }
      }
      delete graph[id];
    }
  }
  for(const node of Object.values(graph)){
    if(node.class_type!=="TextEncodeFibo2"||!("width" in node.inputs)||!("height" in node.inputs))continue;
    /* A picture (not an edit) takes its size from its own size step (fibo2-t2i: ResolutionSelector, Format and Size);
       writing 0 there drew every Fibo picture at the 1024 x 1024 default (Canvas 16:9 runs, 2026-12-14). */
    if(Array.isArray(node.inputs.width)||Array.isArray(node.inputs.height))continue;
    const size=canvas(16);
    node.inputs.width=size?.width??0;node.inputs.height=size?.height??0;
  }
  for(const node of Object.values(graph)){
    if(node.class_type!=="ComfySwitchNode")continue;
    const onTrue=node.inputs.on_true,onFalse=node.inputs.on_false;
    if(!Array.isArray(onTrue)||!Array.isArray(onFalse))continue;
    const latent=graph[String(onTrue[0])],source=graph[String(onFalse[0])];
    if(latent?.class_type!=="EmptyLatentImage"||source?.class_type!=="TextEncodeQwenImage21")continue;
    const size=canvas(32);
    node.inputs.switch=!!size;
    if(size){latent.inputs.width=size.width;latent.inputs.height=size.height;}
  }
  /* H3 Refine/Upscale (ImageScale -> VAEEncodeTiled + MiniMaxH3ImageConditioning): always scale to the requested megapixels on the 32 px grid. */
  if(Number.isFinite(megapixels)&&megapixels>0){
    const encode=Object.values(graph).find(n=>n.class_type==="VAEEncodeTiled"&&Array.isArray(n.inputs.pixels));
    const scaleNode=encode&&Array.isArray(encode.inputs.pixels)?graph[String(encode.inputs.pixels[0])]:undefined;
    const condNodes=Object.values(graph).filter(n=>n.class_type==="MiniMaxH3ImageConditioning");
    if(scaleNode?.class_type==="ImageScale"&&condNodes.length){
      const square=Math.max(64,Math.round(Math.sqrt(megapixels*1024*1024)/32)*32);
      const scale=sourceSize&&sourceSize.width>0&&sourceSize.height>0?Math.sqrt((megapixels*1024*1024)/(sourceSize.width*sourceSize.height)):0;
      const width=scale?Math.max(64,Math.round((sourceSize!.width*scale)/32)*32):square;
      const height=scale?Math.max(64,Math.round((sourceSize!.height*scale)/32)*32):square;
      scaleNode.inputs.width=width;scaleNode.inputs.height=height;
      for(const cond of condNodes){cond.inputs.width=width;cond.inputs.height=height;}
    }
  }
}
