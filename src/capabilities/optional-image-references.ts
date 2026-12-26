import type {ApiGraph} from "../workflow/build";
import type {Port} from "./types";

/** Nodes whose autogrow image sockets were reviewed as optional reference inputs, with the socket pattern. */
const REFERENCE_SOCKETS:Record<string,RegExp>={
  TextEncodeQwenImage21:/^images\.image_([1-9]|1[0-6])$/,
  TextEncodeFibo2:/^images\.image_([1-9]|1[0-6])$/,
  TextEncodeMingImageEdit:/^images\.image_[1-8]$/,
  MiniMaxH3ReferenceToVideo:/^ref_images\.ref_image_[0-9]$/,
  // ComfyUI 0.45.1 nodes_minimax_h3.py: skips empty slots and labels the rest <Picture n> in slot order.
  MiniMaxH3ImageConditioning:/^images\.image_([1-9]|1[0-6])$/,
  // ComfyUI core nodes_minimax_h3.py: first_frame and last_frame are optional; without last_frame the clip ends freely.
  MiniMaxH3ImageToVideo:/^last_frame$/,
  // ComfyUI 0.48 nodes_edit_model.py: sorts images.imageN by N and skips empty slots; image0 is the picture being edited.
  ReferenceMultiLatent:/^images\.image([1-9]|[1-9][0-9])$/,
  // ComfyUI 0.48 nodes_ideogram4.py: takes the connected images in order; image1 is the picture being edited.
  Ideogram46MagicPrompt:/^images\.image([2-9]|[1-4][0-9]|50)$/,
};

/** Single-image steps a reference may pass through on its way to its reference sockets (a resize), reviewed one by one. */
const REFERENCE_STEPS=new Set(["ResizeImageMaskNode"]);

const AUDIO_REFERENCE_SOCKETS:Record<string,RegExp>={
  MiniMaxH3ReferenceToVideo:/^ref_audios\.ref_audio_[0-9]$/,
};

/** Only the reviewed Qwen, Fibo 2, MiniMax H3 and Ideogram 4.6 autogrow reference sockets may be removed. Ordinary
 * optional inputs retain their declared workflow defaults. */
export function optionalReferenceLink(graph:ApiGraph,port:Port){
  const binding=port.binding,node=binding&&graph[binding.node];
  if(port.type==="audio"){
    if(port.required||!binding||binding.field!=="audio"||node?.class_type!=="LoadAudio")throw new Error(`Invalid optional reference: ${port.id}`);
    const trims=Object.entries(graph).filter(([,consumer])=>Object.values(consumer.inputs).some(v=>Array.isArray(v)&&v[0]===binding.node));
    if(trims.length!==1)throw new Error(`Invalid optional reference consumer: ${port.id}`);
    const trimId=trims[0][0],trimNode=trims[0][1];
    const consumerId=trimNode.class_type==="TrimAudioDuration"?trimId:binding.node;
    const targetLinks=Object.entries(graph).flatMap(([id,consumer])=>Object.entries(consumer.inputs).filter(([,value])=>Array.isArray(value)&&value[0]===consumerId).map(([field,value])=>({id,consumer,field,value})));
    if(targetLinks.length!==1||!AUDIO_REFERENCE_SOCKETS[targetLinks[0].consumer.class_type]?.test(targetLinks[0].field)||!Array.isArray(targetLinks[0].value)||targetLinks[0].value[1]!==0)throw new Error(`Invalid optional reference consumer: ${port.id}`);
    return {loader:binding.node,intermediates:trimNode.class_type==="TrimAudioDuration"?[trimId]:[],links:[{consumer:targetLinks[0].id,field:targetLinks[0].field}]};
  }
  if(port.required||port.type!=="image"||!binding||binding.field!=="image"||node?.class_type!=="LoadImage")throw new Error(`Invalid optional reference: ${port.id}`);
  /* Loader, then a chain of reviewed single-image steps, then one or more reviewed reference sockets (one reference may
     feed several nodes, e.g. the latent and the prompt writer). Anything else touching the chain keeps the reference. */
  const linksTo=(id:string)=>Object.entries(graph).flatMap(([consumerId,consumer])=>Object.entries(consumer.inputs).filter(([,value])=>Array.isArray(value)&&value[0]===id).map(([field,value])=>({id:consumerId,consumer,field,value})));
  const intermediates:string[]=[];
  let tip=binding.node,links=linksTo(tip);
  while(links.length===1&&REFERENCE_STEPS.has(links[0].consumer.class_type)&&Array.isArray(links[0].value)&&links[0].value[1]===0&&!intermediates.includes(links[0].id)){
    tip=links[0].id;intermediates.push(tip);links=linksTo(tip);
  }
  if(!links.length||links.some(link=>!REFERENCE_SOCKETS[link.consumer.class_type]?.test(link.field)||!Array.isArray(link.value)||link.value[1]!==0))throw new Error(`Invalid optional reference consumer: ${port.id}`);
  return {loader:binding.node,intermediates,links:links.map(link=>({consumer:link.id,field:link.field}))};
}

export function omitMissingReferences(graph:ApiGraph,ports:Port[],inputs:Record<string,string>){
  for(const port of ports.filter(port=>port.omitWhenMissing)){
    const link=optionalReferenceLink(graph,port);
    if(!inputs[port.id]){for(const {consumer,field} of link.links)delete graph[consumer].inputs[field];for(const id of link.intermediates)delete graph[id];delete graph[link.loader];}
  }
  for(const port of ports.filter(port=>port.bypassWhenMissing))if(!inputs[port.id])bypassSplice(graph,port);
}

/** Takes an optional splice out of the graph; throws when a link would be left pointing at a removed node. */
export function bypassSplice(graph:ApiGraph,port:Port){
  const splice=port.bypassWhenMissing;
  if(port.required||!splice||!port.binding||!splice.remove.includes(port.binding.node))throw new Error(`Invalid optional splice: ${port.id}`);
  const removed=new Set(splice.remove);
  for(const id of removed){if(!graph[id])throw new Error(`Invalid optional splice: ${port.id}`);delete graph[id];}
  for(const node of Object.values(graph))for(const [field,value] of Object.entries(node.inputs)){
    if(!Array.isArray(value)||!removed.has(String(value[0])))continue;
    const target=splice.relink[String(value[0])];
    if(!target||!graph[target[0]])throw new Error(`Invalid optional splice consumer: ${port.id}`);
    node.inputs[field]=[target[0],target[1]];
  }
}
