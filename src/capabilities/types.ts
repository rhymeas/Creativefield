import type { ApiGraph } from "../workflow/build";
import type { ImageArtifactsContractV1 } from "./image-artifacts";
import type { ImageInputContractV1 } from "./image-input-contract";
import type {EditPreservationContract} from "./edit-preservation";
import type {WorkerHardware} from "./hardware";
import type {PosePreviewSnapshot} from "./pose-preview";
import type {KeptDraft} from "./kept-draft";

export type MediaType = "image" | "video" | "audio" | "mask" | "layer" | "reference" | "timeline" | "model3d";
export type ExecutionRoute = "local_comfy" | "comfy_cloud" | "comfy_partner" | "direct_provider";
export type ReadinessState = "ready" | "install_required" | "download_required" | "credentials_required" | "incompatible" | "offline" | "unsupported";
export type Implementation = "implemented" | "experimental" | "planned";
export type Binding = { node: string; field: string; transform?: "seconds_to_wan_frames" | "divide_native_scale" | "seconds_to_loader_frames" | "style_lora_prefix" | "style_lora_file"
    /** A SAM 3 word: every match is found, not only the best (sam3-words.ts). */
    | "sam3_all_matches";
  /** Numbers only, applied in this order: at least `min`, at most `max`, then times `scale` (shapeBound in compile.ts).
   *  One size feeds a draw step capped at the model's tuned size and a finishing step that goes larger (Ideogram 4.6 native 4K). */
  min?: number; max?: number; scale?: number;
  /** One number, or one link [node, output] to rewire an input, per chosen option (by its text): an option not listed
   *  leaves the template's own value. Lets one choice set a different field, e.g. Ideogram Slim's 4K size wires in a 2K
   *  repair stage that the other sizes never reach (nodes nothing reaches do not run in ComfyUI). */
  pick?: Record<string, number | [string, number]> };
export type Port = { id: string; label: string; type: MediaType; required: boolean; binding?: Binding; representation?: "image" | "video"; omitWhenMissing?: boolean;
  /** A wide or tall reference picture goes on a square canvas before upload (H3 scales every picture to a 1024 px short edge). */
  squareReference?: boolean;
  /** An optional input that splices nodes into the graph: when it is empty, links to the `relink` nodes go to their
   *  original outputs again and the `remove` nodes (the loader and its splice) are dropped. */
  bypassWhenMissing?: { relink: Record<string, [string, number]>; remove: string[] };
  /** An image input that can be filled from frame 1 of this video input ("Edit first frame"). */
  frameOf?: string;
  /** A 3D model output that carries its own colour texture (not a grey shape with only detail maps). */
  textured?: boolean };
export type MaskSequenceSnapshot = {
  validationVersion: 1; sourceAssetId: string; sourceSha256: string; maskSha256: string;
  width: number; height: number; fps: 16; frames: number; timingDigest: string;
  semantics: "white_edits_black_preserves";
};
export type MaskNormalizationSnapshot = {
  validationVersion:1; contract:"mask_normalization_v1";
  originalSourceAssetId:string; originalSourceSha256:string; originalMaskSha256:string;
  normalizedSourceAssetId:string; normalizedSourceSha256:string; normalizedMaskAssetId:string; normalizedMaskSha256:string;
  width:number; height:number; fps:16; frames:number; timingDigest:string; transform:string;
};
/** Server-derived 16 fps copy of an uploaded clip, made before the graph compiles. */
export type FpsPrepareSnapshot = {
  validationVersion:1; contract:"source_16fps_v1";
  sourceAssetId:string; sourceSha256:string;
  preparedAssetId:string; preparedSha256:string;
  width:number; height:number; fps:16; frames:number; timingDigest:string;
  /** One short sentence when the clip was longer than the pass. */
  notice?:string;
};
/** Server-derived clean copy of a reference clip: the picture inside a screen recording, with the
 *  app chrome around it cropped away. Only present when an overlay region was found. */
export type CleanSourceSnapshot = {
  validationVersion:1; contract:"clean_source_v1";
  sourceAssetId:string; sourceSha256:string;
  cleanedAssetId:string; cleanedSha256:string;
  width:number; height:number;
  region:{x:number;y:number;width:number;height:number;aspect:string};
};
/** A chained follow-up the server queued for this run, once its own output was published. */
export type UpscaleChainSnapshot = {
  validationVersion:1; contract:"upscale_chain_v1";
  parentRunId:string; sourceAssetId:string; scale:2|4;
};
/** One step of a finishing chain that a later run still has to make: the pack and the controls the
 *  manifest's `finishStep` chose. The server picks the route and the worker of the run before it. */
/** A workflow's place in the app (manifest `role`, see src/capabilities/roles.ts). `task` is the row inside the tool
 *  (upscale, interpolate), `option` the choice in that row, `rank` orders workflows offering the same option (1 is
 *  preferred, later ranks are fallbacks), `order` places the step in a chain (low runs first), `controls` are the
 *  values this option sets and `label` names the step in the chain line. */
export type CapabilityRole = {tool:"create"|"change"|"upscale"|"film-studio"; task:string; option:string; rank:number; order:number; label:string;
  controls?:Record<string,string|number|boolean>;
  /** The control that takes the output frame rate, worked out as the clip's own rate times `multiplierControl`. */
  fpsFromSource?:{control:string; multiplierControl:string};
  /** Offered only when a link or a saved run names this workflow; never picked on its own. */
  pinnedOnly?:boolean;
  /** Other options of the same task this workflow also does (one character as well as several). When it is
   *  ready, worse-ranked workflows for those options are not offered beside it. */
  covers?:string[];
  /** This workflow's option comes first in its task and is what a first visit picks (the quick one, for example). */
  defaultOption?:boolean};
export type FinishStepRequest = { capabilityId: string; controls: Record<string, string | number | boolean>;
  /** Server-derived at admission: the local worker that has this step's pack ready; never accepted from requests. */
  workerId?: string };
/** A run that is one step of a finishing chain (Enhance video). `sourceAssetId` is the clip the person
 *  chose; `parentRunId` is the run whose card the chain finishes (the clip's producer, or the chain's
 *  first run for an uploaded clip). `rest` are the steps still to queue once this run publishes. */
export type FinishChainSnapshot = {
  validationVersion: 1; contract: "finish_chain_v1";
  sourceAssetId: string; parentRunId?: string; rootRunId?: string;
  step: number; of: number; scale?: number; rest: FinishStepRequest[];
};
export type SourceLinkedMaskSnapshot = {
  validationVersion: 1; contract: "source_linked_mask_v1";
  sourceAssetId: string; sourceSha256: string; maskAssetId: string; maskSha256: string; projectId: string; producerRunId: string;
  width: number; height: number; fps: 16; frames: number; timingDigest: string;
  semantics: "white_edits_black_preserves";
  workflowId: string; workflowVersion: string; routeId:string; workflowRevisionId: string; workflowSha256: string;
  requiredCheckpoint: string; requiredCheckpointSha256: string;
};
export type TrackingRunSnapshot = {
  validationVersion:1; sourceAssetId:string; sourceSha256:string; projectId:string;
  width:number;height:number;fps:16;frames:number;timingDigest:string;
  trackingMode?:"points"|"prompt";
  frameIndex?:0;objectIndex?:1;points?:Array<{x:number;y:number;kind:"include"|"exclude"}>;
  prompt?:string;
  workflowId:string;workflowVersion:string;routeId:string;workflowRevisionId:string;workflowSha256:string;
  requiredCheckpoint:string;requiredCheckpointSha256:string;
};
export type MaskReviewDecisionReceipt = {
  validationVersion:1;contract:"source_linked_mask_review_v1";decision:"approved"|"rejected";
  maskAssetId:string;maskSha256:string;sourceAssetId:string;sourceSha256:string;projectId:string;producerRunId:string;
  reviewedBy:string;reviewedAt:string;mode?:"automatic_edit";
};
/** Server-derived receipt proving two upload validation receipts describe one
 * aligned still-image/mask pair. Geometry and semantic roles only; it does not
 * prove grayscale mask pixel content. */
export type AlignedImageInputSnapshot = {
  validationVersion: 1; contract: "aligned_still_image_mask_v1";
  sourceAssetId: string; sourceSha256: string; maskAssetId: string; maskSha256: string;
  width: number; height: number; dimensionMultiple: number;
  semantics: "white_edits_black_preserves";
};
export type ElementAssetSnapshotV1 = {
  validationVersion: 1;
  inputPort: string;
  elementId: string;
  elementKind: "character" | "product" | "environment" | "voice" | "style";
  assetId: string;
  assetSha256: string;
  assetMediaType: MediaType;
  assetProjectId: string | null;
};
export type Control = {
  id: string; label: string; type: "string" | "number" | "integer" | "boolean" | "select";
  default?: unknown; min?: number; max?: number; step?: number; options?: Array<string | number>;
  binding?: Binding; /** Further fields that always receive the same value (one size shared by several scale nodes). */ alsoBindings?: Binding[]; apiField?: string; disabledReason?: string; meaning?: "parameter" | "prompt_hint";
  /** Not sent to the graph: the client queues this many runs, each with the next seed. For models whose graph
   * makes one image per run (no batch input); the workflow itself stays unchanged. */
  runCount?: boolean;
  /** Set by the app for one of its own features, read by the manifest's `graphBuilder`: bound to no field, shown nowhere. */
  appSet?: boolean;
  /** Only sent when this input is given (an offset into an optional reference sound). */
  onlyWithInput?: string;
  /** A megapixels select that image apps show as a Size choice in the main row (DS rule 66): only for models
   * tuned for high resolution, where the workflow default is too small for some uses. */
  sizeChoice?: boolean;
  /** The size select's largest option is a native 4K finish of the model's own graph (Ideogram 4.6: draw at 4 MP, finish
   *  at 12 MP). The canvas shows it as its single 4K choice instead of a 4K upscale (src/team/canvas/four-k.ts). */
  nativeFourK?: boolean;
};
export type Requirement = { id: string; kind: "node" | "model" | "credential" | "software"; name: string; location?: string; version?: string; source?: string; sourceRevision?: string; bytes?: number; instructions: string;
  /** A speed-up the tool works without: installed with it where a source for this computer exists, never counted as missing. */
  optional?: boolean;
  /** Set by the server on a node or file the app has no way to install: no own pack brings it and no download is listed. */
  byHand?: boolean };
export type RouteDefinition = {
  id: string; execution: ExecutionRoute; provider: string; upstreamProviders: string[];
  implementation: Implementation; workflowId?: string; endpointOrigin?: string;
  requirements: Requirement[]; evidence: string[];
};
export type CapabilityManifestV2 = {
  schemaVersion: 2; id: string; version: string; title: string; category: string; description: string;
  /** A workflow that only makes an intermediate step for another tool: its runs and outputs stay out of result galleries and the library. */
  feedHidden?: boolean;
  /** Started only by the app with values it owns (a saved style's trained LoRA, src/capabilities/style-lora.ts): never offered in a model picker. */
  appOnly?: boolean;
  /** False hides this workflow only in the Canvas Modify picker. */
  canvasModify?: boolean;
  /** What the workflow does for a feature that picks it by this (not by id): "part-grid" returns every part of one
   *  picture packed as bits (canvas material drop); "material-drop" changes only a masked part to a reference's material.
   *  FotoField's single-model tools (src/image/editor/edit-routes.ts): "inpaint" fills a painted mask, "segment" turns a
   *  word into a selection mask, "precision-edit" edits inside a mask with crop and stitch, "masked-edit" is a guided edit
   *  composited through a mask, "tile-upscale" enlarges one tile at a time (Quick upscale), "remove" fills a masked area from
   *  its surroundings with no prompt (Decompose's first clean plate). */
  provides?: Array<"part-grid"|"material-drop"|"inpaint"|"segment"|"precision-edit"|"masked-edit"|"tile-upscale"|"remove">;
  /** How FotoField Modify maps an edit model's output back onto the section it sent (src/image/editor/ai-layer.ts):
   *  "crop" = the model crops the section to its own frame (Fibo 2.0), "source" = the complete frame keeps the
   *  section's proportions (Qwen). Unset: the default placement. */
  editFrame?: "crop"|"source";
  /** How the model takes a selection (src/image/crop-edit.ts,). Unset or "native": the graph has its own
   *  mask input (`edit_mask`) and keeps the rest of the picture itself. "crop": the model has no mask input and edits a
   *  whole picture by sentence (it may drift framing); the app sends a crop around the selection, no mask, and pastes
   *  the result back through the selection with a soft edge, so pixels outside it stay the original's. A pack with
   *  "crop" that does image edits (`image.edit` in `tasks` or its candidates) joins the masked features (Canvas
   *  material drop, FotoField masked edit) without code changes. Unlike `editFrame`, which says how a returned frame
   *  lines up with what was sent, `mask` says whether the app or the graph confines the edit to the selection. */
  mask?: "native"|"crop";
  /** Tasks of the shared router (src/capabilities/tasks.ts `TaskId`, for example "image.create", "image.edit") this workflow
   *  can do although it is not among their candidates yet: a new model under trial names them, so the trial switch can put
   *  it first there. */
  tasks?: string[];
  /** Set by the server, never in a manifest file: this pack is the one CREATIVEFIELD_IMAGE_TRIAL names, so the router puts
   *  it first in every task it qualifies for (src/capabilities/tasks.ts `taskPacks`). */
  trial?: boolean;
  /** This workflow is a finish pass on one of its video inputs: the server records the producing run and
   *  the scale in the invocation, so the library can label the result and pair it with its source. */
  upscaleFinish?: {sourceInput:string; scaleControl:string};
  /** A blend in the graph set by the source picture's size (src/capabilities/size-blend.ts): the server measures the
   *  source, the compiler writes the clean share (0 below `sharpenBelowMegapixels`, 1 above `cleanAboveMegapixels`). */
  sourceSizeBlend?: import("./size-blend").SourceSizeBlend;
  /** A Real-ESRGAN step on the source that stays only for a small source (size-blend.ts applySharpenSmallSource): the
   *  server measures the source, the compiler cuts the step out for a large one or an unmeasured one. */
  sharpenSmallSource?: import("./size-blend").SharpenSmallSource;
  /** A prompt writer the compiler keeps only for a short prompt without quoted text (edit-prompt.ts applyShortPromptWriter). */
  shortPromptWriter?: import("./edit-prompt").ShortPromptWriter;
  /** "open_crushed_shadows": the server opens the shadows of a still whose blacks are crushed (server/still-tone.ts),
   *  before it is stored, so every later step (video, edit) starts from the toned picture. */
  stillTone?: "open_crushed_shadows" | "preserve_source_detail";
  /** Explicit still-image upscale choice. Minimum output side in pixels for its native window. */
  manualUpscale?: { minSide: number; restoration?: boolean };
  /** true: small faces in a finished still get the SAM 3 search and H3 redraw (server/face-eye-refine.ts). Only models
   *  whose small faces come out soft declare it; the others keep their still as made (user 2026-12-10: of about 170
   *  refines, one redraw was kept, none for Ideogram, Fibo or Flux). "head": each small face's head is redrawn at 2048 px
   *  by the model's own edit graph and only its fine detail kept (server/face-head-pass.ts; user 2026-12-10: Ideogram
   *  faces fall flat at 832 x 1248). "head-light": the same with the Slim edit graph (Ideogram 4.6 CreativeField Slim), so a Slim
   *  picture never loads the 8B reader. */
  localUhdProfile?: "ideogram-i716";
  faceRefine?: FaceRefineMode;
  /** The finish stage may not add a second model after publication. */
  modelScope?: "graph-only";
  /** "hold_toe": the server holds the shadows of a finished clip made on this computer at its opening's (server/video-toe-hold.ts),
   *  so blacks do not sink back over the clip. Every H3 pack gets it without the field; finish passes (video upscalers) declare it. */
  videoTone?: "hold_toe";
  /** "detail": the server raises the fine detail inside the eyes of a finished clip made on this computer, in the toe hold's
   *  pass (server/video-eye-detail.ts). The video upscalers declare it. */
  videoEyes?: "detail";
  /** "hold_start": every frame of a picture-to-video clip keeps the start picture's colour (colour-hold.ts), unless an
   *  end picture is given. The HyperFlow picture graph adds the same step in its own builder. */
  videoColour?: "hold_start";
  /** "h3_motion_context": continues its `source_video`: `length` is the new part in seconds on the 22 + 17k frame grid,
   *  the size follows the source (video-continuation.ts), and the server joins source and new part with a matched seam
   *  and sound (server/source-bound-output.ts) unless `stitch_source` is false. */
  continuesVideo?: "h3_motion_context";
  /** The engine-specific graph steps this workflow needs (frame grid, finish branch, reference numbering), named from the
   *  one registry in graph-builders.ts, so compile.ts never compares pack ids. */
  graphBuilder?: import("./graph-builders").GraphBuilderId;
  /** How the model reads picture mentions in the prompt: "h3" names them <Picture N> (MiniMax H3 nodes), "plain"
   *  "image N". Read through usesH3Prompt in src/team/prompt-reference.ts. */
  promptStyle?: "h3" | "plain";
  /** How a FotoField edit sends the prompt: "direct" (default) switches the pack's prompt improver off so it cannot
   *  rewrite the user's details (Fibo); "improved" keeps the improver at the pack's default (Ideogram 4.6: without Magic
   *  Prompt a whole-picture edit comes back nearly unchanged). Read through directEditPrompt (edit-prompt.ts). */
  editPrompt?: "direct" | "improved";
  /** The video model this pack runs on (engines.ts). The app shows a video-making pack only when its engine is listed
   *  there; retiring or upgrading a model changes that list, not code. */
  engine?: import("./engines").EngineId;
  /** Where this workflow sits in the app: one of the four tools (Create, Change, Upscale, Film Studio).
   *  Read it through roleOf in roles.ts, which also accepts the older `finishStep`. */
  role?: CapabilityRole;
  /** Legacy form of an Upscale-tool role; roleOf reads it as one. This workflow is one option of the Enhance video tool: `step` is the row (upscale, interpolate),
   *  `option` the choice in that row, `rank` orders packs that offer the same option (1 is preferred,
   *  later ranks are fallbacks), `order` places the step in the chain (low runs first), `controls`
   *  are the values this option sets, and `label` names the step in the chain line. */
  finishStep?: {step:string; option:string; rank:number; order:number; label:string; controls?:Record<string,string|number|boolean>;
    /** The control that takes the output frame rate, worked out as the clip's own rate times `multiplierControl`. */
    fpsFromSource?: {control:string; multiplierControl:string}};
  /** Weight files the template loads, for the result details. Display only: readiness uses route requirements. */
  modelFiles?: string[];
  inputs: Port[]; outputs: Port[]; controls: Control[];
  /** `thumb` is an optional preview picture from this site (a path starting with /examples/). */
  presets: Array<{ id: string; title: string; values: Record<string, unknown>; thumb?: string }>;
  routes: RouteDefinition[];
  coverage: { local: Implementation; hosted: Implementation };
  licenses: { software: string; weights: Array<{ name: string; license: string; source?: string }> };
  sources: Array<{ url: string; observedAt: string; kind: "research" | "implementation" }>;
  /** Where an imported workflow or idea comes from; shown with a link in the workspace info dialog. `url` is https only. */
  credit?: { name: string; url: string; license: string; what: string; usage?: string };
  tickets: string[];
  timing?: { fps: number; minSeconds: number; maxSeconds: number; sourceTimed: boolean; frameMapping?: "wan_frames_round_4n1" | "wan_seconds_floor_4n1" | "h3_seconds_17n5" | "hyperflow_seconds_17n5" };
  resolutions?: Record<string, { width: number; height: number }>;
  audioPolicies: Array<"preserve" | "replace" | "mix" | "mute">;
  nativeScale?: number;
  mediaContract?: { kind: "aligned_video_mask_v1"; sourceInput: string; maskInput: string; additionalMaskInputs?:string[] };
  outputContract?: { kind: "source_linked_mask_v1"; sourceInput: string; maskOutput: string; artifactNode: string; checkpointRequirementId: string; semantics: "white_edits_black_preserves"; trackingMode?: "points" | "prompt" };
  /** Wan Animate motion transfer: the named video input is normalized to silent
   * 24-CFR media server-side before compilation, and only the pinned artifact
   * node may publish output. Output is always audio-free (mute only). */
  motionContract?: { kind: "wan_animate_motion_v1"; motionInput: string; artifactNode: string; fps: 24 };
  /** Restyle and mask tracking: the named video input is resampled to 16 fps
   * with 4n+1 frames from its duration (17 to 81) before the graph compiles. */
  fpsPrepare?: { kind: "source_16fps_v1"; sourceInput: string };
  posePreviewContract?:{kind:"sdpose_preview_v1";frameInputs:string[];keypointNode:string;artifactNode:string};
  /** Character replace: the named video input is rendered in relay windows that carry the previous
   *  window's own frames, so only the native compiler may build this graph. SCAIL-2 chains its
   *  condition node; local jutsu compiles the reviewed anchor and Wan Animate 2 graph.
   *  `maxWindows` is how many windows the pack has actually been run with. */
  replaceContract?:{kind:"scail_replace_chunks_v1"|"jutsu_relay_v1";sourceInput:string;artifactNode:string;maxWindows?:number};
  imageArtifacts?: ImageArtifactsContractV1;
  imageInputContract?: ImageInputContractV1;
  editPreservation?: EditPreservationContract;
  /** Drafts sample with ComfyUI core block-sparse attention behind the HyperFlow loader (src/capabilities/sparse-attention.ts). */
  speedContract?:{kind:"sparse_attention_v1"};
  /** The graph decodes sound of its own, so a new draft keeps it ("replace") instead of muting (state.ts h3GeneratedAudio). */
  generatesAudio?: true;
  /** The model has no camera path input: a chosen camera move is written into the prompt (camera-route.ts). */
  promptCamera?: true;
  /** The picture-to-video workflow that takes over when a start picture is added to this text-to-video one
   *  (Create Video hand-off, storyboard stills). */
  imageSibling?: string;
  /** The workflow that takes over when reference pictures are added to this one, which has none of its own
   *  (Create Video shows its References tray here and hands the draft over on the first reference). */
  referenceSibling?: string;
  /** Draft sizes come from the one video ladder (native-workflows/video-tiers.json, video-tiers.ts withLadderSizes). */
  videoLadder?: true;
  /** A draft keeps its sampled latents on the worker and a 2K from it redraws them instead of sampling again
   *  (kept-draft.ts, server/kept-draft.ts). The graph samples its draft in node 10. */
  keepsDraft?: true;
  /** The pack that redraws this pack's kept draft at 2K, when this pack has no 2K Finish of its own (the text and
   *  first-last finish packs). Make 2K reads it (src/capabilities/lookup.ts draft2kTarget). */
  draftTwoK?: string;
};
export type CapabilityBundle = { manifest: CapabilityManifestV2; template?: ApiGraph };
export type Readiness = { state: ReadinessState; reasons: string[]; missing: Requirement[] };
export type InventoryIssue = {
  scope: "object_info" | "models";
  code: "request_failed" | "invalid_response";
  folder?: string;
};
/** How a model's small faces are refined after a still is made (manifest `faceRefine`). */
export type FaceRefineMode = boolean | "head" | "head-light";
export type WorkerInventory = {
  online: boolean; nodes: string[]; models: string[]; credentials: string[];
  /** Optional for records written before probe evidence was introduced. */
  objectInfoChecked?: boolean;
  /** A missing model is confirmed only when its folder appears here. */
  checkedModelFolders?: string[];
  /** Comfy Cloud has no folder endpoint: the model files its own node list offers are the
   *  inventory, without a folder prefix. Absent until a probe has read such a list. */
  modelFiles?: string[];
  /** Sanitized probe diagnostics; never raw URLs, bodies, paths, or exception text. */
  inventoryIssues?: InventoryIssue[];
  hardware?:WorkerHardware;
  /** Consecutive failed probes; one failure keeps the previous inventory so a blip cannot reject work. */
  probeFailures?:number;
  /** When it last answered (ISO time): a local worker that died within a day is started again (server/worker-revive.ts). */
  lastOnlineAt?:string;
  /** While it reads offline: what its last good probe found, so a run for a worker being restarted is checked against
   *  it and waits (server/worker-breaker.ts waitsForWorker) instead of reading every node as missing. */
  lastKnown?:Pick<WorkerInventory,"nodes"|"models"|"checkedModelFolders"|"modelFiles">;
};
/** Read-only view of one ComfyUI server for the Models page. */
export type ComfyModelFolder = { name: string; files: string[]; error?: "request_failed" | "invalid_response" };
export type ComfyNodeInfo = { name: string; displayName: string; category: string; outputs: string[] };
export type ComfyLibrary = {
  workerId: string; workerName: string;
  online: boolean; version: string | null;
  nodes: ComfyNodeInfo[]; folders: ComfyModelFolder[];
  issues: string[]; fetchedAt: string;
  hardware?:WorkerHardware;
  storage?:{app:{volume:string;freeBytes:number}|null;models:{volume:string;freeBytes:number}|null};
};
/** Server-derived automatic character-sheet Modify funnel state (server/sheet-modify.ts). */
export type SheetModifySnapshot = {
  validationVersion: 1;
  contract: "sheet_modify_v1";
  mode: "rebuild" | "scene" | "direct";
  originalPrompt: string;
  sourceAssetId: string;
  box: [number, number, number, number];
  requestedMegapixels?: number;
};
/** Server-derived Stage 2 character-sheet rebuild linked to its hidden Stage 1 anchor run. */
export type SheetRebuildSnapshot = {
  validationVersion: 1;
  contract: "sheet_rebuild_v1";
  parentRunId: string;
  anchorAssetId: string;
};
export type Invocation = {
  /** Server-derived normalized frame lineage; never accepted from public requests. */
  posePreviewSnapshot?:PosePreviewSnapshot;
  capabilityId: string; version: string; routeId: string;
  inputs: Record<string, string>; controls: Record<string, unknown>;
  audioPolicy: "preserve" | "replace" | "mix" | "mute";
  /** Optional manifest preset. Compile merges its values and keeps the user's prompt as an extra note. */
  presetId?: string;
  /** Consent receipts for locally captured performance media. Stored with the run; never leaves this machine. */
  consent?: { webcam?: boolean; voice?: boolean; cloudCredits?:boolean };
  /** Server-derived (server/kept-draft.ts): save this draft's latents, or redraw another draft's; never accepted from public requests. */
  keptDraft?: KeptDraft;
  /** Server-derived validation receipt; never accepted from the public request. */
  mediaSnapshot?: MaskSequenceSnapshot;
  /** Server-derived independent admissions for additional masks; never accepted from public requests. */
  additionalMaskSnapshots?:Record<string,{media:MaskSequenceSnapshot;review?:MaskReviewDecisionReceipt;normalization?:MaskNormalizationSnapshot}>;
  /** Server-derived aligned-image admission receipt; never accepted from public requests. */
  imageInputSnapshot?: AlignedImageInputSnapshot;
  /** Frozen existing scene image for a bounded SCAIL handoff experiment. */
  sceneReference?:{version:1;assetId:string;sha256:string;bytes:number;width:number;height:number};
  /** Server-derived decoded size of the reference picture, so an H3 Image edit can hit a chosen megapixel count at Picture 1's proportions. */
  sourceSize?:{width:number;height:number};
  /** Server-derived source/depth video alignment receipt; never accepted from public requests. */
  depthAlignmentSnapshot?: DepthAlignmentSnapshotV1;
  trackingSnapshot?: TrackingRunSnapshot;
  maskReviewSnapshot?: MaskReviewDecisionReceipt;
  /** Server-derived envelope normalization for ordinary camera footage; never accepted from public requests. */
  maskNormalization?: MaskNormalizationSnapshot;
  /** Server-derived 16 fps source copy and the one line that says a long clip was cut. */
  fpsPrepare?: FpsPrepareSnapshot;
  /** Server-derived clean copy of the reference clip; never accepted from public requests. */
  cleanSource?: CleanSourceSnapshot;
  /** Server-derived from the manifest's `mask: "crop"`: the app sent a crop around a selection and pastes the result
   *  back itself (src/image/crop-edit.ts), so the run may get a stitched result (server/drop-stitch.ts). */
  cropEdit?: true;
  /** From the request's `upscale: "off"`: the person switched Upscale off, so no upscale step is added. */
  upscaleOff?: true;
  /** Set on a chained upscale the server queued for another run; never accepted from public requests. */
  upscaleChain?: UpscaleChainSnapshot;
  /** Server-derived prompt interpreter reading of the shot text (server/prompt-interpreter.ts); never accepted from public requests. */
  said?: {for:string;lines:string[];model:string;version:number};
  /** Server-derived from the request's `finish` steps: this run is one step of an Enhance chain. */
  finishChain?: FinishChainSnapshot;
  /** Server-derived from the request's `finish` steps on a run that makes a video (Create Video): once
   *  that video publishes, these steps run on it as an Enhance chain. */
  finishAfter?: FinishStepRequest[];
  /** Server-derived reusable Element bindings; never accepted from public requests. */
  elementInputSnapshots?: Record<string, ElementAssetSnapshotV1>;
  /** Server-derived automatic character-sheet Modify funnel (server/sheet-modify.ts); never accepted from public requests. */
  sheetModify?: SheetModifySnapshot;
  /** Server-derived Stage 2 character-sheet rebuild step; never accepted from public requests. */
  sheetRebuild?: SheetRebuildSnapshot;
  outputAssetId?: string;
};

export type DepthAlignmentSnapshotV1 = {
  validationVersion: 1;
  sourceAssetId: string;
  sourceSha256: string;
  depthAssetId: string;
  depthSha256: string;
  width: number;
  height: number;
  fps: 16;
  frames: number;
  timingDigest: string;
  depthEncoding: "grayscale_rgb8";
};
