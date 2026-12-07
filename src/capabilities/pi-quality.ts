/* pi-H3's rungs on the one video ladder (native-workflows/video-tiers.json, step 5).
   Draft: pi's own four-step draw. 2K ("hd-upscale"): the draft's latent enlarged by the H3 latent upscaler to the ladder's
   2K size and drawn again by pi itself over the ladder's redraw sigmas, then decoded by pi's DWD decoder. 4K is that 2K
   drawing upscaled by the ladder's upscale step after the run (video-tiers.ts), like every other workflow.
   Chosen in a test on 2026-12-06 (Maya pier, seed 424242, 3 s): pi redrawing the whole frame in one pass gave real 2K
   detail in hair, eyes and Kip (redraw ~100 s); a tiled redraw (DenoMiniMaxH3TiledSampler + VAE decode, as HyperFlow)
   looked like the draft enlarged, because only pi's own sampling run can feed its DWD decoder; a straight 2K pi draw
   changed the framing and Kip, so it was not the draft drawn again. pi redraws over its own, lighter sigmas from the
   ladder (redraw.engines["pi-h3"]): the shared ones painted raindrops onto a face on the tram motif.
*/
import type {ApiGraph} from "../workflow/build";
import {finishSize, hdFinishScale, redrawSigmasFor} from "./finish-size";

export type PiQuality = "normal" | "hd-upscale";
const UPSCALER = "minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors";

/** The pi graph's nodes the redraw reads: the draft conditioning (6), the model (19), the sampler (7), the draft run (11),
 *  its sound (13) and the video it makes (14). */
const NEEDS: Record<string, string> = {"6": "MiniMaxH3ImageToVideo", "7": "KSamplerSelect", "10": "RandomNoise", "11": "SamplerCustomAdvanced", "13": "VAEDecodeAudio", "14": "CreateVideo", "19": "MiniMaxH3SigmaShift"};

/** The start picture cut to the video's shape, centred, before pi reads it. pi's MiniMaxH3ImageToVideo stretches its
 *  first frame onto the canvas (only the last frame is cover-cropped), so a portrait picture in a landscape video came
 *  out squeezed ( step 6, 2026-12-06). HyperFlow's reference node crops the same way; every surface (Create
 *  Video, chat, canvas, storyboard) gets it here. */
export function fitPiStart(graph: ApiGraph): ApiGraph {
  const anchor = graph["6"];
  if (anchor?.class_type !== "MiniMaxH3ImageToVideo" || graph["30"]?.class_type !== "LoadImage") throw new Error("pi-H3 template is missing its start picture");
  graph["fit:start"] = {class_type: "ImageScale", inputs: {image: ["30", 0], upscale_method: "lanczos", width: anchor.inputs.width, height: anchor.inputs.height, crop: "center"}};
  anchor.inputs.first_frame = ["fit:start", 0];
  return graph;
}

export function buildPiQuality(graph: ApiGraph, quality: PiQuality): ApiGraph {
  delete graph["ui:quality"];
  if (quality === "normal") return graph;
  if (quality !== "hd-upscale") throw new Error("Unknown pi-H3 quality");
  for (const [id, cls] of Object.entries(NEEDS)) if (graph[id]?.class_type !== cls) throw new Error(`pi-H3 quality template is missing the expected node ${id}`);
  const draft = graph["6"].inputs, size = finishSize(Number(draft.width), Number(draft.height), hdFinishScale(Number(draft.width), Number(draft.height)));
  graph["redraw:up-model"] = {class_type: "LatentUpscaleModelLoader", inputs: {model_name: UPSCALER}};
  graph["redraw:up"] = {class_type: "MiniMaxH3LatentUpscaleWithModel", inputs: {model: ["redraw:up-model", 0], samples: ["11", 0], ...size}};
  // The start (and end) picture conditioning at 2K: the draft's own carries the draft's latent shape.
  graph["redraw:cond"] = {class_type: "MiniMaxH3ImageToVideo", inputs: {...structuredClone(draft), ...size}};
  graph["redraw:sigmas"] = {class_type: "ManualSigmas", inputs: {sigmas: redrawSigmasFor("pi-h3")}};
  graph["redraw:noise"] = {class_type: "RandomNoise", inputs: {noise_seed: Number(graph["10"].inputs.noise_seed) + 1}};
  graph["redraw:guider"] = {class_type: "BasicGuider", inputs: {model: ["19", 0], conditioning: ["redraw:cond", 0]}};
  graph["redraw:draw"] = {class_type: "SamplerCustomAdvanced", inputs: {noise: ["redraw:noise", 0], guider: ["redraw:guider", 0], sampler: ["7", 0], sigmas: ["redraw:sigmas", 0], latent_image: ["redraw:up", 0]}};
  graph["redraw:decode"] = {class_type: "DWD Decode", inputs: {samples: ["redraw:draw", 0]}};
  graph["14"].inputs.images = ["redraw:decode", 0];   // the draft's sound stays (13)
  delete graph["12"];   // the draft's own pixels are not saved
  return graph;
}
