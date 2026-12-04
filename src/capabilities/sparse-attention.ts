import type {ApiGraph} from "../workflow/build";

/** Faster HyperFlow drafts: ComfyUI core's block-sparse attention (comfy_extras/nodes_sparse_attention.py,
 *  "Model Sparse Attention", sol-attn) skips the attention blocks that barely matter. Training-free.
 *  The first 35 % of denoising stays dense: at 20 % a run through a crowd (night-market check, 2026-12-03) opened the
 *  start picture's closed jacket for the first second; at 35 % it matches the dense clip, and the later steps still
 *  take ~4.9 s instead of ~8 s (1024x576 5 s draft 95 s -> 79 s on the RTX 4090). The text/audio/reference rows and
 *  the generated audio stay exact (`exact_kv_and_rows`), so sound is unchanged. Opted in per workflow by the
 *  manifest's `speedContract`. */
export const SPARSE_ATTENTION_NODE = "speed:sparse-attention";
export const SPARSE_ATTENTION_INPUTS = {
  selection: "sol-attn", "selection.tau": 1.3, start_percent: 0.35, end_percent: 1,
  dense_blocks: "", min_tokens: 12288, extra_tokens: 256, sink_conditioning: "exact_kv_and_rows", verbose: false,
} as const;
const LOADERS = new Set(["HyperFlowLoader", "HyperFlowGGUFLoader"]);
/** Nodes that keep the plain model: sigmas only read the noise schedule, and the Deno tiled finish sampler refuses
 *  core sparse attention ("not supported by the tiled sampler yet", run 2026-12-03), so the upscale finish stays dense. */
const KEEP_DENSE = new Set(["HyperFlowSigmas", "DenoMiniMaxH3TiledSampler"]);

/** Put one sparse-attention patch behind the HyperFlow loader and point the draft samplers at it. Pure: returns a copy. */
export function applySparseAttention(source: ApiGraph): ApiGraph {
  const graph = structuredClone(source);
  const loaders = Object.entries(graph).filter(([, node]) => LOADERS.has(node.class_type)).map(([id]) => id);
  if (loaders.length !== 1) throw new Error("Sparse attention needs exactly one HyperFlow loader");
  const [loader] = loaders;
  graph[SPARSE_ATTENTION_NODE] = {class_type: "BlockSparseAttention", inputs: {model: [loader, 0], ...SPARSE_ATTENTION_INPUTS}};
  for (const [id, node] of Object.entries(graph)) {
    if (id === SPARSE_ATTENTION_NODE || KEEP_DENSE.has(node.class_type)) continue;
    const model = node.inputs.model;
    if (Array.isArray(model) && model[0] === loader && model[1] === 0) node.inputs.model = [SPARSE_ATTENTION_NODE, 0];
  }
  return graph;
}
