import type {ApiGraph} from "../workflow/build";

/** A material drop on a masked Qwen edit draws the part's edge itself: the sampler may only change the
 *  blurred allow mask (noise mask with differential diffusion), so the neighbour is never repainted and then cut off.
 *  Core ComfyUI nodes, added only when the app switches `edge_in_mask` on; every other masked edit compiles unchanged.
 *  Without the source's size the edit runs as before. */
export function drawEdgeInMask(graph:ApiGraph,on:boolean,sourceSize:{width:number;height:number}|undefined):ApiGraph{
  if(!on||!sourceSize)return graph;
  const encoder=graph["459:474"],sampler=graph["459:458"],mask=graph["481"];
  if(!encoder||!sampler||!mask)throw new Error("This workflow cannot keep an edit inside its mask");
  /* The latent needs sides in steps of 32; the result is scaled back to the source's size by the graph. */
  const side=(value:number)=>Math.max(32,Math.round(value/32)*32),width=side(sourceSize.width),height=side(sourceSize.height);
  const scale=(image:[string,number],method:string)=>({class_type:"ImageScale",inputs:{image,upscale_method:method,width,height,crop:"disabled"}});
  graph["490"]=scale(encoder.inputs["images.image_1"] as [string,number],"lanczos");
  /* ImageBlur's sigma is a share of the radius: 20 x 0.3 is a 6 px blur. */
  graph["491"]={class_type:"ImageBlur",inputs:{image:mask.inputs.image,blur_radius:20,sigma:0.3}};
  graph["492"]=scale(["491",0],"bilinear");
  graph["493"]={class_type:"ImageToMask",inputs:{image:["492",0],channel:"red"}};
  graph["494"]={class_type:"VAEEncode",inputs:{pixels:["490",0],vae:encoder.inputs.vae}};
  graph["495"]={class_type:"SetLatentNoiseMask",inputs:{samples:["494",0],mask:["493",0]}};
  graph["496"]={class_type:"DifferentialDiffusion",inputs:{model:sampler.inputs.model}};
  sampler.inputs.latent_image=["495",0];
  sampler.inputs.model=["496",0];
  sampler.inputs.denoise=1;
  return graph;
}
