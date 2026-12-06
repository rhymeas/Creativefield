/* Start-picture colour hold for any picture-to-video graph whose manifest asks for it (videoColour "hold_start").
   Every frame's colour statistics are matched to the start picture (core ColorTransfer, mkl in Lab, strength 0.85),
   the same step the HyperFlow builder adds for its own graph (hyperflow-quality.ts holdStartColour,: daytime
   clips drift teal-green or warm within 3-4 s). Off when an end picture is given: its colours may differ on purpose.
   pi-H3 picture to video declares it ( step 1; pi drifts warmer than HyperFlow,). */
import type {ApiGraph} from "../workflow/build";
import type {CapabilityManifestV2, Invocation} from "./types";

export const COLOUR_HOLD = {method: "mkl_lab", source_stats: "per_frame", strength: 0.85} as const;

export function applyStartColourHold(graph: ApiGraph, manifest: Pick<CapabilityManifestV2, "inputs" | "videoColour">, invocation: Pick<Invocation, "inputs">): ApiGraph {
  if (manifest.videoColour !== "hold_start") return graph;
  const start = manifest.inputs.find(port => port.id === "start_image" && port.type === "image")?.binding?.node;
  if (!start || !graph[start] || !invocation.inputs.start_image || invocation.inputs.end_image) return graph;
  const videos = Object.entries(graph).filter(([, node]) => node.class_type === "CreateVideo");
  videos.forEach(([id, node], index) => {
    const frames = node.inputs.images;
    if (!Array.isArray(frames)) return;
    const hold = videos.length === 1 ? "colour:hold" : `colour:hold:${index}`;
    graph[hold] = {class_type: "ColorTransfer", inputs: {image_target: frames, image_ref: [start, 0], ...COLOUR_HOLD}};
    graph[id].inputs.images = [hold, 0];
  });
  return graph;
}
