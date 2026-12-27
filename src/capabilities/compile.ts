import { secondsToWanFrames, type ApiGraph } from "../workflow/build";
import { styleLoraFile, styleLoraPrefix } from "./style-lora";
import { sam3AllMatches } from "./sam3-words";
import type { Binding, CapabilityBundle, Invocation } from "./types";
import { assertCloudGraphPolicy, assertLocalGraphPolicy, assertRoutePolicy, localWorkflowClasses } from "./policy";
import {modelResourceErrors} from "./model-resources";
import {applyGraphBuilder} from "./graph-builders";
import {replacesH3HiresFinish} from "./image-graph-builders";
import {applySparseAttention} from "./sparse-attention";
import {applyKeptDraft} from "./kept-draft";
import {applyStartColourHold} from "./colour-hold";
import {applyContinuationSize} from "./video-continuation";
import {omitMissingReferences} from "./optional-image-references";
import {applyH3PictureMentions,applyH3LargeCanvas,applyH3SourceSize,applyH3HiresFinish} from "./h3-image-mentions";
import {applyFluxEditCanvas} from "./flux-edit-size";
import {applyEditAspect,applyEditCanvas} from "./edit-size";
import {applySharpenSmallSource,applySourceSizeBlend} from "./size-blend";
import {applyShortPromptWriter} from "./edit-prompt";
import {applyH3VideoPrompt} from "./h3-video-prompt";
import {applySaid} from "./prompt-interpreter";
import {isOpenJutsuAdvanced,OPENJUTSU_SCENE_GUIDE,prepareOpenJutsuAdvancedCharacters} from "./openjutsu-advanced";
import {addOpenJutsuUserInstruction,experimentalOpenJutsuRoles} from "./openjutsu-user-instruction";
import {addOpenJutsuSceneGuide} from "./openjutsu-scene-guide";

/** A number bound with min / max / scale (types.ts Binding): clamped, then scaled. Other values pass unchanged. */
export function shapeBound(value: unknown, binding: Pick<Binding, "min" | "max" | "scale">): unknown {
  if (typeof value !== "number" || (binding.min === undefined && binding.max === undefined && binding.scale === undefined)) return value;
  const clamped = Math.min(binding.max ?? Infinity, Math.max(binding.min ?? -Infinity, value));
  return binding.scale === undefined ? clamped : clamped * binding.scale;
}

/** Compiles only server-owned templates. Asset filenames must have been resolved by
 * the server after workspace ownership checks, never supplied as browser paths. */
export function compileLocal(bundle: CapabilityBundle, invocation: Invocation,options:{allowExperimental?:boolean}={}): ApiGraph {
  const { manifest, template } = bundle;
  if (invocation.capabilityId !== manifest.id || invocation.version !== manifest.version) throw new Error("Capability revision mismatch");
  const route = manifest.routes.find(r => r.id === invocation.routeId);
  const allowed=route?.implementation==="implemented"||(options.allowExperimental&&route?.implementation==="experimental");
  /* A cloud route compiles the same template; only where the graph runs differs. */
  const cloud = route?.execution === "comfy_cloud";
  if (!route || (route.execution !== "local_comfy" && !cloud) || !allowed || !template) throw new Error("Selected route is unavailable");
  const graphPolicy = cloud ? assertCloudGraphPolicy : (graph: ApiGraph) => assertLocalGraphPolicy(graph, localWorkflowClasses(manifest.id));
  assertRoutePolicy(route); graphPolicy(template);
  // Reject a conflicting reader before binding media, and check the final wires again below.
  const templateErrors=modelResourceErrors(manifest,route,template);
  if(templateErrors.length)throw new Error(templateErrors.join(". "));
  const silentImageOperation=manifest.imageArtifacts&&manifest.audioPolicies.length===0&&invocation.audioPolicy==="mute";
  if (!silentImageOperation&&!manifest.audioPolicies.includes(invocation.audioPolicy)) throw new Error("Audio policy is not supported by this workflow");
  if (manifest.resolutions) {
    const width = invocation.controls.width ?? manifest.controls.find(c => c.id === "width")?.default;
    const height = invocation.controls.height ?? manifest.controls.find(c => c.id === "height")?.default;
    if (!Object.values(manifest.resolutions).some(r => r.width === width && r.height === height)) throw new Error("Unsupported resolution pair");
  }
  let graph = structuredClone(template);
  const preset=invocation.presetId?manifest.presets.find(p=>p.id===invocation.presetId):undefined;
  if(invocation.presetId&&!preset)throw new Error("Selected preset is not part of this workflow");
  const values={...invocation.controls};
  for(const [id,presetValue] of Object.entries(preset?.values??{})){
    const control=manifest.controls.find(c=>c.id===id&&!c.disabledReason);
    if(!control)throw new Error(`Preset targets unknown control: ${id}`);
    if(id==="prompt"&&typeof presetValue==="string"){
      const note=typeof values.prompt==="string"?values.prompt.trim():"";
      values.prompt=note?`${presetValue}\n\n${note}`:presetValue;
    }else if(values[id]===undefined||values[id]===control.default)values[id]=presetValue;
  }
  for (const id of Object.keys(invocation.controls)) if (!manifest.controls.some(c => c.id === id)) throw new Error(`Unknown control: ${id}`);
  for (const id of Object.keys(invocation.inputs)) if (!manifest.inputs.some(p => p.id === id)) throw new Error(`Unknown input: ${id}`);
  // A prepared 16 fps copy reaches the graph in place of the upload. Its receipt must
  // describe the one envelope the restyle and tracking graphs can hold.
  if (manifest.fpsPrepare && invocation.fpsPrepare) {
    const prepared = invocation.fpsPrepare;
    if (prepared.contract !== "source_16fps_v1" || prepared.fps !== 16 || prepared.frames < 17 || prepared.frames > 81 || (prepared.frames - 1) % 4 !== 0)
      throw new Error("Prepared source envelope is invalid");
  }
  omitMissingReferences(graph,manifest.inputs,invocation.inputs);
  for (const port of manifest.inputs) {
    const file = invocation.inputs[port.id];
    if (!file && port.required) throw new Error(`Missing asset: ${port.id}`);
    if (file) {
      if (typeof file !== "string" || !/^comfyfield-[a-zA-Z0-9_.-]+$/.test(file)) throw new Error("Assets must be resolved by the server");
      if (!port.binding || !graph[port.binding.node] || !(port.binding.field in graph[port.binding.node].inputs)) throw new Error(`Missing input binding: ${port.id}`);
      graph[port.binding.node].inputs[port.binding.field] = file;
    }
  }
  for (const control of manifest.controls) {
    if (control.disabledReason) {
      if (control.id in invocation.controls) throw new Error(control.disabledReason);
      continue;
    }
    // Consumed by the client (one run per image); only validated here.
    if (control.runCount) {
      const count = values[control.id] ?? control.default;
      if (typeof count !== "number" || !Number.isSafeInteger(count) || count < (control.min ?? 1) || count > (control.max ?? 1)) throw new Error(`Out of range: ${control.id}`);
      continue;
    }
    if (control.onlyWithInput && !invocation.inputs[control.onlyWithInput]) continue;
    const binding = control.binding;
    if (control.appSet && manifest.graphBuilder) {
      if (values[control.id] !== undefined && typeof values[control.id] !== "boolean") throw new Error(`Invalid boolean: ${control.id}`);
      continue;
    }
    if (!binding || !graph[binding.node] || !(binding.field in graph[binding.node].inputs)) throw new Error(`Unbound control: ${control.id}`);
    let value = values[control.id] ?? control.default;
    if (control.type === "string" && (typeof value !== "string" || value.length > 20000)) throw new Error(`Invalid text: ${control.id}`);
    if (control.type === "boolean" && typeof value !== "boolean") throw new Error(`Invalid boolean: ${control.id}`);
    if (["number", "integer"].includes(control.type)) {
      if (typeof value !== "number" || !Number.isFinite(value) || (control.type === "integer" && !Number.isSafeInteger(value))) throw new Error(`Invalid number: ${control.id}`);
      if ((control.min !== undefined && value < control.min) || (control.max !== undefined && value > control.max)) throw new Error(`Out of range: ${control.id}`);
    }
    if (control.type === "select" && !control.options?.includes(value as string | number)) throw new Error(`Unsupported option: ${control.id}`);
    if (binding.transform === "seconds_to_wan_frames") value = secondsToWanFrames(Number(value), manifest.timing!.fps);
    if (binding.transform === "style_lora_prefix") value = styleLoraPrefix(value);
    if (binding.transform === "style_lora_file") value = styleLoraFile(value);
    if (binding.transform === "divide_native_scale") value = Number(value) / manifest.nativeScale!;
    if (binding.transform === "sam3_all_matches") value = sam3AllMatches(String(value));
    /* Seconds of the source to load: the loader's own frame rate (force_rate) times the seconds, as its frame cap. */
    if (binding.transform === "seconds_to_loader_frames") value = Math.max(1, Math.round(Number(value) * Number(graph[binding.node].inputs.force_rate || 24)));
    if (!manifest.mediaContract && (control.id === "negative" || control.id === "motion_prompt") && typeof value === "string" && !value.trim()) continue;
    graph[binding.node].inputs[binding.field] = shapeBound(value, binding);
    for (const also of control.alsoBindings ?? []) {
      if (!graph[also.node] || !(also.field in graph[also.node].inputs)) throw new Error(`Unbound control: ${control.id}`);
      if (also.pick) { const picked = also.pick[String(value)]; if (picked !== undefined) graph[also.node].inputs[also.field] = Array.isArray(picked) ? [...picked] : picked; continue; }
      graph[also.node].inputs[also.field] = shapeBound(value, also);
    }
  }
  applyFluxEditCanvas(graph, values, manifest.controls, invocation.sourceSize);
  applyEditAspect(graph, values, manifest.controls);
  applyEditCanvas(graph, values, manifest.controls, invocation.sourceSize);
  applySourceSizeBlend(graph, manifest.sourceSizeBlend, invocation.sourceSize);
  applySharpenSmallSource(graph, manifest.sharpenSmallSource, values, manifest.controls, invocation.sourceSize);
  applyShortPromptWriter(graph, manifest.shortPromptWriter);
  applyH3PictureMentions(graph, manifest.inputs, invocation.inputs);
  applyH3LargeCanvas(graph);
  applyH3SourceSize(graph, values, manifest.controls, invocation.sourceSize);
  /* A builder that draws its own finish (image-graph-builders.ts) replaces the generic H3 hires finish. */
  if (!replacesH3HiresFinish(manifest.graphBuilder)) applyH3HiresFinish(graph);
  if (isOpenJutsuAdvanced(manifest.id)) {
    const ports = ["reference_image", "reference_image_2", "reference_image_3", "reference_image_4"];
    const filenames: string[] = [];
    let missing = false;
    for (const port of ports) {
      const filename = invocation.inputs[port];
      if (!filename) { missing = true; continue; }
      if (missing) throw new Error("Fill character references in order without empty slots.");
      filenames.push(filename);
    }
    const userText = String(values.prompt ?? values.roles ?? "");
    const roles = experimentalOpenJutsuRoles(userText,filenames.length);
    while (roles.length && !roles[roles.length - 1].trim()) roles.pop();
    graph = prepareOpenJutsuAdvancedCharacters(graph, filenames, roles);
    graph = addOpenJutsuUserInstruction(graph, userText, filenames.length);
    if (invocation.inputs[OPENJUTSU_SCENE_GUIDE]) addOpenJutsuSceneGuide(graph, filenames.length);
  }
  graph = applyGraphBuilder(graph, manifest, invocation, values);   // engine- and image-model-specific steps, named by the manifest (graph-builders.ts)
  if (manifest.continuesVideo) applyContinuationSize(graph, invocation.sourceSize);
  graph = applyStartColourHold(graph, manifest, invocation);
  if (invocation.audioPolicy === "mute") for (const node of Object.values(graph)) {
    if (node.class_type === "CreateVideo") delete node.inputs.audio;
  }
  /* Prompt shaping runs last: the HyperFlow packs rebuild their graph and their prompt after the template step. */
  applySaid(graph, invocation.said);   // the prompt interpreter's lines after the user's words
  applyH3VideoPrompt(graph, manifest, values, invocation.audioPolicy);
  if (manifest.speedContract && !cloud) graph = applySparseAttention(graph);
  if (manifest.keepsDraft && !cloud) graph = applyKeptDraft(graph, invocation.keptDraft);   //
  graphPolicy(graph);
  const resourceErrors=modelResourceErrors(manifest,route,graph);
  if(resourceErrors.length)throw new Error(resourceErrors.join(". "));
  return graph;
}

