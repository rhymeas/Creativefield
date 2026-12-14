import detailTemplate from "../../scripts/detail-pass/segment.api.json";
import type {ApiGraph} from "../workflow/build";
import {h3Frames} from "./timing";
import {REFERENCE_PORTS} from "./reference-ports";
import {COLOUR_HOLD} from "./colour-hold";
import {FINISH_REFINE_SIGMAS, finishSize, scaleFor} from "./finish-size";
export {FINISH_LONG_SIDE, FINISH_REFINE_SIGMAS, HD_LONG_SIDE, finishScale, finishSize, hdFinishScale} from "./finish-size";

/** Variants of the tested HyperFlow reference-to-video graph.
 * The graph is server-owned; this selects one output, it does not accept nodes from a client.
 */
export type HyperflowQuality = "normal" | "upscale" | "hd-upscale" | "detail";

const stages = {
  normal: ["11", "13", "14"],
  upscale: ["finish:up-model", "finish:up", "finish:sigmas", "finish:tiled", "finish:decode", "finish:video", "finish:save"],
  "hd-upscale": ["finish:up-model", "finish:up", "finish:sigmas", "anchor", "guide:tiled", "guide:decode", "guide:video", "guide:save"],
  // "detail" is the upscale finish plus the face detail pass (addDetailPass).
  detail: ["finish:up-model", "finish:up", "finish:sigmas", "finish:tiled", "finish:decode", "finish:video", "finish:save"],
} as const;
const common = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "12", "20"] as const;
const expected: Record<string,string> = {
  "1":"HyperFlowGGUFLoader", "2":"CLIPLoader", "3":"VAELoader", "4":"VAELoader",
  "5":"MiniMaxH3ReferenceToVideo", "6":"HyperFlowSigmas", "7":"KSamplerSelect",
  "8":"RandomNoise", "9":"BasicGuider", "10":"SamplerCustomAdvanced", "11":"VAEDecode",
  "12":"VAEDecodeAudio", "13":"CreateVideo", "14":"SaveVideo", "20":"LoadImage",
  "finish:up-model":"LatentUpscaleModelLoader", "finish:up":"MiniMaxH3LatentUpscaleWithModel",
  "finish:sigmas":"ManualSigmas", "finish:tiled":"DenoMiniMaxH3TiledSampler",
  "finish:decode":"VAEDecode", "finish:video":"CreateVideo", "finish:save":"SaveVideo",
  "anchor":"MiniMaxH3AddGuide", "guide:tiled":"DenoMiniMaxH3TiledSampler",
  "guide:decode":"VAEDecode", "guide:video":"CreateVideo", "guide:save":"SaveVideo",
};

/** Node 7 may be plain Euler or the EasyFix re-noise sampler. The flash create workflows sample natively in two passes
 * (IDEA-2466): node 10a runs the first two sigmas, node 10 (SamplerCustom) the rest; 7s splits the sigmas, 7n is the
 * empty negative. Every reader of node 10 is unchanged. Both passes sample node 7, plain euler, over the ladder's 6
 * steps (native-workflows/video-tiers.json draft.steps/sampler, which the Film Studio reads too): it won the blind A/Bs
 * of 2026-12-06 against SamplerLCM re-noise 0.95 on passes 3+ and against 8 steps. 7l (SamplerLCM) stays in
 * the templates unused. */
const SAMPLER_CLASSES = new Set(["KSamplerSelect", "H3ImageSampler"]);
const PASS_CLASSES = new Set(["SamplerCustomAdvanced", "SamplerCustom"]);
const NATIVE_PASS: Record<string,string> = {"7s":"SplitSigmas", "7n":"ConditioningZeroOut", "7l":"SamplerLCM", "10a":"SamplerCustomAdvanced"};
/** Node 2 reads the prompt: the 32B encoder (CLIPLoader) or, since 2026-11-21, Qwen3-VL-4B with a ClipProj projection. */
const ENCODER_CLASSES = new Set(["CLIPLoader", "ClipProjLoader"]);
/** Node 1 loads the model: the reviewed GGUF loader (Q4) or, for image to video since 2026-11-22, the official
 * HyperFlowLoader with the INT8 convrot weights (same quality as Q4 at the 1024 draft, 18-26 s faster;). */
export const HYPERFLOW_LOADER_CLASSES = new Set(["HyperFlowGGUFLoader", "HyperFlowLoader"]);
const matches = (id:string, actual:string|undefined, wanted:string) => id === "7" ? !!actual && SAMPLER_CLASSES.has(actual) : id === "10" ? !!actual && PASS_CLASSES.has(actual) : id === "2" && wanted === "CLIPLoader" ? !!actual && ENCODER_CLASSES.has(actual) : id === "1" ? !!actual && HYPERFLOW_LOADER_CLASSES.has(actual) : actual === wanted;

/** Tile layout for the one-step refine (DenoMiniMaxH3TiledSampler). Refine time grows faster than tile area, and every
 * overlap is computed twice. Up to ~1.31 MP (max side 1472, covering 864x1472 and 1472x832 Fast HD) fits in a single
 * full-frame pass at ~9.5 GiB peak VRAM (~35-40% faster, zero seam, full-frame RoPE); larger 2K frames split into the
 * fewest tiles of at most 1184x1088 px overlapping 128 px. */
const TILE_OVERLAP = 128;
const MAX_SINGLE_TILE_AREA = 1_310_720;
const MAX_SINGLE_TILE_SIDE = 1472;
const axisTile = (length:number, max:number) => {
  if (length <= max) return length;
  const count = Math.ceil((length - TILE_OVERLAP) / (max - TILE_OVERLAP));
  return 32 * Math.ceil((length + (count - 1) * TILE_OVERLAP) / count / 32);
};
export function finishTiles(width:number, height:number) {
  if (width * height <= MAX_SINGLE_TILE_AREA && Math.max(width, height) <= MAX_SINGLE_TILE_SIDE) {
    return {
      tile_width: width,
      tile_height: height,
      overlap_x: Math.min(TILE_OVERLAP, width - 32),
      overlap_y: Math.min(TILE_OVERLAP, height - 32),
    };
  }
  const portrait = height >= width;
  const tile_width = axisTile(width, portrait ? 1184 : 1088), tile_height = axisTile(height, portrait ? 1088 : 1184);
  // The node wants an overlap below the tile size even when one tile covers the axis.
  return {tile_width, tile_height, overlap_x:Math.min(TILE_OVERLAP, tile_width - 32), overlap_y:Math.min(TILE_OVERLAP, tile_height - 32)};
}

/** The native two-pass nodes, when the template has them (all four or none). */
function nativePassIds(template:ApiGraph):string[] {
  const present = Object.keys(NATIVE_PASS).filter(id => template[id]);
  if (!present.length) return [];
  for (const [id, cls] of Object.entries(NATIVE_PASS)) if (template[id]?.class_type !== cls) throw new Error(`HyperFlow native pass is missing the expected node ${id}`);
  return Object.keys(NATIVE_PASS);
}

/** Select exactly one branch, preserving the tested shared draft, prompt, reference and audio.
 * This does not install or approve the experimental worker's custom nodes.
 */
export function selectHyperflowQuality(template:ApiGraph, quality:HyperflowQuality):ApiGraph {
  if (!Object.hasOwn(stages, quality)) throw new Error("Unknown HyperFlow quality");
  const selected = new Set<string>([...common, ...stages[quality], ...nativePassIds(template)]);
  // Optional, server-owned image loaders belong to the shared reference conditioner.
  for (const id of REFERENCE_PORTS.map((_, index) => `ref:${index + 1}`)) if (template[id]) {
    if (template[id].class_type !== "LoadImage") throw new Error(`Unexpected HyperFlow reference node ${id}`);
    selected.add(id);
  }
  for (const id of selected) {
    if (!matches(id, template[id]?.class_type, expected[id] ?? NATIVE_PASS[id] ?? "LoadImage")) throw new Error(`HyperFlow quality template is missing the expected node ${id}`);
  }
  const graph:ApiGraph = {};
  for (const id of selected) graph[id] = structuredClone(template[id]);
  // Validate graph links after pruning so a broken branch cannot silently queue.
  for (const [id,node] of Object.entries(graph)) for (const value of Object.values(node.inputs)) {
    if (Array.isArray(value) && value.length === 2 && typeof value[0] === "string" && typeof value[1] === "number" && !graph[value[0]]) {
      throw new Error(`HyperFlow quality node ${id} refers to a missing node`);
    }
  }
  return graph;
}

/** Values are supplied only after the server has resolved an uploaded reference. */
export type HyperflowRequest = {
  quality: HyperflowQuality;
  image: string;
  endImage?: string;
  prompt: string;
  seed: number;
  width: number;
  height: number;
  seconds: number;
  /** Hold the start picture's colours (image to video only). */
  holdColour?: boolean;
};

/** Daytime clips drift to teal-green within 3-4 s with every sampler and quant we tried; matching every frame's
 * colour statistics to the start picture (core ColorTransfer, mkl in Lab) holds the grade. Measured 2026-11-22 on two
 * golden-hour trailer clips (runs 100a72df, f24a7c11): no teal at the end, motion unchanged, about 25 s more per clip.
 * Off with an end picture, whose colours may differ from the start on purpose. */
const DECODE_TO_VIDEO: Record<HyperflowQuality,[string,string]> = {normal:["11","13"], upscale:["finish:decode","finish:video"], "hd-upscale":["guide:decode","guide:video"], detail:["finish:decode","finish:video"]};
function holdStartColour(graph:ApiGraph, quality:HyperflowQuality) {
  const [decode, video] = DECODE_TO_VIDEO[quality];
  graph["colour:hold"] = {class_type:"ColorTransfer", inputs:{image_target:[decode,0], image_ref:["20",0], ...COLOUR_HOLD}};   // the one setting, shared with pi-H3 (colour-hold.ts)
  graph[video].inputs.images = ["colour:hold",0];
}

/** Bind a request to the tested workflow; caller must still enforce worker readiness and node policy. */
export function buildHyperflowQuality(template:ApiGraph, request:HyperflowRequest):ApiGraph {
  if (!/^comfyfield-[a-zA-Z0-9_.-]+$/.test(request.image)) throw new Error("Reference image must be resolved by the server");
  if (request.endImage && !/^comfyfield-[a-zA-Z0-9_.-]+$/.test(request.endImage)) throw new Error("End image must be resolved by the server");
  if (typeof request.prompt !== "string" || request.prompt.length > 20000) throw new Error("Invalid prompt");
  if (!Number.isSafeInteger(request.seed) || request.seed < 0) throw new Error("Invalid seed");
  if (![request.width, request.height].every(n => Number.isInteger(n) && n >= 256 && n <= 2048 && n % 32 === 0)) throw new Error("Invalid video dimensions");
  if (!Number.isFinite(request.seconds) || request.seconds < 1 || request.seconds > 15) throw new Error("Invalid video duration");
  const detail = request.quality === "detail";
  const quality:HyperflowQuality = detail ? "upscale" : request.quality;
  const graph = selectHyperflowQuality(template, quality);
  graph["20"].inputs.image = request.image;
  Object.assign(graph["5"].inputs, {prompt:request.prompt, width:request.width, height:request.height, length:h3Frames(request.seconds,24)});
  graph["8"].inputs.noise_seed = request.seed;
  if (request.endImage) {
    graph["end:load"]={class_type:"LoadImage",inputs:{image:request.endImage}};
    const guide=(positive:string,latent:string,image:string,frame_idx:number)=>({class_type:"MiniMaxH3AddGuide",inputs:{positive:[positive,0],latent:[latent,1],vae:["3",0],image:[image,0],frame_idx}});
    graph["combined:first"]=guide("5","5","20",0);
    graph["combined:last"]=guide("combined:first","5","end:load",-1);
    graph["9"].inputs.conditioning=["combined:last",0];
    // Pass 2 (steps 3-6) needs the anchors too. It read the plain conditioning until 2026-12-03, so the end picture
    // shaped only the first two steps and the clip ended elsewhere (end-frame SSIM 0.15; tram platform run,).
    const pass2 = graph["10"]?.inputs.positive;
    if (Array.isArray(pass2) && pass2[0] === "5") graph["10"].inputs.positive=["combined:last",0];
    if (quality !== "normal") {
      // Build new anchors at the upscaled latent resolution, not the draft resolution.
      graph["combined:hd-first"]={class_type:"MiniMaxH3AddGuide",inputs:{positive:["5",0],latent:["finish:up",0],vae:["3",0],image:["20",0],frame_idx:0}};
      graph["combined:hd-last"]={class_type:"MiniMaxH3AddGuide",inputs:{positive:["combined:hd-first",0],latent:["finish:up",0],vae:["3",0],image:["end:load",0],frame_idx:-1}};
      graph[quality==="upscale"?"finish:tiled":"guide:tiled"].inputs.positive=["combined:hd-last",0];
      if(quality==="hd-upscale") delete graph.anchor;
    }
  }
  if (quality !== "normal") {
    // Upscale: the tested ~1.44x finishing scale, and at least FINISH_LONG_SIDE on the long side, so the small 480x832 /
    // 832x480 drafts finish at 864x1472 in about the time a 576x1024 clip takes without upscale (Fast HD).
    // HD upscale: 2K, 2048 px on the long side, about 25 s more than Fast HD on the 4090 (IDEA-2466).
    const size = finishSize(request.width, request.height, scaleFor(quality, request.width, request.height));
    Object.assign(graph["finish:up"].inputs, size);
    if (graph["finish:sigmas"]) graph["finish:sigmas"].inputs.sigmas = FINISH_REFINE_SIGMAS;
    Object.assign(graph[quality === "upscale" ? "finish:tiled" : "guide:tiled"].inputs, {seed:request.seed, ...finishTiles(size.width, size.height)});
  }
  if (request.holdColour && !request.endImage) holdStartColour(graph, quality);
  if (detail) addDetailPass(graph, request.prompt, request.seed);
  return graph;
}

/** Detail pass (, atlas). Faces in a group shot and chest logos are too small in the draft to
 * redraw, so the pass works on them alone:
 * - SAM3 finds faces, logos and text on every 6th frame at half size.
 * - The atlas cuts each area into its own piece, enlarges them ~2.5-3x and packs them into ~1.2 MP.
 * - The start-picture crops are the first frame of that canvas (MiniMaxH3AddGuide), and the canvas is redrawn from
 *   sigma 0.7 in three steps, so logos take their letters from the start picture (run dbg-g1s7, 2026-11-22: CF and
 *   Creative Field lettering readable from 0.5 to 4.3 s; the anchor alone at 0.55 did not fix them).
 * - Paste puts the pieces back with a feathered edge; that is the pass's last step.
 * Since 2026-11-28 (user, after The Last Crossing v9): only pieces up to 4 % of the frame are redrawn (a whole ferry was
 * taken as lettering and replaced visibly), and nothing runs over the whole frame afterwards (the DLSS 5 Enhance and
 * colour transfer of 2026-11-23 softened 1920).
 * Without anything worth enlarging the atlas passes a small dummy canvas and Paste keeps the frames. */
function addDetailPass(graph:ApiGraph, prompt:string, seed:number) {
  const frames = graph["colour:hold"] ? "colour:hold" : "finish:decode";
  Object.assign(graph, detailSegment({frames, reference:"20", model:"1", clip:"2", vae:"3", audio_vae:"4", sampler:"7"}, prompt, seed));
  graph["finish:video"].inputs.images = [String((detailTemplate as {_output?:string})._output ?? "detail:paste"),0];
}

/** The Detail pass nodes from the one shared definition (scripts/detail-pass/segment.api.json, CONVE-2707), which the
 * Film Studio reads too (scripts/h3-editor-cf/cf_detail.py). A link ["$name", 0] points at the caller's node. */
export function detailSegment(bind:Record<string,string>, prompt:string, seed:number):ApiGraph {
  const nodes:ApiGraph = {};
  const fill = (value:unknown):unknown => {
    if (Array.isArray(value) && value.length === 2 && typeof value[0] === "string" && value[0].startsWith("$")) {
      const target = bind[value[0].slice(1)];
      if (!target) throw new Error(`Detail pass needs ${value[0]}`);
      return [target, value[1]];
    }
    if (value === "$seed") return seed;
    if (typeof value === "string" && value.startsWith("$prompt")) return prompt + value.slice("$prompt".length);
    return value;
  };
  for (const [id, node] of Object.entries(detailTemplate as Record<string, unknown>)) {
    if (id.startsWith("_")) continue;
    const {class_type, inputs} = node as {class_type:string; inputs:Record<string,unknown>};
    nodes[id] = {class_type, inputs:Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, fill(v)]))} as ApiGraph[string];
  }
  return nodes;
}

/** First/last-frame finish, derived from the tested two-reference graph. The HD
 * branch reconstructs conditioning at the output size using both resolved images. */
export function buildHyperflowFirstLastFinish(template:ApiGraph, quality:"upscale"|"hd-upscale"):ApiGraph {
  if (quality !== "upscale" && quality !== "hd-upscale") throw new Error("Unknown first/last finish");
  const commonIds=["1","2","3","4","5","6","7","8","9","10","12","20","21","finish:up-model","finish:up","finish:sigmas"];
  const branch=quality==="upscale"?["finish:tiled","finish:decode","finish:video","finish:save"]:["high-conditioning","guide:tiled","guide:decode","guide:video","guide:save"];
  const classes:Record<string,string>={...expected,"5":"MiniMaxH3ImageToVideo","21":"LoadImage","high-conditioning":"MiniMaxH3ImageToVideo"};
  const graph:ApiGraph={};
  for(const id of nativePassIds(template))graph[id]=structuredClone(template[id]);
  for(const id of [...commonIds,...branch]){
    if(!matches(id,template[id]?.class_type,classes[id]))throw new Error(`HyperFlow first/last finish is missing the expected node ${id}`);
    graph[id]=structuredClone(template[id]);
  }
  const width=Number(graph["5"].inputs.width),height=Number(graph["5"].inputs.height);
  const {width:outputWidth,height:outputHeight}=finishSize(width,height,scaleFor(quality,width,height));
  Object.assign(graph["finish:up"].inputs,{width:outputWidth,height:outputHeight});
  if(graph["finish:sigmas"])graph["finish:sigmas"].inputs.sigmas=FINISH_REFINE_SIGMAS;
  const tiled=graph[quality==="upscale"?"finish:tiled":"guide:tiled"];
  Object.assign(tiled.inputs,{seed:graph["8"].inputs.noise_seed,...finishTiles(outputWidth,outputHeight)});
  if(quality==="hd-upscale")graph["high-conditioning"].inputs={...graph["5"].inputs,width:outputWidth,height:outputHeight};
  for(const [id,node] of Object.entries(graph))for(const value of Object.values(node.inputs)){
    if(Array.isArray(value)&&value.length===2&&typeof value[0]==="string"&&typeof value[1]==="number"&&!graph[value[0]])throw new Error(`HyperFlow first/last node ${id} refers to a missing node`);
  }
  return graph;
}

/** Text-only finishing uses the tested FL2VA draft, without inventing a reference image. */
export function selectHyperflowTextFinish(template:ApiGraph, quality:HyperflowQuality):ApiGraph {
  if(quality!=="normal"&&quality!=="upscale"&&quality!=="hd-upscale")throw new Error("Unknown HyperFlow text finish");
  const commonIds=["1","2","3","4","5","6","7","8","9","10","12"];
  const branch=quality==="normal"?["11","13","14"]:["finish:up-model","finish:up","finish:sigmas","finish:tiled","finish:decode","finish:video","finish:save"];
  const classes:Record<string,string>={...expected,"5":"MiniMaxH3ImageToVideo"};
  const graph:ApiGraph={};
  for(const id of nativePassIds(template))graph[id]=structuredClone(template[id]);
  for(const id of [...commonIds,...branch]){
    if(!matches(id,template[id]?.class_type,classes[id]))throw new Error(`HyperFlow text finish is missing the expected node ${id}`);
    graph[id]=structuredClone(template[id]);
  }
  if(quality!=="normal"){
    const width=Number(graph["5"].inputs.width),height=Number(graph["5"].inputs.height);
    // Text has no original HD image to guide the refinement: the same Deno pass, at the ladder's size for the Finish.
    const size=finishSize(width,height,scaleFor(quality,width,height));
    Object.assign(graph["finish:up"].inputs,size);
    if(graph["finish:sigmas"])graph["finish:sigmas"].inputs.sigmas=FINISH_REFINE_SIGMAS;
    Object.assign(graph["finish:tiled"].inputs,{seed:graph["8"].inputs.noise_seed,...finishTiles(size.width,size.height)});
  }
  for(const [id,node] of Object.entries(graph))for(const value of Object.values(node.inputs)){
    if(Array.isArray(value)&&value.length===2&&typeof value[0]==="string"&&typeof value[1]==="number"&&!graph[value[0]])throw new Error(`HyperFlow text node ${id} refers to a missing node`);
  }
  return graph;
}
