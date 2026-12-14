// Builds native-workflows/model-sources.json: for every model file a workflow requires, where it can be downloaded,
// its size and its SHA-256, read from the publishers' Hugging Face repositories. Re-run it after adding a workflow:
//
//   node scripts/model-sources.mjs            (writes the file, lists files without a public source)
//
// Sources are the official repackaged ComfyUI repositories (every Comfy-Org repo) plus the model makers' own repos
// below. A file that is in none of them (for example a local conversion) stays out and keeps its manual instructions.
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(root, "native-workflows", "model-sources.json");
const EXTRA_REPOS = ["VideoRebirthAI/hyperflow-h3-flash", "ideogram-ai/Ideogram-4.6-dev-Comfy", "lllyasviel/Annotators", "black-forest-labs/flux-3-image-klein-comfy",
  /* The MiniMax H3 latent upscaler's original publisher (Apache-2.0); later repos are copies or fine-tunes of it. */
  "LBH-123-AI/Minimax_h3_latent_Upscaler",
  /* CreativeField's own Fibo prompt writer (Qwen3-VL-2B distilled from Fibo's 8B writer, Apache-2.0;). */
  "rhymeas/CreativeField-Fibo-Writer-2B"];
/* Gated repositories hide their file hashes from the public API: SHA-256 measured on the downloaded files (Ideogram
   2026-12-09, FLUX 3 Klein 2026-12-10; sizes equal to the repository's). */
const GATED_SHA256 = {
  "flux3-image-klein-int8-convrot.safetensors": "847d8933548afd93df4af2cac2498e70891bf28d9dae06d695f536992e168fe2",
  "qwen3.5_9b_flux3_prompt_upsampler_w4a8.safetensors": "e5d85a7421d197bf5a12474511936ecabce19a833252f16e9310a983194a4458",
  "ideogram_4.6_int8_convrot.safetensors": "065b12b2ccd96cf7a79a89d8bb8bd932e7fd756b24ed249c980d1a712042d5af",
  "qwen3vl_8b_ideogram_4.6_magic_prompt_lora_bf16.safetensors": "6619532aa6cd3ee869a5efeb7f808b35fbdf48c0e96e52bcba24fdcedf2670c0",
};
/* Files a workflow names with their folder (a model kept as several files, read by our own pack): the requirement
   name -> the repository and the path inside it. SAM 2.1 small as ONNX for the part grid (scripts/part-grid/onnx_engine.py). */
const SAM21_ONNX = "onnx-community/sam2.1-hiera-small-ONNX";
const EXACT = {
  ...Object.fromEntries(["vision_encoder_int8.onnx", "vision_encoder_int8.onnx_data", "prompt_encoder_mask_decoder.onnx", "prompt_encoder_mask_decoder.onnx_data"]
    .map((file) => [`sam2.1-hiera-small-onnx/onnx/${file}`, { repo: SAM21_ONNX, path: `onnx/${file}` }])),
  /* SAM 3 quantized for sam3.cpp by its author (scripts/part-grid/concepts.py, the word search helper). */
  "sam3cpp/sam3-q4_0.ggml": { repo: "PABannier/sam3.cpp", path: "sam3-q4_0.ggml" },
};
/* The word search helper's programs, one per system, built by .github/workflows/sam3serve.yml and published as a
   GitHub release of this repository; size and SHA-256 come from GitHub's asset digest. Raise the number after a
   new build of the helper. */
const HELPER_RELEASE = "v0.0.0-sam3serve.1";
const HELPERS = {
  "sam3cpp/bin/sam3serve.exe": { asset: "sam3serve-windows-x64-cuda13.exe", platform: "win32-x64" },
  "sam3cpp/bin/sam3serve": { asset: "sam3serve-macos-arm64", platform: "darwin-arm64" },
};
/* Custom node packs by the node class names they provide; installed with git into ComfyUI's custom_nodes.
   WITH lists packs a pack needs beside it (HyperFlow loads GGUF files through ComfyUI-GGUF). */
const WITH = { "https://github.com/Video-Rebirth/ComfyUI-HyperFlow-Flash": ["https://github.com/city96/ComfyUI-GGUF"] };
const NODE_PACKS = {
  "https://github.com/city96/ComfyUI-GGUF": ["UnetLoaderGGUF", "UnetLoaderGGUFAdvanced", "CLIPLoaderGGUF", "DualCLIPLoaderGGUF"],
  "https://github.com/Video-Rebirth/ComfyUI-HyperFlow-Flash": ["HyperFlowGGUFLoader", "HyperFlowSigmas"],
};

const api = async (url) => {
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(url, { headers: { "user-agent": "CreativeField-model-sources" } });
    if (response.ok) return response.json();
    if (response.status === 404 || response.status === 401) return [];
    await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
  }
  return [];
};

function requiredModels() {
  const files = new Set(), nodes = new Set();
  for (const pack of readdirSync(path.join(root, "native-workflows"))) {
    const file = path.join(root, "native-workflows", pack, "manifest.json");
    if (!existsSync(file)) continue;
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    for (const route of manifest.routes ?? []) for (const need of route.requirements ?? []) {
      if (need.kind === "model" && need.name) files.add(need.name);
      if (need.kind === "node" && need.name) nodes.add(need.name);
    }
  }
  return { files, nodes };
}

const { files, nodes } = requiredModels();
const repos = [...(await api("https://huggingface.co/api/models?author=Comfy-Org&limit=500")).map((m) => m.id), ...EXTRA_REPOS];
const models = {};
for (const repo of repos) {
  const tree = await api(`https://huggingface.co/api/models/${repo}/tree/main?recursive=1`);
  for (const entry of Array.isArray(tree) ? tree : []) {
    if (entry.type !== "file") continue;
    const name = path.posix.basename(entry.path);
    if (!files.has(name) || models[name]) continue;
    models[name] = {
      url: `https://huggingface.co/${repo}/resolve/main/${entry.path.split("/").map(encodeURIComponent).join("/")}`,
      bytes: entry.size,
      // A gated repository (Ideogram 4.6) answers with a masked oid ("****"); then the hash measured on the download is used.
      ...(/^[0-9a-f]{64}$/.test(entry.lfs?.oid ?? "") ? { sha256: entry.lfs.oid } : GATED_SHA256[name] ? { sha256: GATED_SHA256[name] } : {}),
    };
  }
}
for (const [name, { repo, path: file }] of Object.entries(EXACT)) {
  if (!files.has(name)) continue;
  const folder = path.posix.dirname(file);
  const entry = (await api(`https://huggingface.co/api/models/${repo}/tree/main${folder === "." ? "" : `/${folder}`}`)).find?.((item) => item.path === file);
  if (entry) models[name] = { url: `https://huggingface.co/${repo}/resolve/main/${file}`, bytes: entry.size, ...(/^[0-9a-f]{64}$/.test(entry.lfs?.oid ?? "") ? { sha256: entry.lfs.oid } : {}) };
}
const release = await fetch(`https://api.github.com/repos/rhymeas/Creativefield/releases/tags/${HELPER_RELEASE}`, { headers: { "user-agent": "CreativeField-model-sources" } })
  .then((response) => (response.ok ? response.json() : { assets: [] }), () => ({ assets: [] }));
for (const [name, { asset, platform }] of Object.entries(HELPERS)) {
  const found = release.assets?.find((item) => item.name === asset);
  if (!files.has(name) || !found || !/^sha256:[0-9a-f]{64}$/.test(found.digest ?? "")) continue;
  models[name] = { url: found.browser_download_url, bytes: found.size, sha256: found.digest.slice(7), platform, executable: true };
}
const nodeSources = {};
for (const [repo, classes] of Object.entries(NODE_PACKS)) for (const name of classes) if (nodes.has(name)) nodeSources[name] = { repo, ...(WITH[repo] ? { with: WITH[repo] } : {}) };

const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(OUT, `${JSON.stringify({ about: "Generated by scripts/model-sources.mjs. Where each required model file and custom node can be installed from.", models: sorted(models), nodes: sorted(nodeSources) }, null, 2)}\n`);
const missing = [...files].filter((name) => !models[name]).sort();
console.log(`${Object.keys(models).length} of ${files.size} model files have a public source; ${Object.keys(nodeSources).length} node classes have a repo.`);
if (missing.length) console.log(`Without a public source (manual):\n  ${missing.join("\n  ")}`);
