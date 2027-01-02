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
/* Models of the featured tools that sit in their makers' own repositories, pinned to the revision that was checked.
   Terms: pi-H3, the 8 step adapter and the character swap adapter follow the MiniMax H3 community licence; SAM 2.1 and
   the Turbo v4 adapter are Apache-2.0. */
const at = (repo, revision, file) => [file, { repo, revision, path: file }];
Object.assign(EXACT, Object.fromEntries([
  at("Lakonik/pi-H3", "dc5e89e06d898f014f705e6b1108fa5b25f3b396", "pi_h3_1_5_4step_dwd_adapter_int8_convrot.safetensors"),
  at("lightx2v/Minimax-h3-Turbo", "ff0edf44b7a96e1b1b4a0c84287dfe9f6a7d133e", "minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors"),
  at("akatz-ai/MiniMax-H3-Character-Swap-LoRA", "2bc2ba34ec8b9f5bee7bddf33aa1522b8534a60f", "h3_character_swap_v1.5.safetensors"),
  at("larryvrh/MiniMax-H3-Turbo-Lora", "43a74557ac3f6539db8e0f2a959d03feb7a81480", "minimax_h3_turbo_v4_step600_ema.safetensors"),
  at("wertz6969/MOSSFET", "30755bde023fbbbe19dc7dd960628d15643a2df5", "mossfet_v2.safetensors"),
  at("Kijai/sam2-safetensors", "f885607d88bb3f9145efa49c3e3c50a9e5bf13eb", "sam2.1_hiera_tiny-fp16.safetensors"),
]));
/* The camera angles adapter (Apache-2.0): the publisher's step 1500 checkpoint, saved under the name the workflow loads. */
EXACT["qwen21_multiple_angles_v2.safetensors"] = { repo: "akhaliq/Qwen-Image-2.1-Multiple-Angles-LoRA", revision: "175b29b6eb41307473eebc363fca8fc198216b60",
  path: "checkpoints_v2/angles_v2_full_qwen21_multiple_angles_v2_qwen21_multiple_angles_v2_000001500.safetensors" };
/* Repositories whose publisher asks for a free Hugging Face sign-in. */
const GATED_REPOS = ["ideogram-ai/Ideogram-4.6-dev-Comfy", "black-forest-labs/flux-3-image-klein-comfy"];
/* Open copies of the very same bytes (SHA-256 compared 2026-12-21), tried in order when the publisher asks for a sign-in.
   Only copies that carry the publisher's licence and notice, as section 3 of Ideogram's Non-Commercial Model Agreement
   (9 December 2026) requires of anyone who passes the model on; copies without them are not listed. FLUX 3 Klein has none. */
const IDEOGRAM_TERMS = { name: "Ideogram Non-Commercial Model Agreement", url: "https://huggingface.co/ausboss/Ideogram-4.6-dev-Comfy/blob/460b90b26f1da1e2a15200b10e9d82925f5f192a/LICENSE" };
const MIRRORS = {
  "ideogram_4.6_int8_convrot.safetensors": { license: IDEOGRAM_TERMS, mirrors: [
    "https://huggingface.co/ausboss/Ideogram-4.6-dev-Comfy/resolve/460b90b26f1da1e2a15200b10e9d82925f5f192a/diffusion_models/ideogram_4.6_int8_convrot.safetensors",
    "https://huggingface.co/digitalartdynamics/facadelab-ideogram-4-6/resolve/ec3da50c10cb35f1505987057d85935993edfec6/ideogram-4.6-dev-comfy/diffusion_models/ideogram_4.6_int8_convrot.safetensors",
  ] },
  "qwen3vl_8b_ideogram_4.6_magic_prompt_lora_bf16.safetensors": { license: IDEOGRAM_TERMS, mirrors: [
    "https://huggingface.co/ausboss/Ideogram-4.6-dev-Comfy/resolve/460b90b26f1da1e2a15200b10e9d82925f5f192a/loras/qwen3vl_8b_ideogram_4.6_magic_prompt_lora_bf16.safetensors",
  ] },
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
  "https://github.com/Video-Rebirth/ComfyUI-HyperFlow-Flash": ["HyperFlowGGUFLoader", "HyperFlowSigmas", "HyperFlowLoader"],
  // pi-H3 (picture to video, the first choice of every new clip); Apache-2.0. Pinned in engine/engine-manifest.json.
  "https://github.com/Lakonik/ComfyUI-piFlow": ["Load LakonLab Adapter", "pi-Flow Scheduler", "DWD Decode"],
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
  /* Models the server itself loads (no manifest names them): the Film Studio reference analysis geometry model,
     DEFAULT_ANALYSIS_PARAMS in src/film-studio/analysis-contract.ts. */
  for (const name of ["moge_2_vitl_normal_fp16.safetensors"]) files.add(name);
  return { files, nodes };
}

const { files, nodes } = requiredModels();
const repos = [...(await api("https://huggingface.co/api/models?author=Comfy-Org&limit=500")).map((m) => m.id), ...EXTRA_REPOS];
const models = {};
// Preserve source revisions for workflow files with explicit hashes.
for (const [name, source] of Object.entries({
  "h3/adapter.safetensors": {
    "url": "https://huggingface.co/rhymeas/pi-H3-Lite-Qwen3-VL-4B-NF4/resolve/4d7a4f71fbe5fa817a125c2fbb78bbf0f19708a1/pi_h3_lite_qwen3vl_4b_text_adapter_bf16.safetensors",
    "bytes": 344197968,
    "sha256": "65304d4970e9f5b4bba2e9e2f0e4ad4e70f37397d36188402aa34624a3b26fa6"
  },
  "h3/student/config.json": {
    "url": "https://huggingface.co/rhymeas/pi-H3-Lite-Qwen3-VL-4B-NF4/resolve/4d7a4f71fbe5fa817a125c2fbb78bbf0f19708a1/qwen3vl_4b_nf4/config.json",
    "bytes": 2240,
    "sha256": "8c8d9f1ad5fb8525f4d0ad51c827dbeefe19d6fd183513b80100c52b74ed93af"
  },
  "h3/student/generation_config.json": {
    "url": "https://huggingface.co/rhymeas/pi-H3-Lite-Qwen3-VL-4B-NF4/resolve/4d7a4f71fbe5fa817a125c2fbb78bbf0f19708a1/qwen3vl_4b_nf4/generation_config.json",
    "bytes": 269,
    "sha256": "8469742d1fce0de951c8909b26a2c0c0d8490837ce476efb114da9e0cefc4d44"
  },
  "h3/student/merges.txt": {
    "url": "https://huggingface.co/rhymeas/pi-H3-Lite-Qwen3-VL-4B-NF4/resolve/4d7a4f71fbe5fa817a125c2fbb78bbf0f19708a1/qwen3vl_4b_nf4/merges.txt",
    "bytes": 1671839,
    "sha256": "599bab54075088774b1733fde865d5bd747cbcc7a547c5bc12610e874e26f5e3"
  },
  "h3/student/model.safetensors": {
    "url": "https://huggingface.co/rhymeas/pi-H3-Lite-Qwen3-VL-4B-NF4/resolve/4d7a4f71fbe5fa817a125c2fbb78bbf0f19708a1/qwen3vl_4b_nf4/model.safetensors",
    "bytes": 2874045883,
    "sha256": "4b664c55dbf417108d2452820b45af72a08eb01929ddfe35f03a068516a19b66"
  },
  "h3/student/preprocessor_config.json": {
    "url": "https://huggingface.co/rhymeas/pi-H3-Lite-Qwen3-VL-4B-NF4/resolve/4d7a4f71fbe5fa817a125c2fbb78bbf0f19708a1/qwen3vl_4b_nf4/preprocessor_config.json",
    "bytes": 390,
    "sha256": "27225450ac9c6529872ee1924fcb0962ff5634834f817040f444118116f4e516"
  },
  "h3/student/tokenizer_config.json": {
    "url": "https://huggingface.co/rhymeas/pi-H3-Lite-Qwen3-VL-4B-NF4/resolve/4d7a4f71fbe5fa817a125c2fbb78bbf0f19708a1/qwen3vl_4b_nf4/tokenizer_config.json",
    "bytes": 10868,
    "sha256": "c2da771801886ad9ae98181793ffd3dfb7f1af30f6f7c6a4e15d7dbba52e2399"
  },
  "h3/student/tokenizer.json": {
    "url": "https://huggingface.co/rhymeas/pi-H3-Lite-Qwen3-VL-4B-NF4/resolve/4d7a4f71fbe5fa817a125c2fbb78bbf0f19708a1/qwen3vl_4b_nf4/tokenizer.json",
    "bytes": 7032403,
    "sha256": "a5d85b6dcc535e6b93115a9ef287e6132fdbf30270da6218194ba742261173c7"
  },
  "h3/student/video_preprocessor_config.json": {
    "url": "https://huggingface.co/rhymeas/pi-H3-Lite-Qwen3-VL-4B-NF4/resolve/4d7a4f71fbe5fa817a125c2fbb78bbf0f19708a1/qwen3vl_4b_nf4/video_preprocessor_config.json",
    "bytes": 385,
    "sha256": "7768af27c1fafa9cc9011c1dc20067e03f8915e03b63504550e11d5066986d13"
  },
  "h3/student/vocab.json": {
    "url": "https://huggingface.co/rhymeas/pi-H3-Lite-Qwen3-VL-4B-NF4/resolve/4d7a4f71fbe5fa817a125c2fbb78bbf0f19708a1/qwen3vl_4b_nf4/vocab.json",
    "bytes": 2776833,
    "sha256": "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910"
  },
  "ID4.6_Up_lora.safetensors": {
    "url": "https://huggingface.co/Mayradai/ID4.6_Upscale_lora/resolve/77b2282c12e0a1102a1b9784c17119142e34b9a1/ID4.6_Up_lora.safetensors",
    "bytes": 99639576,
    "sha256": "ef9eb42d86ed5645d36a48113b1fa91ad2be775d247617a22453541e9eb9e374"
  },
  "looped-dit-b16.pt": {
    "url": "https://huggingface.co/sensenova/Looped-DiT-B16/resolve/7436a1994bc9d0d8d176525d0dad2be458fbe4df/looped-dit-b16.pt",
    "bytes": 1032626174,
    "sha256": "2da674002833ed6cb7a7e9cceb3a680700ca251d06b6d1b117e083b8c6811eba"
  },
  "flan-t5-large/config.json": {
    "url": "https://huggingface.co/google/flan-t5-large/resolve/0613663d0d48ea86ba8cb3d7a44f0f65dc596a2a/config.json",
    "bytes": 662,
    "sha256": "bfa5beeb5a4630a97f043f071b9b5d858c842604cff5db874680f33b56090c8c"
  },
  "flan-t5-large/spiece.model": {
    "url": "https://huggingface.co/google/flan-t5-large/resolve/0613663d0d48ea86ba8cb3d7a44f0f65dc596a2a/spiece.model",
    "bytes": 791656,
    "sha256": "d60acb128cf7b7f2536e8f38a5b18a05535c9e14c7a355904270e15b0945ea86"
  },
  "flan-t5-large/model.safetensors": {
    "url": "https://huggingface.co/google/flan-t5-large/resolve/0613663d0d48ea86ba8cb3d7a44f0f65dc596a2a/model.safetensors",
    "bytes": 3132668804,
    "sha256": "a9dd06ce490f139af36e9eb77dd3758b4fd07a08a73d5a1abe5ff2591e2d388e"
  },
  "moss-lab/kromoss_int8_convrot_OPD-priming.safetensors": {
    "url": "https://huggingface.co/lodestones/Kromoss/resolve/6aa0ae3503a073dc1b23d506a188972cc3cb8972/diffusion_models/kromoss_int8_convrot_OPD-priming.safetensors",
    "bytes": 5413698958,
    "sha256": "25adb080a562b0f47ed240ca3504c1c89512186d38dc43311e288b6ac0fd96dd"
  },
  "moss-lab/opd-priming-8-steps-dmd-lora_cfg-static_46000.safetensors": {
    "url": "https://huggingface.co/lodestones/Kromoss/resolve/6aa0ae3503a073dc1b23d506a188972cc3cb8972/experimental/opd-priming-8-steps-dmd-lora_cfg-static_46000.safetensors",
    "bytes": 1189176800,
    "sha256": "4f34b6b9d8e77facc53c005adc0cb116efff7b1f08a21d5d14fe26d8f8c74ba9"
  }
})) if (files.has(name)) models[name] = source;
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
for (const [name, { repo, path: file, revision = "main" }] of Object.entries(EXACT)) {
  if (!files.has(name)) continue;
  const folder = path.posix.dirname(file);
  const entry = (await api(`https://huggingface.co/api/models/${repo}/tree/${revision}${folder === "." ? "" : `/${folder}`}`)).find?.((item) => item.path === file);
  if (entry) models[name] = { url: `https://huggingface.co/${repo}/resolve/${revision}/${file}`, bytes: entry.size, ...(/^[0-9a-f]{64}$/.test(entry.lfs?.oid ?? "") ? { sha256: entry.lfs.oid } : {}) };
}
const release = await fetch(`https://api.github.com/repos/rhymeas/Creativefield/releases/tags/${HELPER_RELEASE}`, { headers: { "user-agent": "CreativeField-model-sources" } })
  .then((response) => (response.ok ? response.json() : { assets: [] }), () => ({ assets: [] }));
for (const [name, { asset, platform }] of Object.entries(HELPERS)) {
  const found = release.assets?.find((item) => item.name === asset);
  if (!files.has(name) || !found || !/^sha256:[0-9a-f]{64}$/.test(found.digest ?? "")) continue;
  models[name] = { url: found.browser_download_url, bytes: found.size, sha256: found.digest.slice(7), platform, executable: true };
}
for (const [name, source] of Object.entries(models)) {
  if (GATED_REPOS.some((repo) => source.url.startsWith(`https://huggingface.co/${repo}/`))) source.gated = true;
  Object.assign(source, MIRRORS[name]);
}
const nodeSources = {};
for (const [repo, classes] of Object.entries(NODE_PACKS)) for (const name of classes) if (nodes.has(name)) nodeSources[name] = { repo, ...(WITH[repo] ? { with: WITH[repo] } : {}) };

const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(OUT, `${JSON.stringify({ about: "Generated by scripts/model-sources.mjs. Where each required model file and custom node can be installed from.", models: sorted(models), nodes: sorted(nodeSources) }, null, 2)}\n`);
const missing = [...files].filter((name) => !models[name]).sort();
console.log(`${Object.keys(models).length} of ${files.size} model files have a public source; ${Object.keys(nodeSources).length} node classes have a repo.`);
if (missing.length) console.log(`Without a public source (manual):\n  ${missing.join("\n  ")}`);
