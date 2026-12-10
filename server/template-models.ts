/* What an official ComfyUI workflow template needs and whether "Try any model" offers it.
   Pure functions: the template index and template files come in, nothing is fetched or written here.
   Model files sit on template nodes as `properties.models: [{name, url, directory}]`, also inside
   `definitions.subgraphs[].nodes`. Only HTTPS files on huggingface.co are offered for download. */

export type TemplateModel = {name: string; url: string; directory: string};

/** One entry of the template index (worker /templates/index.json or the GitHub copy), with the fields the trial reads. */
export type TemplateIndexEntry = {name?: string; title?: string; description?: string; mediaType?: string; tags?: string[]; models?: string[];
  size?: number; openSource?: boolean; io?: {outputs?: Array<{mediaType?: string}>}};

type UiNode = {type?: string; properties?: {models?: Array<{name?: unknown; url?: unknown; directory?: unknown}>}};
type UiLike = {nodes?: UiNode[]; definitions?: {subgraphs?: Array<{id?: string; nodes?: UiNode[]}>}};

const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,120}$/;
/** A model file name without folders, and a ComfyUI model folder key. Anything else is not a file the trial writes. */
const FILE = /^[A-Za-z0-9][A-Za-z0-9_.+-]{0,200}$/;
const FOLDER = /^[a-z0-9_]{1,60}$/;
/** Nodes that never need a class on the worker. */
const VIRTUAL_NODES = new Set(["Note", "MarkdownNote", "PrimitiveNode", "Reroute"]);

/** A safe https address on huggingface.co itself (no other host, no credentials, no port). */
export function isHuggingFaceUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "huggingface.co" && !url.username && !url.password && !url.port;
  } catch { return false; }
}

function nodesOf(ui: UiLike): UiNode[] {
  return [...(ui.nodes ?? []), ...(ui.definitions?.subgraphs ?? []).flatMap(graph => graph.nodes ?? [])];
}

/** Every model file the template names, top level and subgraphs, once per folder and name. Entries without a name,
 *  address or folder are left out; `unsafe` counts them, so a template with such a file is not offered. */
export function templateModels(ui: unknown): {models: TemplateModel[]; unsafe: number} {
  const seen = new Map<string, TemplateModel>();
  let unsafe = 0;
  for (const node of nodesOf((ui ?? {}) as UiLike)) {
    for (const model of node.properties?.models ?? []) {
      const {name, url, directory} = model ?? {};
      if (typeof name !== "string" || typeof url !== "string" || typeof directory !== "string" || !FILE.test(name) || !FOLDER.test(directory) || name.includes("..")) { unsafe++; continue; }
      const key = `${directory}/${name}`;
      if (!seen.has(key)) seen.set(key, {name, url, directory});
    }
  }
  return {models: [...seen.values()], unsafe};
}

/** Node classes the template uses that the worker does not have (subgraph ids and notes are not classes). */
export function missingNodeClasses(ui: unknown, objectInfo: Record<string, unknown>): string[] {
  const graph = (ui ?? {}) as UiLike;
  const subgraphs = new Set((graph.definitions?.subgraphs ?? []).map(sub => sub.id).filter(Boolean) as string[]);
  const missing = new Set<string>();
  for (const node of nodesOf(graph)) {
    const type = node.type ?? "";
    if (type && !VIRTUAL_NODES.has(type) && !subgraphs.has(type) && !(type in objectInfo)) missing.add(type);
  }
  return [...missing];
}

export type CandidateCheck = {ok: true; models: TemplateModel[]} | {ok: false; reason: string};

/** Whether "Try any model" offers this template: open source, makes a picture, runs on local weights only, every
 *  model file on huggingface.co in a folder this worker has, and every node class installed. */
export function checkCandidate(entry: TemplateIndexEntry, ui: unknown, context: {hasFolder?: (directory: string) => boolean; objectInfo?: Record<string, unknown>} = {}): CandidateCheck {
  if (!entry.name || !NAME.test(entry.name)) return {ok: false, reason: "name"};
  if (entry.openSource !== true) return {ok: false, reason: "not open source"};
  if (entry.mediaType !== "image") return {ok: false, reason: "not an image template"};
  if ((entry.tags ?? []).includes("API")) return {ok: false, reason: "partner API"};
  if (entry.io?.outputs?.length && !entry.io.outputs.some(output => output.mediaType === "image")) return {ok: false, reason: "no image output"};
  if (!ui) return {ok: false, reason: "template file missing"};
  const {models, unsafe} = templateModels(ui);
  if (unsafe) return {ok: false, reason: "a model file without a safe name, address or folder"};
  if (!models.length) return {ok: false, reason: "no model files"};
  if (!models.every(model => isHuggingFaceUrl(model.url))) return {ok: false, reason: "a model file outside huggingface.co"};
  if (context.hasFolder && !models.every(model => context.hasFolder!(model.directory))) return {ok: false, reason: "a model folder this worker does not have"};
  if (context.objectInfo && missingNodeClasses(ui, context.objectInfo).length) return {ok: false, reason: "node classes this worker does not have"};
  return {ok: true, models};
}

/** Flattens the template index groups. */
export function indexEntries(index: unknown): TemplateIndexEntry[] {
  if (!Array.isArray(index)) return [];
  return (index as Array<{templates?: TemplateIndexEntry[]}>).flatMap(group => Array.isArray(group?.templates) ? group.templates : []);
}

/** A model a pack or trial needs: its file name and, when known, the folder. */
export type ModelUse = {name: string; location?: string};

const baseName = (name: string) => name.replace(/\\/g, "/").split("/").pop() ?? name;

/** The files a trial downloaded that no other pack needs, so Remove may delete them. A file stays when any other pack
 *  (native, imported or another trial) names a model with the same file name, whatever folder it names: a folder
 *  alias (clip/text_encoders, unet/diffusion_models) must never decide that a needed file goes. */
export function removableFiles<T extends {name: string}>(downloaded: readonly T[], others: readonly ModelUse[]): T[] {
  const needed = new Set(others.map(use => baseName(use.name).toLowerCase()));
  return downloaded.filter(file => !needed.has(baseName(file.name).toLowerCase()));
}

/** Every model file a catalogue's packs require (all routes). */
export function catalogueModelUses(manifests: ReadonlyArray<{id: string; routes: ReadonlyArray<{requirements?: ReadonlyArray<{kind: string; name: string; location?: string}>}>}>, except?: string): ModelUse[] {
  return manifests.filter(manifest => manifest.id !== except).flatMap(manifest => manifest.routes.flatMap(route => (route.requirements ?? [])
    .filter(requirement => requirement.kind === "model").map(requirement => ({name: requirement.name, location: requirement.location}))));
}
