/** Kept drafts: a HyperFlow draft keeps the latents it was sampled in on its worker, and a 2K made from that
 *  draft redraws those latents instead of sampling the draft again, as the Film Studio's finals do (cf_fromdraft.py).
 *  The 2K is then the approved draft itself, sharper, and saves the draft's sampling time.
 *
 *  Both nodes come from the H3 editor pack on the worker (comfyui-h3-editor by igorls): H3SaveHold writes the sampled
 *  latent, picture and sound, as fp16 safetensors inside ComfyUI's output folder; H3HoldLatent (our Film Studio patch,
 *  scripts/h3-editor-cf/cf_fromdraft.py) reads it back as one H3 latent. The server decides which applies to a run
 *  (server/kept-draft.ts) and records it as `invocation.keptDraft`; this step only rewrites the graph. */
import type {ApiGraph} from "../workflow/build";

export type KeptDraft = {
  /** Save this draft's latents under this id. */
  save?: string;
  /** Redraw the latents another draft saved under this id instead of sampling (only when they are on this worker). */
  load?: string;
};

export const HOLD_FOLDER = "ComfyField/holds";
/** The only paths the hold nodes may touch (graph policy): one run's id, in the holds folder. */
export const HOLD_FILE = /^ComfyField\/holds\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:hold\.safetensors|mp4)$/;
export const holdSaveFile = (id: string) => `${HOLD_FOLDER}/${id}.hold.safetensors`;
/** H3HoldLatent is given the take's video name and reads `<name>.hold.safetensors` beside it (holds.py hold_path). */
export const holdLoadFile = (id: string) => `${HOLD_FOLDER}/${id}.mp4`;

/** The draft sampler every HyperFlow flash graph decodes its picture and sound from. */
const SAMPLER = "10";
const LOADER = "kept:latent", SAVER = "kept:save";
const reads = (value: unknown, id: string, slot?: number) =>
  Array.isArray(value) && value.length === 2 && value[0] === id && (slot === undefined || value[1] === slot);

export function applyKeptDraft(graph: ApiGraph, kept: KeptDraft | undefined): ApiGraph {
  if (!kept || !graph[SAMPLER]) return graph;
  const others = Object.entries(graph).filter(([id]) => id !== SAMPLER);
  if (kept.load) {
    // Only the sampler's first output is the sampled latent; a graph reading anything else of it samples as before.
    if (others.some(([, node]) => Object.values(node.inputs).some(value => reads(value, SAMPLER) && !reads(value, SAMPLER, 0)))) return graph;
    graph[LOADER] = {class_type: "H3HoldLatent", inputs: {file: holdLoadFile(kept.load), which: "video", frames: 0}};
    for (const [, node] of others) for (const [field, value] of Object.entries(node.inputs)) if (reads(value, SAMPLER, 0)) node.inputs[field] = [LOADER, 0];
    // The draft's two sampling passes no longer feed anything; ComfyUI would skip them, they go so the graph says so.
    const first = graph[SAMPLER].inputs.latent_image;
    delete graph[SAMPLER];
    if (Array.isArray(first) && typeof first[0] === "string" && first[0] !== LOADER && graph[first[0]]?.class_type.startsWith("SamplerCustom")
      && !Object.values(graph).some(node => Object.values(node.inputs).some(value => reads(value, first[0] as string)))) delete graph[first[0]];
    return graph;
  }
  // Only a draft keeps its latents: its picture is decoded straight from the sampler, with no finish stage after it.
  const draft = !graph["finish:up"] && others.some(([, node]) => node.class_type === "VAEDecode" && reads(node.inputs.samples, SAMPLER, 0));
  if (kept.save && draft) graph[SAVER] = {class_type: "H3SaveHold", inputs: {latent: [SAMPLER, 0], file: holdSaveFile(kept.save)}};
  return graph;
}
