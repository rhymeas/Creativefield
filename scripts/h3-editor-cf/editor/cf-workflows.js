// CreativeField: the app's own image workflows, run as the app runs them (user 2026-11-26: "use the standard
// CreativeField workflows, invent none"). apply.py copies native-workflows/<id>/manifest.json and template.api.json
// into cf-workflows/<id>/ beside this module. A run fills the manifest's bindings (controls and image inputs) and
// nothing else; an optional picture that is missing takes its loader out, as the app's omitWhenMissing does.

export const IMAGE = {
  h3: { title: "MiniMax H3 Image", ids: ["minimax-h3-image-t2i", "minimax-h3-image-edit"], least: 1 },
  klein: { title: "FLUX 3 Klein", ids: ["flux2-klein-t2i", "flux2-klein-edit"], least: 1 },
  qwen: { title: "Qwen Image 2.1", ids: ["qwen-image-21-t2i", "qwen-image-21-edit"], least: 2 },
};

// The ResolutionSelector's names for the project formats.
const ASPECTS = [["16:9", "16:9 (Widescreen)"], ["9:16", "9:16 (Portrait Widescreen)"], ["1:1", "1:1 (Square)"], ["4:3", "4:3 (Standard)"],
  ["3:4", "3:4 (Portrait Standard)"], ["3:2", "3:2 (Photo)"], ["2:3", "2:3 (Portrait Photo)"], ["21:9", "21:9 (Ultrawide)"]];
export function aspectName(w, h) {
  const ratio = w / h;
  return ASPECTS.map(([key, name]) => { const [a, b] = key.split(":").map(Number); return [Math.abs(Math.log(ratio / (a / b))), name]; })
    .sort((x, y) => x[0] - y[0])[0][1];
}

const cache = new Map();
export async function load(id) {
  if (!cache.has(id)) {
    cache.set(id, Promise.all(["manifest.json", "template.api.json"].map(async (file) => {
      const reply = await fetch(new URL("./cf-workflows/" + id + "/" + file, import.meta.url));
      if (!reply.ok) throw new Error("The workflow " + id + " is not installed in the editor; run scripts/h3-editor-cf/apply.py.");
      return reply.json();
    })).then(async ([manifest, template]) => ({ id, manifest, template: preferEncoder(template, ...(await encoders())) }))
      .catch((error) => { cache.delete(id); throw error; }));
  }
  return cache.get(id);
}

// The H3 32B text encoder the app prefers (native-workflows/h3-text-encoders.json,), as the server does
// (memory-guard.ts preferInstalledEncoder): a CLIPLoader naming any of them gets the first one this ComfyUI has.
let preferred = null;
function encoders() {
  preferred ||= Promise.all([
    fetch(new URL("./cf-workflows/h3-text-encoders.json", import.meta.url)).then((r) => (r.ok ? r.json() : { order: [] })).then((j) => j.order || []),
    fetch("/object_info/CLIPLoader").then((r) => (r.ok ? r.json() : {})).then((j) => j?.CLIPLoader?.input?.required?.clip_name?.[0] || []),
  ]).catch(() => [[], []]);
  return preferred;
}
export function preferEncoder(graph, order, installed) {
  const pick = order.find((name) => installed.includes(name));
  for (const node of Object.values(graph)) {
    if (pick && node.class_type === "CLIPLoader" && order.includes(node.inputs?.clip_name)) node.inputs.clip_name = pick;
  }
  return graph;
}

// Takes a node out and every input that read it.
export function drop(graph, node) {
  delete graph[node];
  for (const other of Object.values(graph)) {
    for (const [name, value] of Object.entries(other.inputs || {})) {
      if (Array.isArray(value) && value.length === 2 && value[0] === node) delete other.inputs[name];
    }
  }
}

// The template with its controls set from values ({prompt, seed, aspect_ratio, megapixels, ...}, unknown ids are
// skipped) and its image inputs set in order from images (uploaded names). A required picture that is missing throws.
export function fill(workflow, values, images = []) {
  const graph = JSON.parse(JSON.stringify(workflow.template));
  for (const control of workflow.manifest.controls || []) {
    if (control.binding && control.id in values && graph[control.binding.node]) graph[control.binding.node].inputs[control.binding.field] = values[control.id];
  }
  (workflow.manifest.inputs || []).filter((input) => input.type === "image").forEach((input, n) => {
    if (images[n]) graph[input.binding.node].inputs[input.binding.field] = images[n];
    else if (input.required) throw new Error(workflow.manifest.title + " needs " + input.label + ".");
    else drop(graph, input.binding.node);
  });
  return graph;
}

// The node whose pictures are the result.
export const saveNode = (graph) => Object.keys(graph).find((key) => /^SaveImage/.test(graph[key].class_type));
