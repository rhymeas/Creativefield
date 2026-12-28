import {Box,Image,Paintbrush,Shapes,Sparkles,Workflow} from "lucide-react";
import type {CapabilityManifestV2} from "../../capabilities/types";

/* Native generation contracts are exposed in the studio; legacy template links retain recovery. */
export const THREE_D_TOOLS = [
  {id:"viewer",icon:Box,title:"3D viewer",text:"Preview local models, lighting and materials."},
  {id:"image",icon:Image,title:"Image to 3D",text:"Turn a picture of a thing into a 3D model."},
  {id:"text",icon:Sparkles,title:"Text to 3D",text:"Create an image from text, then turn it into a 3D model."},
  {id:"texture",icon:Paintbrush,title:"Textures",text:"Put a picture from your Library onto a 3D model."},
  {id:"mesh",icon:Shapes,title:"Mesh tools",text:"Resize, turn and center a 3D model, then save a copy."},
  {id:"workflows",icon:Workflow,title:"3D workflows",text:"Choose how your 3D model is built."},
] as const;
export type ThreeDTool = typeof THREE_D_TOOLS[number]["id"];
export function threeDTool(value:string|undefined):ThreeDTool|null {
  return THREE_D_TOOLS.some(tool=>tool.id===value)?value as ThreeDTool:null;
}

export type ThreeDContinuation="edit"|"image"|"texture"|"mesh";
export function threeDContinuationHash(action:ThreeDContinuation,assetId:string){
  if(!assetId)throw new Error("A Library asset is required for a 3D continuation.");
  if(action==="edit")return `imageedit/${assetId}`;
  if(action==="image")return `3d/image/auto/${assetId}`;
  return `3d/${action}/${assetId}`;
}

/** Tools with a native generation contract or an existing model viewer. */
export const NATIVE_THREE_D_TOOLS=THREE_D_TOOLS;

/** Local picture-to-3D workflows, the ones whose model comes out coloured first: Make 3D on the pink pony chair had
 *  taken the first in the catalogue, a grey shape-only route, and the chair came out white (2026-12-11). */
export function imageTo3DWorkflows(catalogue:CapabilityManifestV2[]){
  const textured=(manifest:CapabilityManifestV2)=>manifest.outputs.some(port=>port.type==="model3d"&&port.textured)?0:1;
  return catalogue.filter(manifest=>manifest.category==="3d"&&manifest.inputs.some(port=>port.type==="image")
    &&manifest.outputs.some(port=>port.type==="model3d")
    &&manifest.routes.some(route=>route.execution==="local_comfy"&&route.implementation==="implemented"))
    .sort((a,b)=>textured(a)-textured(b));
}
