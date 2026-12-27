/* Engine-specific graph work, one entry per builder (, user 2026-12-05: "modular, so a model upgrade is no
   big challenge any more"). A manifest names its builder in `graphBuilder`; compile.ts calls it without knowing the
   engine. A new or upgraded video model adds an entry here and names it in its manifest; no pack-id checks elsewhere.
   The HyperFlow entries carry exactly the steps compile.ts ran by pack id before (compiled graphs unchanged). */
import type {ApiGraph} from "../workflow/build";
import type {CapabilityManifestV2, Invocation} from "./types";
import {buildHyperflowFirstLastFinish, buildHyperflowQuality, selectHyperflowTextFinish, type HyperflowQuality} from "./hyperflow-quality";
import {h3Frames} from "./timing";
import {buildPiQuality, fitPiStart, type PiQuality} from "./pi-quality";
import {deliverAt} from "./video-deliver";
import {DELIVER_FINISH} from "./finish-size";
import {IMAGE_GRAPH_BUILDERS} from "./image-graph-builders";
import {REFERENCE_PORTS} from "./reference-ports";
import {drawEdgeInMask} from "./edge-in-mask";

export type GraphBuilderContext = {
  manifest: Pick<CapabilityManifestV2, "inputs"> & Partial<Pick<CapabilityManifestV2, "controls">>;
  invocation: Pick<Invocation, "inputs"> & Partial<Pick<Invocation, "sourceSize">>;
  values: Record<string, unknown>;
};
type GraphBuilder = (graph: ApiGraph, context: GraphBuilderContext) => ApiGraph;

const REFERENCE_SLOTS = REFERENCE_PORTS;

/** HyperFlow's reference node packs connected pictures in order: keep the prompt's picture numbers aligned when a
 *  reference is missing from the middle of the tray, and name the roles of the extra pictures. */
function alignPictureNumbers(graph: ApiGraph, inputs: Record<string, string>): ApiGraph {
  const positions = new Map<number, number>([[1, 1]]);
  let next = 2;
  for (let i = 0; i < REFERENCE_SLOTS.length; i++) if (inputs[REFERENCE_SLOTS[i]]) positions.set(i + 2, next++);
  let prompt = String(graph["5"].inputs.prompt).replace(/<Picture\s+(\d+)>/gi, (match, number: string) => {
    const position = positions.get(Number(number));
    return position === undefined ? match : `<Picture ${position}>`;
  });
  if (next > 2) {
    const references = Array.from({length: next - 2}, (_, index) => `<Picture ${index + 2}>`).join(", ");
    prompt += `\n\nReference roles: <Picture 1> is the primary scene and composition. ${references} are supplementary references for the changes requested above, not replacement scenes. Follow the user's explicit instructions when they request a scene or composition change.`;
  }
  graph["5"].inputs.prompt = prompt;
  return graph;
}

/** HyperFlow's picture graph with its quality branch (draft, upscale, HD upscale, detail). */
const hyperflowPicture = (holdColour: boolean): GraphBuilder => (graph, {manifest, invocation, values}) => buildHyperflowQuality(graph, {
  quality: String(values.quality ?? "upscale") as HyperflowQuality,
  image: invocation.inputs.start_image,
  endImage: manifest.inputs.some(port => port.id === "end_image") ? invocation.inputs.end_image : undefined,
  prompt: String(graph["5"].inputs.prompt),
  seed: Number(graph["8"].inputs.noise_seed),
  width: Number(graph["5"].inputs.width),
  height: Number(graph["5"].inputs.height),
  seconds: Number(graph["5"].inputs.length),
  holdColour,
});

/** HyperFlow text and first+last graphs take seconds and draw H3's 24 fps frame grid. */
const h3FrameGrid = (graph: ApiGraph): ApiGraph => {
  graph["5"].inputs.length = h3Frames(Number(graph["5"].inputs.length), 24);
  return graph;
};

export const GRAPH_BUILDERS = {
  hyperflow_picture_v1: (graph, context) => hyperflowPicture(true)(alignPictureNumbers(graph, context.invocation.inputs), context),
  hyperflow_effects_v1: hyperflowPicture(false),
  hyperflow_text_v1: (graph, {values}) => {
    if ((values.quality ?? "normal") !== "normal") throw new Error("Upscale requires the HyperFlow Deno workflow");
    return h3FrameGrid(graph);
  },
  hyperflow_text_finish_v1: (graph, {values}) => selectHyperflowTextFinish(h3FrameGrid(graph), values.quality === "hd-upscale" ? "hd-upscale" : "upscale"),
  hyperflow_first_last_v1: graph => h3FrameGrid(graph),
  hyperflow_first_last_finish_v1: (graph, {values}) => buildHyperflowFirstLastFinish(h3FrameGrid(graph), String(values.quality ?? "hd-upscale") as "upscale" | "hd-upscale"),
  /** pi-H3 picture to video on the ladder: the start picture cut to the shape, then the draft, or the draft drawn again
   *  at 2K by pi itself (pi-quality.ts). */
  pi_picture_v1: (graph, {values}) => buildPiQuality(fitPiStart(graph), String(values.quality ?? "normal") as PiQuality),
  /** Qwen masked edit: a material drop keeps the edit inside its mask while it is drawn (edge-in-mask.ts). */
  qwen_edge_in_mask_v1: (graph, {invocation, values}) => drawEdgeInMask(graph, values.edge_in_mask === true, invocation.sourceSize),
  /** Image models ( step 1b): reference packing, mention style and finish per model (image-graph-builders.ts). */
  ...IMAGE_GRAPH_BUILDERS,
} satisfies Record<string, GraphBuilder>;

export type GraphBuilderId = keyof typeof GRAPH_BUILDERS;
export const isGraphBuilderId = (id: unknown): id is GraphBuilderId => typeof id === "string" && Object.hasOwn(GRAPH_BUILDERS, id);

/** 1080p (video-tiers.json deliver) is the engine's own 2K redraw ("hd-upscale"), then scaled down (video-deliver.ts):
 *  the builders only ever see the redraw. */
export function applyGraphBuilder(graph: ApiGraph, manifest: GraphBuilderContext["manifest"] & Pick<CapabilityManifestV2, "graphBuilder">, invocation: GraphBuilderContext["invocation"], values: Record<string, unknown>): ApiGraph {
  if (!manifest.graphBuilder) return graph;
  if (!isGraphBuilderId(manifest.graphBuilder)) throw new Error(`Unknown graph builder: ${String(manifest.graphBuilder)}`);
  const deliver = values.quality === DELIVER_FINISH;
  const built = GRAPH_BUILDERS[manifest.graphBuilder](graph, {manifest, invocation, values: deliver ? {...values, quality: "hd-upscale"} : values});
  return deliver ? deliverAt(built, {width: Number(values.width), height: Number(values.height)}) : built;
}
