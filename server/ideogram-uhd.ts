import type {ApiGraph} from "../src/workflow/build";
import type {CapabilityManifestV2} from "../src/capabilities/types";
import {assertLocalGraphPolicy, localWorkflowClasses} from "../src/capabilities/policy";

// A comma-separated rollback list in the local server environment takes effect on restart.
// The original manifest graph remains the fallback for each route independently.
export async function preferIdeogramUhd(graph: ApiGraph, manifest: CapabilityManifestV2, probe: () => Promise<unknown>,
    legacy = process.env.COMFYFIELD_IDEOGRAM_LEGACY ?? "",
    enableEdit = process.env.COMFYFIELD_IDEOGRAM_I716_EDIT === "1"): Promise<ApiGraph> {
  if (manifest.localUhdProfile !== "ideogram-i716") return graph;
  const edit = manifest.graphBuilder === "ideogram_edit_4k_v1";
  // Large style changes need the 1 MP edit and Relay path (jacket sketch regression).
  if (edit && !enableEdit) return graph;
  const source = graph["18"]?.inputs.images;
  if (!Array.isArray(source) || source[0] !== (edit ? "108" : "30") || source[1] !== 0) return graph;
  const route = edit ? "edit" : Object.keys(graph["59"].inputs).some(k => k.startsWith("images.image")) ? "reference" : "text";
  if (legacy.split(",").map(k=>k.trim()).some(k=>k==="all" || k===route)) return graph;
  const aspect = String(graph[edit ? "80" : "16"]?.inputs.aspect_ratio).match(/^(\d+):(\d+)/);
  if (!aspect && !edit) return graph;
  const info = await probe().catch(() => null) as {CreativeFieldIdeogramStart?: {input?: {required?: {profile?: [string[]]}}}} | null;
  if (!info?.CreativeFieldIdeogramStart?.input?.required?.profile?.[0]?.includes("I716-STD")) return graph;
  const [w,h] = aspect ? aspect.slice(1).map(Number) : [16,9];
  const [width,height] = [w,h].map(n => Math.round(240*n/Math.max(w,h))*16);
  const node = (class_type:string,inputs: Record<string,unknown>) => ({class_type,inputs});
  const result: ApiGraph = {
    "1": node("UNETLoader",{unet_name:"ideogram46_s65_w4g256.safetensors",weight_dtype:"default"}),
    "2": node("CLIPLoader",{clip_name:"ideogram46_s33_textonly_w4a8.safetensors",type:"ideogram4",device:"default"}),
    "3":graph["3"], "9":graph["9"], "10":graph["10"], "11":graph["11"],
    "12":node("BasicGuider",{model:["103",0],conditioning:["59",0]}),
    "13":node("SamplerCustomAdvanced",{...graph["13"].inputs,sigmas:["15",0]}),
    "14":graph["14"],
    "15":node("ManualSigmas",{sigmas:"0.9998766183853149,0.9924649000167847,0.9873474836349487,0.9810269474983215,0.963962197303772,0.9231417775154114,0.8543185591697693,0.7411478757858276,0.5624915361404419,0.30589014291763306,0.0"}),
    "17":node("EmptyFlux2LatentImage",{width:Math.round(width/64)*32,height:Math.round(height/64)*32,batch_size:1}),
    "18":node("SaveImage",{...graph["18"].inputs,images:["107",0]}),
    "59":graph["59"],
    "100":node("ImageScale",{image:["14",0],upscale_method:"lanczos",width,height,crop:"center"}),
    "101":node("VAEEncode",{pixels:["100",0],vae:["3",0]}),
    "103":node("CreativeFieldIdeogramStart",{model:["1",0],profile:"I716-STD"}),
    "104":node("ManualSigmas",{sigmas:"0.30, 0.0"}),
    "105":node("RandomNoise",{noise_seed:graph["11"].inputs.noise_seed}),
    "106":node("SamplerCustomAdvanced",{noise:["105",0],guider:["12",0],sampler:["10",0],sigmas:["104",0],latent_image:["101",0]}),
    "107":node("VAEDecode",{samples:["106",0],vae:["3",0]}),
  };
  if (edit) {
    // Source-aligned edits keep the source aspect, explicit formats use the chosen canvas.
    // Keep the pre-existing visual reader for Magic Prompt, S33 only encodes text.
    delete result["17"];
    result["121"]=node("ResizeImageMaskNode",{...graph["121"].inputs,"resize_type.megapixels":2.074});
    if (graph["7"]) {
      result["202"]=graph["2"];
      result["4"]=node("LoraLoader",{...graph["4"].inputs,clip:["202",0]});
    }
    if (aspect) {
      result["81"]=node("EmptyFlux2LatentImage",{width:Math.round(width/64)*32,height:Math.round(height/64)*32,batch_size:1});
    } else {
      result["100"]=node("ImageScaleToTotalPixels",{image:["14",0],upscale_method:"lanczos",megapixels:8.2944,resolution_steps:16});
    }
    if (graph["127"]) {
      result["127"]=graph["127"];
      result["18"].inputs.images=["127",0];
    }
  }
  // Preserve only dependencies of the real save path (including all connected
  // references, source sharpening and snapback). Never execute the old enlarger.
  const seen=new Set<string>();
  function visit(id:string){
    if(seen.has(id))return;
    seen.add(id);
    const current=result[id] ?? graph[id];
    if(!current) throw new Error("Missing Ideogram input "+id);
    result[id]=current;
    for(const v of Object.values(current.inputs)) if(Array.isArray(v)&&typeof v[0]==="string") visit(v[0]);
  }
  visit("18");
  for(const id of Object.keys(result)) if(!seen.has(id)) delete result[id];
  assertLocalGraphPolicy(result,localWorkflowClasses(manifest.id));
  return result;
}
