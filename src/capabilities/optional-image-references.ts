import type {ApiGraph} from "../workflow/build";
import type {Port} from "./types";

/** Nodes whose autogrow image sockets were reviewed as optional reference inputs, with the socket pattern. */
const REFERENCE_SOCKETS:Record<string,RegExp>={
  TextEncodeQwenImage21:/^images\.image_([1-9]|1[0-6])$/,
  TextEncodeFibo2:/^images\.image_([1-9]|1[0-6])$/,
  MiniMaxH3ReferenceToVideo:/^ref_images\.ref_image_[0-9]$/,
  // ComfyUI 0.45.1 nodes_minimax_h3.py: skips empty slots and labels the rest <Picture n> in slot order.
  MiniMaxH3ImageConditioning:/^images\.image_([1-9]|1[0-6])$/,
  // ComfyUI core nodes_minimax_h3.py: first_frame and last_frame are optional; without last_frame the clip ends freely.
  MiniMaxH3ImageToVideo:/^last_frame$/,
};

const AUDIO_REFERENCE_SOCKETS:Record<string,RegExp>={
  MiniMaxH3ReferenceToVideo:/^ref_audios\.ref_audio_[0-9]$/,
};

/** Only the reviewed Qwen, Fibo 2 and MiniMax H3 autogrow reference sockets may be removed. Ordinary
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
    return {loader:binding.node,intermediate:trimNode.class_type==="TrimAudioDuration"?trimId:undefined,consumer:targetLinks[0].id,field:targetLinks[0].field};
  }
  if(port.required||port.type!=="image"||!binding||binding.field!=="image"||node?.class_type!=="LoadImage")throw new Error(`Invalid optional reference: ${port.id}`);
  const links=Object.entries(graph).flatMap(([id,consumer])=>Object.entries(consumer.inputs).filter(([,value])=>Array.isArray(value)&&value[0]===binding.node).map(([field,value])=>({id,consumer,field,value})));
  if(links.length!==1||!REFERENCE_SOCKETS[links[0].consumer.class_type]?.test(links[0].field)||!Array.isArray(links[0].value)||links[0].value[1]!==0)throw new Error(`Invalid optional reference consumer: ${port.id}`);
  return {loader:binding.node,intermediate:undefined,consumer:links[0].id,field:links[0].field};
}

export function omitMissingReferences(graph:ApiGraph,ports:Port[],inputs:Record<string,string>){
  for(const port of ports.filter(port=>port.omitWhenMissing)){
    const link=optionalReferenceLink(graph,port);
    if(!inputs[port.id]){delete graph[link.consumer].inputs[link.field];if(link.intermediate)delete graph[link.intermediate];delete graph[link.loader];}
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
