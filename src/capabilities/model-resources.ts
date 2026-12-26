import type {ApiGraph} from "../workflow/build";
import type {CapabilityManifestV2, RouteDefinition} from "./types";

/** A custom reader owns its conditioning path. Register a node implementation once,
 * independent of workspace, workflow name, media type, graph node numbers or model age.
 * This table grants no permission to execute a node. See policy.ts for that boundary. */
export type ReaderContract = {
  node: string;
  selector: {field:string; value:string};
  prompt: string;
  output: number;
  consumer: {node:string; input:string};
  weights: ReadonlyArray<{location:string; name:string}>;
  acceptsMedia: boolean;
};

export const readerContracts: readonly ReaderContract[] = [{
  node:"CreativeFieldSlimH3Text",
  selector:{field:"reader",value:"h3"},
  prompt:"prompt", output:0, consumer:{node:"BasicGuider",input:"conditioning"},
  weights:[
    {location:"h3_reader", name:"h3/adapter.safetensors"},
    {location:"h3_reader", name:"h3/student/model.safetensors"},
  ],
  acceptsMedia:false,
},{
  node:"CreativeFieldLoopHRText",
  selector:{field:"reader",value:"flan-t5-large"},
  prompt:"prompt", output:0, consumer:{node:"CreativeFieldLoopHR",input:"conditioning"},
  weights:["config.json","spiece.model","model.safetensors"].map(file=>({location:"loophr",name:"flan-t5-large/"+file})),
  acceptsMedia:true,
}];

/** Resolve the policy from the declared capabilities as well as the actual graph.
 * Older saved bundles still inherit the reader's restrictions without a schema migration. */
export function modelResourceErrors(
  manifest:CapabilityManifestV2, route:RouteDefinition, graph:ApiGraph|undefined,
  contracts:readonly ReaderContract[]=readerContracts,
):string[]{
  const errors:string[]=[];
  if(manifest.modelScope!==undefined && manifest.modelScope!=="graph-only")errors.push("Unknown model scope");
  if(!Array.isArray(route?.requirements))return [...errors,"Missing route requirements"];
  const nodes=Object.entries(graph??{});
  const declared=route.requirements.filter(r=>r.kind==="node"&&!r.optional);
  const readers=contracts.filter(c=>declared.some(r=>r.name===c.node)||nodes.some(([,n])=>n?.class_type===c.node));
  // A post-publication pass can load a second model even after the first graph has finished.
  if((manifest.modelScope==="graph-only"||readers.length)&&manifest.faceRefine)
    errors.push("Graph-only workflows cannot request a separate face refinement model");
  if(!readers.length)return errors;
  if(readers.length!==1)return [...errors,"Conflicting exclusive readers"];
  const reader=readers[0];
  const matches=nodes.filter(([,n])=>n?.class_type===reader.node);
  if(matches.length!==1||!declared.some(r=>r.name===reader.node))
    return [...errors,"Expected one declared conditioning reader"];
  const [id,node]=matches[0];
  const prompt=manifest.controls.find(c=>c.id==="prompt")?.binding;
  if(node.inputs?.[reader.selector.field]!==reader.selector.value||prompt?.node!==id||prompt.field!==reader.prompt)
    errors.push("Prompt must feed the selected reader");
  if(!reader.acceptsMedia&&manifest.inputs.some(p=>["image","video","audio","mask"].includes(p.type)))
    errors.push("Text-only reader cannot condition on media");
  for(const file of reader.weights){
    const found=route.requirements.filter(r=>r.kind==="model"&&!r.optional&&r.location===file.location&&r.name===file.name);
    if(found.length!==1)errors.push("Missing or duplicate reader weight: "+file.name);
  }
  const otherLoader=(name:string)=>/CLIPLoader|ClipProj|TextEncoder/.test(name)&&name!==reader.node;
  if(nodes.some(([,n])=>otherLoader(n?.class_type))||declared.some(r=>otherLoader(r.name))||
     route.requirements.some(r=>r.kind==="model"&&r.location==="text_encoders"&&
       !reader.weights.some(w=>w.location===r.location&&w.name===r.name)))
    errors.push("Exclusive reader cannot load a second text encoder");
  const consumers=nodes.filter(([,n])=>n?.class_type===reader.consumer.node);
  if(!consumers.length||consumers.some(([,n])=>{
    const link=n.inputs?.[reader.consumer.input];
    return !Array.isArray(link)||link.length!==2||link[0]!==id||link[1]!==reader.output;
  }))errors.push("Conditioning must come directly from the selected reader");
  return errors;
}
