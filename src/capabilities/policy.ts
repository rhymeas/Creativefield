import type { ApiGraph } from "../workflow/build";
import type { RouteDefinition } from "./types";
import { STYLE_KEY } from "./style-lora";
import { HOLD_FILE } from "./kept-draft";
import { TEMPLATE_CORE_CLASSES } from "./template-core-classes";

// This is a reviewed-template policy, not a network sandbox. Audit custom node code
// and use OS/network isolation before claiming a route has no network access.
export const APPROVED_PROVIDERS = new Set(["comfy-local", "comfy-cloud", "comfy-partner", "comfy-router", "bfl", "byteplus", "wan", "kling", "minimax", "ltx", "google-veo", "beeble", "bria", "dreamina"]);
export const APPROVED_LOCAL_CLASSES = new Set([
  // ComfyUI core comfy_extras/nodes_audio.py: allocates a silent audio tensor only.
  "EmptyAudio",
  // ComfyUI core nodes_compositing.py: splits a tensor into RGB and alpha only.
  "SplitImageWithAlpha",
  // Official Wan/VACE/SCAIL2/Animate2/Dancer/InfiniteTalk/Fun/S2V/HuMo/ATI/WanMove templates (comfyui_workflow_templates_json): ComfyUI core only
  // (nodes.py, comfy_extras nodes_wan, nodes_wandancer, nodes_wanmove, nodes_loop, nodes_toolkit, nodes_string, ...). Source reviewed 2026-10-29: no network,
  // process or eval access. Painter and RecordAudio only read the input folder. StartLoop/EndLoop run the iteration count the template sets.
  "AudioConcat", "ColorTransfer", "CreateList", "CustomCombo", "EmptyHunyuanLatentVideo", "EndLoop", "GenerateTracks", "GetItemFromList",
  "ImagePadForOutpaint", "ImageStitch", "LatentConcat", "LatentCut", "LatentCutToBatch", "LoraLoader", "Painter", "RebatchImages", "RecordAudio",
  "RegexExtract", "RepeatImageBatch", "SaveAnimatedWEBP", "SkipLayerGuidanceDiTSimple", "SolidMask", "StartLoop", "StringConcatenate",
  "StringReplace", "Wan22FunControlToVideo", "WanDancerEncodeAudio", "WanDancerPadKeyframesList", "WanDancerVideo", "WanFunInpaintToVideo",
  "WanHuMoImageToVideo", "WanMoveConcatTrack", "WanMoveTrackToVideo", "WanMoveTracksFromCoords", "WanMoveVisualizeTracks", "WanSoundImageToVideo",
  "WanSoundImageToVideoExtend", "WanTrackToVideo",
  // Core SD3 latent used by the pinned official Z-Image Turbo graph (reviewed 2026-10-28).
  "EmptySD3LatentImage",
  // Hunyuan3D 2.1 image-to-mesh, all ComfyUI core nodes (reviewed 2026-10-23).
  // Local speech: SaveAudio is core; FL_ChatterboxTTS is the ComfyUI_Fill-ChatterBox pack (MIT, reviewed 2026-10-24, commit f7d7a16).
  "FL_ChatterboxTTS", "SaveAudio",
  // SCAIL-2 character replacement: core comfy_extras nodes from the official template (reviewed 2026-10-24).
  "SCAIL2ColoredMask", "WanSCAILToVideo",
  // Two people in one SCAIL-2 pass: core EmptyImage paints the second identity's mask in the next
  // palette colour and core ImageBatch stacks the two reference views (reviewed 2026-10-26).
  "EmptyImage", "ImageBatch",
  // TRELLIS.2 image-to-3D with PBR textures, all ComfyUI core (comfy_extras) nodes (reviewed 2026-10-24).
  "ApplyTextureToMesh", "BakeAmbientOcclusion", "BakeNormalMapFromMesh", "BakeTextureFromVoxel", "CFGOverride", "DecimateMesh", "EmptyTrellis2LatentStructure", "GetMeshInfo", "ImageCropToMask", "LoadBackgroundRemovalModel", "MaskPreview", "MeshSmoothNormals", "MeshToFile3D", "PreviewImage", "RemeshMesh", "RemoveBackground", "RescaleCFG", "Trellis2Conditioning", "Trellis2ShapeStage", "Trellis2TextureStage", "Trellis2UpsampleStage", "UnwrapMesh", "VaeDecodeShapeTrellis", "VaeDecodeStructureTrellis2", "VaeDecodeTextureTrellis",
  "EmptyLatentHunyuan3Dv2", "Hunyuan3Dv2Conditioning", "ImageOnlyCheckpointLoader", "ModelSamplingAuraFlow", "SaveGLB", "VAEDecodeHunyuan3D", "VoxelToMesh",
  "BasicScheduler", "BatchImagesNode", "CLIPLoader", "CLIPTextEncode", "CLIPVisionEncode", "CLIPVisionLoader",
  "ComfyMathExpression", "ComfySwitchNode", "ContextWindowsManual", "CreateVideo", "GetImageSize", "GetVideoComponents",
  "ImageBlend", "ImageFromBatch", "ImageScale", "ImageScaleBy", "ImageUpscaleWithModel", "KSampler", "KSamplerAdvanced", "KSamplerSelect",
  "LoadImage", "LoadVideo", "LoraLoaderModelOnly", "ModelSamplingSD3", "PrimitiveBoolean", "PrimitiveFloat", "PrimitiveInt",
  "PrimitiveStringMultiline", "ResizeImageMaskNode", "SamplerCustom", "SaveVideo", "TrimVideoLatent", "UNETLoader",
  "UpscaleModelLoader", "VAEDecode", "VAELoader", "Wan22ImageToVideoLatent", "WanAnimate2Cache", "WanAnimate2ToVideo",
  "WanFirstLastFrameToVideo", "WanImageToVideo",
  "WanCameraEmbedding", "WanCameraImageToVideo",
  "WanVaceToVideo", "ImageToMask", "GrowMask", "InvertMask", "MaskToImage", "ImageCompositeMasked",
  // Core tensor-only threshold, pinned to1 in the reviewed VACE context graph.
  "ThresholdMask",
  // FIN-03 VACE structural restyle (Canny graph-execution MVP plus experimental preprocessed-depth).
  "Canny",
  // Qwen Image 2.1 local packs only (exact curated graphs; see native-workflows/qwen-image-21-t2i).
  "EmptyLatentImage", "QwenImage21Cache", "ResolutionSelector", "SaveImage", "SaveImageAdvanced", "TextEncodeQwenImage21",
  // MiniMax H3 Image local pack (native-workflows/minimax-h3-image-t2i). MiniMaxH3ImageConditioning is ComfyUI core
  // comfy_extras/nodes_minimax_h3.py: text conditioning and a zero latent only (source read 2026-11-10: no network, file,
  // process or eval access). UnetLoaderGGUF is the reviewed gguf_reviewed loader (torch/gguf only, same review pass).
  "MiniMaxH3ImageConditioning", "UnetLoaderGGUF",
  // H3 Image EasyFix (PedroMarinhoDev/ComfyUI-H3-Image-EasyFix a73c535, Apache-2.0, installed as h3_image_easyfix_reviewed;
  // source read 2026-11-20: sampler math and a model patch only, loads its own safetensors table, no network, process or eval).
  "H3ImageSampler", "H3ImageSteering",
  // ComfyUI core samplers for the native-node EasyFix method (comfy_extras/nodes_advanced_samplers, nodes_custom_sampler).
  "SamplerLCM", "SplitSigmas",
  // FIN-01/02 experimental SD 2.1 inpaint pack.
  "CheckpointLoaderSimple", "VAEEncodeForInpaint",
  "DownloadAndLoadSAM2Model", "Sam2Segmentation",
  // Flux 2 Klein 4B local pack only (native-workflows/flux2-klein-t2i).
  "CFGGuider", "EmptyFlux2LatentImage", "Flux2Scheduler", "RandomNoise", "SamplerCustomAdvanced",
  // Flux 2 Klein image edit local pack only (native-workflows/flux2-klein-edit).
  "VAEEncode", "ConditioningZeroOut", "ReferenceLatent", "ImageScaleToTotalPixels", "ResizeAndPadImage",
  // Reviewed local-only preservation graph. Upstream source stays external;
  // these nodes process tensors/text and do not expose arbitrary API execution.
  "InpaintCrop", "InpaintStitch", "KleinEditComposite", "PreviewAny",
  // Reviewed ComfyUI core tensor-only SDPose extraction/drawing; local checkpoint required.
  "SDPoseKeypointExtractor", "SDPoseDrawKeypoints",
  // FILM frame interpolation local pack only (native-workflows/film-frame-interpolation).
  "FrameInterpolationModelLoader", "FrameInterpolate",
  // NVIDIA VFX RTX local packs (native-workflows/nvidia-vfx-upscale, nvidia-vfx-frame-gen).
  "RTXVideoSuperResolution", "RTXVideoFrameGeneration",
  // RelayVSR one-step video upscale local pack only (native-workflows/relayvsr-video-upscale, Apache-2.0 weights):
  // ComfyUI core comfy_extras/nodes_wan.py tensor-only conditioning & Flash VAE decoder.
  "RelayVSRConditioning", "VSRDecode",
  // SAM 3.1 text-prompted segmentation packs only (native-workflows/sam3-image-segment,
  // native-workflows/sam31-video-mask).
  "SAM3_Detect", "SAM3_VideoTrack", "SAM3_TrackToMask",
  // Imported community utility graphs (workingprototype/Fuobe, MIT): ComfyUI core comfy_extras nodes, tensor-only.
  // Source of nodes_compositing, nodes_moge and ResizeImagesByLongerEdge (nodes_dataset) read for network, process and
  // eval access on ComfyUI 0.37.0 (73c9bad) on 2026-10-30: none. ResizeImagesByLongerEdge is deprecated upstream.
  // Same review for nodes_video (ConcatenateVideo, Video Slice, SaveWEBM: PyAV and the output folder only) and ImageCrop.
  "ConcatenateVideo", "ImageCrop", "SaveWEBM", "Video Slice", "JoinImageWithAlpha", "LoadMoGeModel", "MoGeInference", "MoGePointMapToMesh", "MoGeRender", "ResizeImagesByLongerEdge",
  // OpenJutsu character swap (Comfy-Org/comfy-openjutsu graph): MiniMax H3 core nodes of ComfyUI 0.43 (nodes_minimax_h3,
  // nodes_model_advanced, nodes_multigpu) and Akatz Labs h3_character_swap at 0670e4f with Comfy's patch. Source read
  // 2026-10-31: no network access; subprocess only fixed ffmpeg/ffprobe argument lists into ComfyUI folders; numpy loads
  // with allow_pickle=False. Runs on the separate ComfyUI 0.43 worker, never the 0.37 one.
  "MiniMaxH3SigmaShift", "ModelAttentionBackend", "SelectCLIPDevice", "SAM3_VideoTrack", "H3CharacterSwapPrepareVideo", "H3CharacterSwapSelectSubject",
  "H3CharacterSwapRecoverMasks", "H3CharacterSwapExpandMask", "H3CharacterSwapModels", "H3CharacterSwapSettings", "H3CharacterSwapShot",
  "H3CharacterSwapWindowPlan", "H3CharacterSwapController", "H3CharacterSwapAssemble",
  // MiniMax H3 video (Kablex/ComfyUI-Ref2VA-VSA, Apache-2.0): core H3 reference-to-video, BasicGuider and VAEDecodeAudio, plus the
  // Ref2VAVSAGatePatch node (read 2026-10-31: torch and comfy-kitchen only, gate file via ComfyUI's safe loader).
  "MiniMaxH3ReferenceToVideo", "BasicGuider", "VAEDecodeAudio", "Ref2VAVSAGatePatch",
  // ComfyUI core 0.43 nodes of the official FLUX 3 Klein workflows (comfy_extras: bounding boxes, flux, string, edit_model; nodes.py).
  "CreateBoundingBoxes", "Flux3LayoutPrompt", "StringTrim", "StringContains", "ModelSamplingFlux", "StringFormat", "ReferenceMultiLatent", "RepeatLatentBatch",
  // ComfyUI core 0.43 Fibo 2.0 text encoder (comfy_extras/nodes_fibo2.py) of the official Fibo 2.0 edit template.
  "TextEncodeFibo2",
  // Core nodes_ming.py uses the loaded vision encoder and VAE on supplied images only.
  "TextEncodeMingImageEdit",
  // ComfyUI core 0.48.0 Ideogram 4.6 nodes (comfy_extras/nodes_ideogram4.py at 96489a7, read 2026-12-09: torch, kornia,
  // scipy, PIL in memory and the loaded text encoder's own generate only; no network, file, process or eval access).
  // Ideogram 4.6 trial packs (native-workflows/ideogram46-create, ideogram46-edit); the snapback also closes Fibo 2.0 edits (fibo2-edit).
  "Ideogram4Scheduler", "Ideogram46MagicPrompt", "Ideogram46Snapback",
  // ComfyUI core nodes of the MiniMax H3 latent upscaler (PR 17412, comfy_extras/nodes_minimax_h3.py, nodes_hunyuan.py) and manual sigmas.
  "LatentUpscaleModelLoader", "MiniMaxH3LatentUpscaleWithModel", "ManualSigmas",
  // ComfyUI core 0.43 nodes of the official MiniMax H3 t2v/i2v and SeedVR2 video templates (comfy_extras/nodes_minimax_h3.py, nodes_seedvr.py; nodes.py).
  "MiniMaxH3ImageToVideo", "VAEEncodeTiled", "VAEDecodeTiled", "SeedVR2Preprocess", "SeedVR2PostProcessing", "SeedVR2Conditioning", "SeedVR2TemporalChunk", "SeedVR2TemporalMerge",
  // Native ComfyUI P-H3 image conditioning and the model-only LoRA loader.
  "PH3ImageConditioning", "LoraLoaderBypassModelOnly",
  // nicolab28/ComfyUI-ClipProj (MIT), read in full at commit c01ba8f on 2026-11-21: torch and ComfyUI only, no network or
  // subprocess; pins or streams the small Qwen3-VL encoder and projects it to the MiniMax H3 32B conditioning space.
  "ClipProjLoader",
  // D3voz/openjutsu object swap (h3-object-swap). Partial review 2026-10-31: comfyui-h3-oneclick-swap, PromptBuilder, KJNodes, VHS read;
  // ComfyUI-MiniMaxH3-Context-Loop (108k lines, exec patches, optional cloud LLM code unused by this graph) not fully read; the user accepted that on 2026-10-31.
  "ImageScaleToMaxDimension", "TextGenerate", "VHS_LoadVideo", "H3ObjectSwapPlan", "MiniMaxH3GenerationProfile", "MiniMaxH3ChainPlanModern",
  "MiniMaxH3SourceTimeline", "MiniMaxH3ChainLoopStart", "MiniMaxH3ChainCurrent", "H3SourceSlice", "H3PeopleMask", "H3GreyMannequins", "GrowMaskWithBlur",
  "H3ClipShots", "H3FillShots", "MiniMaxH3ContexMaskGridPreview", "MiniMaxH3FantasticVideoEditLatent", "MiniMaxH3ContexMaskedTarget", "MiniMaxH3ChainContext",
  "MiniMaxH3LoopTrim", "MiniMaxH3ChainSegmentSave", "MiniMaxH3ChainReview", "MiniMaxH3ChainLoopEnd", "MiniMaxH3ChainAssemble",
  // Core audio/mask operations and the VideoHelperSuite frame selector.
  "AudioAdjustVolume", "MaskComposite", "VHS_SelectEveryNthImage",
  // Local single-speaker audio-driven animation; canonical bounded WAV inputs.
  "LoadAudio", "TrimAudioDuration", "AudioEncoderLoader", "AudioEncoderEncode", "ModelPatchLoader", "WanInfiniteTalkToVideo",
]);
for (const name of TEMPLATE_CORE_CLASSES) APPROVED_LOCAL_CLASSES.add(name);
const banned = /higgs[\W_]*field|genjutsu|pryx/i;
export function forbiddenProvider(value: string): boolean { return banned.test(value); }
/* User direction (2026-11-05): online, Comfy Router may offer every good provider it carries; the local
   version stays with the reviewed best. So a Router route's upstream provider is checked only against the
   banned list; every other route and the provider itself still need APPROVED_PROVIDERS. */
export function assertIndependentProvider(provider: string, upstream: string[] = []): void {
  for (const id of [provider, ...upstream]) {
    const throughRouter = provider === "comfy-router" && id !== provider && /^[a-z0-9][a-z0-9_-]*$/.test(id);
    if (forbiddenProvider(id) || !(APPROVED_PROVIDERS.has(id) || throughRouter)) throw new Error(`Execution provider is not approved: ${id}`);
  }
}
export function assertWorkerUrl(value: string): URL {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || forbiddenProvider(url.hostname)) {
    throw new Error("Worker must use an approved HTTP(S) origin without credentials, query or fragment");
  }
  if (url.pathname !== "/") throw new Error("Worker URL must be an origin");
  return url;
}
export function assertRoutePolicy(route: RouteDefinition): void {
  assertIndependentProvider(route.provider, route.upstreamProviders);
  if (route.execution === "local_comfy" && (route.provider !== "comfy-local" || route.upstreamProviders.length || route.endpointOrigin)) {
    throw new Error("Local routes cannot declare hosted execution");
  }
  /* A cloud route runs the same pack graph on Comfy Cloud: one provider, no upstream resale. */
  if (route.execution === "comfy_cloud" && (route.provider !== "comfy-cloud" || route.upstreamProviders.length)) {
    throw new Error("Cloud routes belong to Comfy Cloud only");
  }
  if (route.endpointOrigin) {
    const url = assertWorkerUrl(route.endpointOrigin);
    if (forbiddenProvider(url.hostname)) throw new Error("Forbidden execution endpoint");
  }
}
const OPENJUTSU_ADVANCED_CLASSES = new Set(["H3AdvancedSwapPlan", "H3TrackCrops", "H3TrackRoles", "H3RoleMask"]);
// Only the individually reviewed sampler and HyperFlow loader used by the pinned local template.
const HYPERFLOW_CORE_CLASSES = new Set(["HyperFlowGGUFLoader", "HyperFlowSigmas"]);
const HYPERFLOW_REFRAME_CLASSES = new Set([...HYPERFLOW_CORE_CLASSES, "CreativeFieldHyperFlowReframe"]);
// The local positional resolver reads packed SAM masks and role JSON. It uses no filesystem, subprocess or network access.
const OPENJUTSU_ADVANCED_FLASH_CLASSES = new Set([...OPENJUTSU_ADVANCED_CLASSES, ...HYPERFLOW_CORE_CLASSES, "CreativeFieldOpenJutsuResolveRoles"]);
const OPENJUTSU_FLASH_CLASSES = new Set([...HYPERFLOW_CORE_CLASSES, "HyperFlowH3CharacterSwapSettings"]);
// HyperFlowLoader: only the official loader, registered alone from Video-Rebirth/ComfyUI-HyperFlow-Flash @ 356649c, for INT8 weights.
// CreativeFieldDetailBox/Paste and CreativeFieldDetailAtlas/AtlasPaste: our detail pass pack (scripts/detail-pass), torch only.
// RH_DLSS5Enhance: ComfyUI-RH-DLSS5 @ 71ab106, MIT, native parts rebuilt from source; NVIDIA runtime files supplied locally.
// BlockSparseAttention: ComfyUI core comfy_extras/nodes_sparse_attention.py (source read 2026-12-03: torch attention patch
// only, no network, file, process or eval access); added by the manifest speedContract (sparse-attention.ts).
// H3SaveHold (comfyui-h3-editor nodes.py/holds.py, already run by the Film Studio) and H3HoldLatent (our patch,
// scripts/h3-editor-cf/cf_fromdraft.py): safetensors write/read inside ComfyUI's output folder only, realpath-checked,
// no network, process or pickle; the graph may name only HOLD_FILE paths (kept-draft.ts,).
const HYPERFLOW_QUALITY_CLASSES = new Set([...HYPERFLOW_CORE_CLASSES, "HyperFlowLoader", "BlockSparseAttention", "DenoMiniMaxH3TiledSampler", "MiniMaxH3AddGuide", "MiniMaxH3MotionContext", "MiniMaxH3MotionContextTrim", "CreativeFieldDetailBox", "CreativeFieldDetailPaste", "CreativeFieldDetailAtlas", "CreativeFieldDetailAtlasPaste", "RH_DLSS5Enhance", "H3SaveHold", "H3HoldLatent"]);
const HYPERFLOW_WORKFLOWS = new Set([
  "h3-effects-hyperflow",
  "hyperflow-h3-flash-i2v",
  "hyperflow-h3-flash-t2v",
  "hyperflow-h3-flash-t2v-deno",
  "hyperflow-h3-flash-flf2v",
  "hyperflow-h3-flash-flf2v-deno",
  "hyperflow-h3-video-extend",
]);

/** ComfyUI core LoRA training (comfy_extras/nodes_train.py), reviewed 2026-12-01 for the authored Style LoRA graph
 *  only: it trains on the run's own pictures and writes the LoRA under loras/creativefield or, for a saved
 *  style, output/loras/creativefield-style-<key> (the key passes STYLE_KEY in style-lora.ts; no free text reaches the
 *  path). Allowed for that workflow, not globally. */
const TRAINING_CLASSES = new Set(["MakeTrainingDataset", "TrainLoraNode", "SaveLoRA", "LoraModelLoader"]);
/** CreativeField Part Grid (scripts/part-grid, reviewed 2026-12-01): torch on ComfyUI core's SAM 3 model, no files or network. */
const PART_GRID_CLASSES = new Set(["CreativeFieldPartGrid"]);
/** A run's graph edited by hand (server/edited-run.ts) may not touch these: training and saving a LoRA keep exactly the
 *  inputs the app compiled, and no new ones are added, so an edit cannot train other files or overwrite another
 *  saved style's LoRA (security review 2026-12-01). */
export const EDIT_FROZEN_CLASSES: ReadonlySet<string> = TRAINING_CLASSES;
export function assertFrozenNodesKept(original: ApiGraph, edited: ApiGraph): void {
  /* Each frozen node and everything feeding it (its upstream closure, followed through its links) must be exactly as
     compiled: otherwise an edit could keep SaveLoRA's key and change the pictures, captions or settings it trains on. */
  const same = (a: ApiGraph[string], b: ApiGraph[string]) => a.class_type === b.class_type && JSON.stringify(a.inputs, Object.keys(a.inputs).sort()) === JSON.stringify(b.inputs, Object.keys(b.inputs).sort());
  const seen = new Set<string>(), stack = Object.keys(edited).filter(id => EDIT_FROZEN_CLASSES.has(edited[id].class_type));
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = edited[id], before = original[id];
    if (!node || !before || !same(before, node)) throw new Error(`Keep ${id} (${node?.class_type ?? before?.class_type ?? "node"}) as the app made it.`);
    for (const value of Object.values(node.inputs)) if (Array.isArray(value) && typeof value[0] === "string") stack.push(value[0]);
  }
}
/** Where SaveLoRA may write: the shared default or one saved style's own key (styleLoraPrefix in style-lora.ts). */
const LORA_PREFIX = new RegExp(`^loras/creativefield(?:/style|-style-${STYLE_KEY.source.slice(1, -1)})$`);
/** Lakonik/ComfyUI-piFlow (Apache-2.0, Hansheng Chen) at f259c78, all 30 Python files searched 2026-12-03: torch and
 *  ComfyUI only, adapters read through folder_paths, no network, process, eval or pickle loading. pi-H3 text to video only. */
const PI_H3_CLASSES = new Set(["Load LakonLab Adapter", "pi-Flow Scheduler", "DWD Decode", "MiniMaxH3SigmaShift"]);
/** phazei/ComfyUI-HunyuanVideo-Foley (commit afd2960b, Tencent Hunyuan Community License, reviewed 2026-12-07):
 *  PyTorch/Diffusers audio foley nodes; local_files_only HuggingFace cache first, no subprocess/eval in nodes.py. */
const HUNYUAN_FOLEY_CLASSES = new Set(["HunyuanModelLoader", "HunyuanDependenciesLoader", "HunyuanFoleySampler"]);
/** CreativeField Remove (scripts/lama-remove, this repository, reviewed 2026-12-10) for the remove-lama pack only: loads
 *  ControlNetLama.pth from models/inpaint with safe_load (plain tensors) into spandrel's LaMa and fills a mask on the
 *  graphics card; no network, process or eval. */
const LAMA_REMOVE_CLASSES = new Set(["CreativeFieldRemove"]);
/** CreativeField Slim for Ideogram 4.6 (scripts/ideogram-slim, this repository, 2026-12-11,): CreativeFieldIdeogramSlimModel
 *  re-stores Ideogram's int8 picture network with 3-bit weights and CreativeFieldIdeogramSlimTextEncoder (2026-12-12; old id
 *  CreativeFieldIdeogramLightText, kept for saved graphs) its int8
 *  text model with 4-bit weights, both through ComfyUI's own comfy_kitchen into the same model folder once, then loads them
 *  with comfy.sd. CreativeFieldIdeogramSlimText (the older small reader: a Qwen3 from models/ideogram_slim through
 *  transformers, safetensors, no remote code) hooks llm_cond_proj only during each model call. No network, process or eval. */
const IDEOGRAM_SLIM_CLASSES = new Set(["CreativeFieldMOSSFETV2", "CreativeFieldIdeogramStart", "CreativeFieldIdeogramSlimText", "CreativeFieldIdeogramSlimModel", "CreativeFieldIdeogramSlimTextEncoder",
  "CreativeFieldIdeogramLightText"]);
/** CreativeField Slim for MiniMax H3 Image (same pack, 2026-12-12, LATER-3744): CreativeFieldSlimH3Image re-stores the official
 *  int8 picture network with 4-bit weights through comfy_kitchen into the same model folder once, then loads it with comfy.sd. */
const H3_SLIM_IMAGE_CLASSES = new Set(["CreativeFieldSlimH3Image"]);
/** MiniMax H3 Image Lite (same pack, 2026-12-13,): CreativeFieldSlimH3Text runs a trained Qwen3-VL-4B reader (local
 *  files in models/h3_reader through transformers and bitsandbytes, safetensors, no remote code) in place of the 32B text model and
 *  hands its rows to the picture network as the conditioning. No network, process or eval. */
const H3_LITE_CLASSES = new Set(["CreativeFieldSlimH3Text"]);
/** pi-H3 text to video Lite (2026-12-13): pi-H3 conditioned by the same trained reader, so the 32B text model never loads; the
 *  empty video + sound latent comes from ComfyUI core EmptyMiniMaxH3LatentAV (comfy_extras/nodes_minimax_h3.py), which needs no
 *  text model. Words only. */
const PI_H3_LITE_CLASSES = new Set([...PI_H3_CLASSES, ...H3_LITE_CLASSES, "EmptyMiniMaxH3LatentAV"]);
/** CreativeField Slim for Fibo 2.0 (same pack, 2026-12-12,): CreativeFieldSlimFibo2 and CreativeFieldSlimFiboText
 *  re-store the int8 picture network and Qwen3-VL-4B text model with 4-bit weights through comfy_kitchen into the same
 *  model folders once, then load them with comfy.sd. The Qwen3-VL-8B prompt writer stays on CLIPLoader (int8). */
const FIBO_SLIM_CLASSES = new Set(["CreativeFieldMOSSFETV2", "CreativeFieldSlimFibo2", "CreativeFieldSlimFiboText"]);
const AUTHORED_WORKFLOW_CLASSES: Readonly<Record<string, ReadonlySet<string>>> = {
  /* Core nodes a material drop adds to keep the edit inside its mask (edge-in-mask.ts,). */
  "qwen-image-21-masked-edit": new Set(["ImageBlur", "SetLatentNoiseMask", "DifferentialDiffusion"]),
  "loophr-upscale": new Set(["CreativeFieldLoopHRText", "CreativeFieldLoopHR"]),
  "moss-kromoss-create": new Set(["CreativeFieldMOSSFETV2"]),
  "moss-kromoss-edit": new Set(["CreativeFieldMOSSFETV2"]),
  "ideogram46-slim": IDEOGRAM_SLIM_CLASSES,
  "ideogram46-slim-edit": IDEOGRAM_SLIM_CLASSES,
  "minimax-h3-image-t2i": H3_SLIM_IMAGE_CLASSES,
  "minimax-h3-image-edit": H3_SLIM_IMAGE_CLASSES,
  "minimax-h3-refine-upscale": H3_SLIM_IMAGE_CLASSES,
  "minimax-h3-image-lite": H3_LITE_CLASSES,
  "fibo2-t2i": FIBO_SLIM_CLASSES,
  "fibo2-edit": FIBO_SLIM_CLASSES,
  "remove-lama": LAMA_REMOVE_CLASSES,
  "style-lora-z-image": TRAINING_CLASSES,
  "part-grid-sam3": PART_GRID_CLASSES,
  "pi-h3-t2v": PI_H3_CLASSES,
  "pi-h3-i2v": PI_H3_CLASSES,
  "pi-h3-t2v-lite": PI_H3_LITE_CLASSES,
  "clip-sfx-hunyuan-foley": HUNYUAN_FOLEY_CLASSES,
  "hyperflow-video-reframe": HYPERFLOW_REFRAME_CLASSES,
  "openjutsu-h3-advanced-hyperflow": OPENJUTSU_ADVANCED_FLASH_CLASSES,
  "previs-to-video-hyperflow": HYPERFLOW_CORE_CLASSES,
  "h3-object-swap-hyperflow": HYPERFLOW_CORE_CLASSES,
  "h3-object-swap-hyperflow-area": HYPERFLOW_CORE_CLASSES,
};

/** Packs this computer adds from its own local workflow folder (CREATIVEFIELD_LOCAL_WORKFLOWS, server/catalogue.ts): the
 *  person who put a pack there reviewed it, so exactly the node classes its own requirements name are allowed, for that pack only. */
const LOCAL_PACK_CLASSES = new Map<string, ReadonlySet<string>>();
export function allowLocalPackClasses(workflowId: string, classes: Iterable<string>): void { LOCAL_PACK_CLASSES.set(workflowId, new Set(classes)); }

const OPENJUTSU_FLASH_WORKFLOWS = new Set(["openjutsu-h3-swap-hyperflow", "openjutsu-h3-chroma-dummy-swap"]);

export function localWorkflowClasses(workflowId: string): ReadonlySet<string> | undefined {
  if (OPENJUTSU_FLASH_WORKFLOWS.has(workflowId)) return OPENJUTSU_FLASH_CLASSES;
  if (HYPERFLOW_WORKFLOWS.has(workflowId)) return HYPERFLOW_QUALITY_CLASSES;
  return AUTHORED_WORKFLOW_CLASSES[workflowId] ?? LOCAL_PACK_CLASSES.get(workflowId);
}

export function assertLocalGraphPolicy(graph: ApiGraph, additionalClasses: ReadonlySet<string> = new Set()): void {
  if (!Object.keys(graph).length) throw new Error("Workflow is empty");
  for (const [id, node] of Object.entries(graph)) {
    if (!node || forbiddenProvider(node.class_type) || (!APPROVED_LOCAL_CLASSES.has(node.class_type) && !additionalClasses.has(node.class_type))) {
      const name = typeof node?.class_type === "string" && /^[A-Za-z0-9_.-]{1,128}$/.test(node.class_type) ? ` (${node.class_type})` : "";
      throw new Error(`Unreviewed or forbidden node at ${id}${name}`);
    }
    // Local reviewed templates never need URLs. Prompt text containing a brand name
    // is permitted; execution addresses are not. Metadata is not inspected here.
    for (const [field, value] of Object.entries(node.inputs)) {
      if (typeof value === "string" && /^https?:\/\//i.test(value)) throw new Error(`Remote input in local graph: ${id}.${field}`);
    }
    if (node.class_type === "StringFormat") assertPlainFormat(id, node.inputs.f_string);
    if (node.class_type === "SaveLoRA" && (typeof node.inputs.prefix !== "string" || !LORA_PREFIX.test(node.inputs.prefix))) throw new Error(`SaveLoRA may only write CreativeField style LoRAs at ${id}`);
    if ((node.class_type === "H3SaveHold" || node.class_type === "H3HoldLatent") && (typeof node.inputs.file !== "string" || !HOLD_FILE.test(node.inputs.file))) throw new Error(`${node.class_type} may only use a kept draft's file at ${id}`);
  }
}

/** StringFormat is Python's str.format: a format text may only name values ({a}, {b!r}, {b:>8}), never reach
 *  into them ({a.__class__}, {a[0]}) or nest fields ({a:{b}}), and must be a literal so no link can feed one in.
 *  Scanned the way Python reads it: {{ and }} are escapes only outside a field. */
export function assertPlainFormat(id: string, f_string: unknown): void {
  if (typeof f_string !== "string") throw new Error(`StringFormat needs a literal format at ${id}`);
  const refuse = () => { throw new Error(`StringFormat may only name values at ${id}`); };
  for (let i = 0; i < f_string.length; i++) {
    const c = f_string[i];
    if (c === "}") { if (f_string[i + 1] === "}") { i++; continue; } refuse(); }
    if (c !== "{") continue;
    if (f_string[i + 1] === "{") { i++; continue; }
    const end = f_string.indexOf("}", i + 1);
    if (end < 0) refuse();
    if (!/^[A-Za-z_][A-Za-z0-9_]*(![rsa])?(:[^{}]*)?$/.test(f_string.slice(i + 1, end))) refuse();
    i = end;
  }
}

/** A cloud route runs on Comfy Cloud, which owns the node list and the model files, so the
 *  local allowlist does not apply: readiness checks the nodes the probed cloud reports. The
 *  graph itself must still be plain: named nodes, and files the server uploaded rather than
 *  addresses the browser chose. */
export function assertCloudGraphPolicy(graph: ApiGraph): void {
  if (!Object.keys(graph).length) throw new Error("Workflow is empty");
  for (const [id, node] of Object.entries(graph)) {
    if (!node || typeof node.class_type !== "string" || !/^[A-Za-z0-9_.-]+$/.test(node.class_type) || forbiddenProvider(node.class_type)) {
      throw new Error(`Unusable node at ${id}`);
    }
    for (const [field, value] of Object.entries(node.inputs)) {
      if (typeof value === "string" && /^https?:\/\//i.test(value)) throw new Error(`Remote input in cloud graph: ${id}.${field}`);
    }
  }
}
