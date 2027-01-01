/* Where "Try any model" reads its templates and what it offers. The worker serves the official ComfyUI
   templates itself (ComfyUI 0.48: GET /templates/index.json and /templates/<name>.json); the GitHub copy is the
   fallback. A template is offered when it passes checkCandidate (server/template-models.ts) and imports the same way a
   person's import does (server/workflow-import.ts): a picture out, a prompt in, only reviewed node classes. */
import {existsSync} from "node:fs";
import path from "node:path";
import type {CapabilityManifestV2} from "../src/capabilities/types";
import type {ObjectInfo, UiWorkflow} from "../src/workflow/ui-to-api";
import {TEMPLATE_ROOT} from "./comfy-templates";
import {answerError} from "./download-retry";
import {hubHeaders} from "./hf-access";
import {listedModels} from "./listed-models";
import {FOLDER_FALLBACK} from "./model-install";
import {checkCandidate, indexEntries, isHuggingFaceUrl, templateModels, type TemplateIndexEntry, type TemplateModel} from "./template-models";
import {previewWorkflowImport, type WorkflowImportPreview} from "./workflow-import";

const MAX_TEMPLATE_BYTES = 5_000_000;
const TEMPLATE_TTL_MS = 60 * 60_000;
const OBJECT_INFO_TTL_MS = 5 * 60_000;

export type Candidate = {name: string; title: string; description: string; bytes: number; models: string[]; thumbnail: string; installed: boolean};
export type Folders = {first: (key: string) => string | undefined; all: (key: string) => string[]; network?: (key: string) => boolean};
export type CandidateEntry = Candidate & {files: TemplateModel[]};

async function getJson<T>(url: string, ms = 30_000): Promise<T> {
  const response = await fetch(url, {signal: AbortSignal.timeout(ms), redirect: "error"});
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const text = await response.text();
  if (text.length > 20 * MAX_TEMPLATE_BYTES) throw new Error("too large");
  return JSON.parse(text) as T;
}

type Source = {at: number; index: TemplateIndexEntry[]; base: string; files: Map<string, Promise<unknown>>};
const sources = new Map<string, Promise<Source>>();

/** The template index, from the worker when it serves one, else GitHub. Kept for an hour per worker. */
async function source(origin: string): Promise<Source> {
  const cached = sources.get(origin);
  if (cached) {
    const value = await cached.catch(() => undefined);
    if (value && Date.now() - value.at < TEMPLATE_TTL_MS) return value;
  }
  const loading = (async () => {
    for (const base of [`${origin}/templates`, TEMPLATE_ROOT]) {
      try {
        const index = indexEntries(await getJson<unknown>(`${base}/index.json`));
        if (index.length) return {at: Date.now(), index, base, files: new Map()};
      } catch { /* the next source */ }
    }
    throw new Error("The ComfyUI template list is not answering right now.");
  })();
  sources.set(origin, loading);
  loading.catch(() => sources.delete(origin));
  return loading;
}

/** One template file (a ComfyUI UI workflow), from the same place as the index. */
export async function templateFile(origin: string, name: string): Promise<UiWorkflow | undefined> {
  const from = await source(origin);
  if (!from.index.some(entry => entry.name === name)) return undefined;
  let file = from.files.get(name);
  if (!file) {
    file = getJson<unknown>(`${from.base}/${encodeURIComponent(name)}.json`).catch(() => undefined);
    from.files.set(name, file);
  }
  const ui = await file;
  return ui && typeof ui === "object" && Array.isArray((ui as {nodes?: unknown}).nodes) ? ui as UiWorkflow : undefined;
}

export async function templateEntry(origin: string, name: string) {
  return (await source(origin)).index.find(entry => entry.name === name);
}

const objectInfos = new Map<string, {at: number; info: Promise<ObjectInfo>}>();
export async function objectInfo(origin: string, fresh = false): Promise<ObjectInfo> {
  const cached = objectInfos.get(origin);
  if (!fresh && cached && Date.now() - cached.at < OBJECT_INFO_TTL_MS) return cached.info;
  const info = getJson<ObjectInfo>(`${origin}/object_info`, 60_000);
  objectInfos.set(origin, {at: Date.now(), info});
  info.catch(() => objectInfos.delete(origin));
  return info;
}

/** Where ComfyUI keeps a folder's files, with the folders a node pack registers only once installed. */
export function folderList(folders: Folders, directory: string): string[] {
  const own = folders.all(directory);
  return own.length ? own : folders.all(FOLDER_FALLBACK[directory] ?? "");
}

/** The file on disk when it is already in one of the folder's places. One on a network drive is not seen here:
    ComfyUI's list says it is there (listed-models.ts). */
export function existingFile(folders: Folders, file: {name: string; directory: string}): string | undefined {
  return folderList(folders, file.directory).map(dir => path.join(dir, file.name)).find(candidate => existsSync(candidate));
}

/** The pack a template becomes: the import's own manifest, named as a trial, with the tasks it qualifies for and the
 *  input names the image screens use (source_image, reference_image...). */
export function trialManifest(preview: WorkflowImportPreview, input: {packId: string; title: string; name: string; url: string}): {manifest: CapabilityManifestV2; mapping: WorkflowImportPreview["mapping"]} {
  let images = 0;
  const rename = new Map<string, string>();
  for (const port of preview.manifest.inputs) if (port.type === "image") {
    images++;
    rename.set(port.id, images === 1 ? "source_image" : images === 2 ? "reference_image" : `reference_image_${images - 1}`);
  }
  const manifest: CapabilityManifestV2 = {
    ...preview.manifest,
    id: input.packId,
    version: "0.1.1",
    title: input.title,
    description: `Official ComfyUI template ${input.name}, set up by Try a model. The app keeps this exact revision.`,
    inputs: preview.manifest.inputs.map(port => ({...port, id: rename.get(port.id) ?? port.id})),
    tasks: [images ? "image.edit" : "image.create"],
    sources: [{url: input.url, observedAt: new Date().toISOString(), kind: "implementation"}],
  };
  const mapping = {...preview.mapping, inputs: preview.mapping.inputs.map(entry => ({...entry, port: rename.get(entry.port) ?? entry.port}))};
  return {manifest, mapping};
}

/** Imports a template like a person's import; undefined when it cannot become a picture pack with a prompt. */
export function previewTemplate(name: string, title: string, ui: UiWorkflow, info: ObjectInfo): WorkflowImportPreview | undefined {
  try {
    const preview = previewWorkflowImport({name, label: title, ui, objectInfo: info});
    if (preview.manifest.outputs[0]?.type !== "image") return undefined;
    if (!preview.manifest.controls.some(control => control.id === "prompt")) return undefined;
    if (preview.manifest.inputs.some(port => port.type !== "image")) return undefined;
    return preview;
  } catch { return undefined; }
}

const lists = new Map<string, {at: number; list: Promise<CandidateEntry[]>}>();

/** Every template this worker can try, smallest first. `thumbnail` is built by the caller's route prefix. */
export async function trialCandidates(origin: string, folders: Folders, thumbnail: (name: string) => string): Promise<CandidateEntry[]> {
  const cached = lists.get(origin);
  let list = cached && Date.now() - cached.at < OBJECT_INFO_TTL_MS ? cached.list : undefined;
  if (!list) {
    list = (async () => {
      const [from, info] = await Promise.all([source(origin), objectInfo(origin)]);
      /* A folder ComfyUI keeps on a network drive is still one of its folders: the download then says why it cannot. */
      const listed = listedModels(origin), known = new Set<string>();
      const hasFolder = (directory: string) => known.has(directory) || folderList(folders, directory).length > 0;
      const entries = from.index.filter(entry => entry.openSource === true && entry.mediaType === "image" && !(entry.tags ?? []).includes("API"));
      const out: CandidateEntry[] = [];
      for (let at = 0; at < entries.length; at += 16) {
        await Promise.all(entries.slice(at, at + 16).map(async entry => {
          const ui = await templateFile(origin, entry.name!).catch(() => undefined);
          for (const model of ui ? templateModels(ui).models : []) if (await listed.knows(model.directory)) known.add(model.directory);
          const check = checkCandidate(entry, ui, {hasFolder, objectInfo: info as Record<string, unknown>});
          if (!check.ok || !previewTemplate(entry.name!, entry.title ?? entry.name!, ui!, info)) return;
          out.push({name: entry.name!, title: entry.title ?? entry.name!, description: entry.description ?? "", bytes: Number(entry.size) > 0 ? Number(entry.size) : 0,
            models: (entry.models ?? []).filter(model => typeof model === "string"), thumbnail: "", installed: false, files: check.models});
        }));
      }
      return out.sort((a, b) => (a.bytes || Infinity) - (b.bytes || Infinity) || a.name.localeCompare(b.name));
    })();
    lists.set(origin, {at: Date.now(), list});
    list.catch(() => lists.delete(origin));
  }
  /* Installed is read on every call: files come and go with trials and installs. */
  const listed = listedModels(origin);
  return Promise.all((await list).map(async entry => ({...entry, thumbnail: thumbnail(entry.name),
    installed: (await Promise.all(entry.files.map(async file => !!existingFile(folders, file) || await listed.has(file.directory, file.name)))).every(Boolean)})));
}

const links = new Map<string, {at: number; map: Promise<Map<string, TemplateModel>>}>();

/** Every model file an official template links to, by file name: where a setup file finds a file's download. */
export async function templateModelLinks(origin: string): Promise<Map<string, TemplateModel>> {
  const cached = links.get(origin);
  if (cached && Date.now() - cached.at < TEMPLATE_TTL_MS) return cached.map;
  const map = (async () => {
    const from = await source(origin), out = new Map<string, TemplateModel>();
    const names = from.index.map(entry => entry.name).filter((name): name is string => !!name);
    for (let at = 0; at < names.length; at += 16) {
      await Promise.all(names.slice(at, at + 16).map(async name => {
        const ui = await templateFile(origin, name).catch(() => undefined);
        if (ui) for (const model of templateModels(ui).models) if (!out.has(model.name)) out.set(model.name, model);
      }));
    }
    return out;
  })();
  links.set(origin, {at: Date.now(), map});
  map.catch(() => links.delete(origin));
  return map;
}

/** The size of one Hugging Face file without downloading it: the hub answers HEAD with X-Linked-Size. */
export async function remoteSize(url: string, signal: AbortSignal): Promise<number> {
  if (!isHuggingFaceUrl(url)) throw new Error("Only files on huggingface.co are downloaded.");
  const first = await fetch(url, {method: "HEAD", redirect: "manual", headers: hubHeaders(url), signal});
  if (first.status === 401 || first.status === 403) throw answerError(first);
  const linked = Number(first.headers.get("x-linked-size"));
  if (linked > 0) return linked;
  if (first.ok) { const length = Number(first.headers.get("content-length")); if (length > 0) return length; }
  /* Not an LFS file: follow the redirect without the token (fetch drops it on another host). */
  const followed = await fetch(url, {method: "HEAD", redirect: "follow", headers: {"user-agent": "CreativeField"}, signal});
  const length = Number(followed.headers.get("content-length"));
  if (followed.ok && length > 0) return length;
  throw new Error(`Hugging Face did not say how large ${url.split("/").pop()?.split("?")[0]} is. Try again later.`);
}
