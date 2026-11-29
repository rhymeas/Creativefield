// CreativeField: the local language model looks at a picture and answers (one place for every such question).
// Sorting a new reference (cf-refs.js) and describing a picture's light for the colour card (cf-describe.js) both
// ask through here, so they use the same installed model and the same wait behind a running render.

// Text models with vision that ComfyUI may hold, best first.
export const MODELS = ["qwen3.5_9b_prompt_upsampler_w4a8.safetensors", "qwen3.5_9b_w4a8_gptq.safetensors",
  "qwen3.5_9b_flux3_prompt_upsampler_w4a8.safetensors"];

let model;
export async function pickModel() {
  if (model !== undefined) return model;
  const info = await fetch("/object_info/CLIPLoader").then((r) => r.json()).catch(() => null);
  const names = info?.CLIPLoader?.input?.required?.clip_name?.[0] || [];
  model = MODELS.find((name) => names.includes(name)) || null;
  return model;
}

// The name LoadImage takes for an editor asset ({file, subfolder}, saved under ComfyUI's output folder).
export const imageName = (asset) => (asset.subfolder ? asset.subfolder + "/" : "") + asset.file + " [output]";

// The model's answer about one picture, or null when no model can see or it did not answer in time. It is queued
// in front, so it waits only for a render that is already running.
export async function askPicture(asset, system, prompt, maxLength = 120, wait = 5 * 60 * 1000) {
  const name = await pickModel();
  if (!name) return null;
  const graph = {
    "1": { class_type: "CLIPLoader", inputs: { clip_name: name, type: "minimax", device: "default" } },
    "2": { class_type: "PrimitiveStringMultiline", inputs: { value: system } },
    "3": { class_type: "TextGenerateV2", inputs: { clip: ["1", 0], prompt, max_length: maxLength,
      sampling_mode: "off", thinking: false, use_default_template: true, mtp: "auto", system_prompt: ["2", 0], "images.image1": ["10", 0] } },
    "4": { class_type: "PreviewAny", inputs: { source: ["3", 0] } },
    "10": { class_type: "LoadImage", inputs: { image: imageName(asset) } },
  };
  const sent = await fetch("/prompt", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: graph, front: true }) }).then((r) => r.json()).catch(() => ({}));
  if (!sent.prompt_id) return null;
  const until = Date.now() + wait;
  while (Date.now() < until) {
    await new Promise((done) => setTimeout(done, 800));
    const entry = (await fetch("/history/" + sent.prompt_id).then((r) => r.json()).catch(() => ({})))[sent.prompt_id];
    if (!entry) continue;
    if (entry.status?.status_str === "error") return null;
    const text = entry.outputs?.["4"]?.text?.[0];
    if (typeof text === "string") return text;
  }
  return null;
}
