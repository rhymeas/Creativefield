import type {ApiGraph} from "../src/workflow/build";
import type {CapabilityManifestV2} from "../src/capabilities/types";
import {preferIdeogramUhd} from "./ideogram-uhd";
import {assertLocalGraphPolicy,localWorkflowClasses} from "../src/capabilities/policy";

// Only the last decoder sees the enhanced VAE. The reference, draft and re-encode stay on the trained path.
export function supportsDetail(manifest:CapabilityManifestV2){
  return manifest.routes.some(r=>r.requirements?.some(n=>n.kind==="node"&&n.name==="CreativeFieldMOSSFETV2"));
}

async function prepareDetail(graph:ApiGraph,manifest:CapabilityManifestV2,probe:(path:string)=>Promise<unknown>){
  if(process.env.COMFYFIELD_MOSSFET==="0")return;
  // Follow the active save path through snapback and Relay. Never enter a
  // sampler's inputs or continue past the final image decode into the draft.
  const queue=Object.values(graph).filter(n=>n.class_type==="SaveImage");
  const seen=new Set<unknown>();
  let final;
  while(queue.length){
    const node=queue.shift()!;
    if(seen.has(node))continue;
    seen.add(node);
    if(node.class_type==="VAEDecode"){final=node;break;}
    for(const input of Object.values(node.inputs)){
      if(Array.isArray(input)&&graph[input[0]])queue.push(graph[input[0]]);
    }
  }
  if(!final)return;
  const vae=final.inputs.vae;
  if(!Array.isArray(vae)||!["flux2-vae.safetensors","flux2-vae_small.safetensors"].includes(String(graph[vae[0]]?.inputs.vae_name)))return;
  const loader="CreativeFieldMOSSFETV2",file="mossfet_v2.safetensors";
  const info=await probe("/object_info/"+loader).catch(()=>null) as Record<string,{input?:{required?:{vae_name?:unknown[]}}}>|null;
  const combo=info?.[loader]?.input?.required?.vae_name;
  const files=combo?.[0]==="COMBO"?(combo[1] as {options?:unknown})?.options:combo?.[0];
  if(!Array.isArray(files)||!files.includes(file))return;
  graph.detailVae={class_type:loader,inputs:{vae_name:file}};
  final.inputs.vae=["detailVae",0];
  assertLocalGraphPolicy(graph,localWorkflowClasses(manifest.id));
}

// The inventory uses portable slashes. Comfy validates combo values against
// its own literal filenames, which may use backslashes on a Windows worker.
export async function prepareImageGraph(graph:ApiGraph, manifest:CapabilityManifestV2, probe:(path:string)=>Promise<unknown>,finalImage=true){
  if(manifest.localUhdProfile==="ideogram-i716")
    graph=await preferIdeogramUhd(graph,manifest,()=>probe("/object_info/CreativeFieldIdeogramStart"));
  if(finalImage&&supportsDetail(manifest))await prepareDetail(graph,manifest,probe);
  if(manifest.localUhdProfile==="ideogram-i716")return graph;
  const lists=new Map<string,Promise<unknown>>();
  const loaders:Record<string,[string,string]>={
    UNETLoader:["unet_name","diffusion_models"],LoraLoaderModelOnly:["lora_name","loras"]
  };
  await Promise.all(Object.values(graph).map(async node=>{
    const loader=loaders[node.class_type];
    if(!loader)return;
    const [field,kind]=loader;
    const name=node.inputs[field];
    if(typeof name!=="string"||!name.includes("/"))return;
    if(!lists.has(kind))lists.set(kind,probe("/models/"+kind).catch(()=>null));
    const list=await lists.get(kind);
    if(!Array.isArray(list)||list.includes(name))return;
    const exact=list.find(file=>typeof file==="string"&&file.replaceAll("\\","/")===name);
    if(exact)node.inputs[field]=exact;
  }));
  return graph;
}
