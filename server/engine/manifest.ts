/* The two files that define what a CreativeField version installs (, rule 3 of the
   creativefield-architecture skill):

   engine/engine-manifest.json   the engine: Python, PyTorch, one pinned ComfyUI commit, pinned node packs,
                                 and CreativeField's own packs (shipped in scripts/, pinned by the app version).
   engine/model-catalog.json     hardware tiers and starter packs. A pack names native workflows per tier;
                                 the files, sizes and hashes come from native-workflows/model-sources.json
                                 through the workflows' own manifests, so a file is described in one place.

   Nothing is installed from anywhere else: no branch names, no unpinned clones. */
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {z} from "zod";

const commit = z.string().regex(/^[0-9a-f]{40}$/, "a full 40-character commit");
const httpsRepo = z.string().regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/, "an https GitHub address without .git");

/** Which PyTorch build a computer gets. `mps` is Apple Silicon; `cpu` exists so the engine starts, never for renders. */
export const TORCH_TARGETS = ["win32-nvidia", "linux-nvidia", "darwin-arm64"] as const;
export type TorchTarget = typeof TORCH_TARGETS[number];

const thirdParty = z.object({name: z.string().regex(/^[\w.-]+$/), repo: httpsRepo, commit}).strict();

export const engineManifestSchema = z.object({
  schema: z.literal(1),
  /** Engine id, date based: a new id means a new runtime folder beside the old one. */
  engine: z.string().regex(/^\d{4}\.\d{1,2}\.\d+$/),
  python: z.string().regex(/^3\.\d{1,2}$/),
  uv: z.string().regex(/^\d+\.\d+\.\d+$/),
  /** SHA-256 of the uv download per system (from the release's .sha256 files), checked before it runs. */
  uvSha256: z.record(z.enum(TORCH_TARGETS), z.string().regex(/^[0-9a-f]{64}$/)),
  torch: z.record(z.enum(TORCH_TARGETS), z.object({
    packages: z.array(z.string().regex(/^[\w-]+==[\w.+]+$/, "name==exact.version")).min(1),
    index: z.string().url().startsWith("https://").optional(),
  }).strict()),
  comfyui: z.object({repo: httpsRepo, tag: z.string().regex(/^v\d+\.\d+\.\d+$/), commit}).strict(),
  nodes: z.array(z.object({
    name: z.string().regex(/^[\w.-]+$/),
    repo: httpsRepo,
    commit,
    /** Only these systems get the pack (NVIDIA-only packs must not break a Mac). Unset: all. */
    only: z.array(z.enum(TORCH_TARGETS)).min(1).optional(),
  }).strict()),
  /** CreativeField's own node packs. They ship inside the app (scripts/<pack>), so the app version is their pin;
      server/engine/own-packs.ts places them into custom_nodes under `name` and re-places them when their files
      change. `provides`: the node classes the pack registers; `folders`: model folders it registers; `everywhere`: a pack
      that changes how ComfyUI itself works (the text step), placed into every ComfyUI the app knows, not only where a
      tool's Install put it. */
  ownNodes: z.array(z.object({
    name: z.string().regex(/^[\w.-]+$/),
    path: z.string().regex(/^scripts\/[a-z0-9-]+$/, "a folder under scripts/"),
    provides: z.array(z.string().regex(/^CreativeField\w+$/)).min(1),
    folders: z.array(z.string().regex(/^[a-z0-9_]+$/)).optional(),
    everywhere: z.boolean().optional(),
    cudaRuntime: z.string().regex(/^onnxruntime-gpu==\d+\.\d+\.\d+$/).optional(),
  }).strict()).default([]),
  /** The Film Studio's editor (H3 Editor by Igor LS, GPL-3.0) and the node packs its renders use. Fetched from their
      own repositories at install time, never shipped; server/engine/film-studio-pack.ts puts CreativeField's additions
      on the editor (scripts/h3-editor-cf/apply.py) and places everything beside the engine or a connected ComfyUI. */
  filmStudio: z.object({
    editor: thirdParty,
    packs: z.array(thirdParty),
    /** CreativeField's own packs (ownNodes) the editor's renders use. */
    own: z.array(z.string()),
  }).strict().optional(),
}).strict().superRefine((value, context) => {
  const names = [...value.nodes, ...value.ownNodes, ...(value.filmStudio ? [value.filmStudio.editor, ...value.filmStudio.packs] : [])].map(node => node.name.toLowerCase());
  names.forEach((name, index) => { if (names.indexOf(name) !== index) context.addIssue({code: "custom", path: ["nodes", index, "name"], message: `Node pack ${name} is listed twice.`}); });
  value.filmStudio?.own.forEach((name, index) => { if (!value.ownNodes.some(pack => pack.name === name)) context.addIssue({code: "custom", path: ["filmStudio", "own", index], message: `${name} is not one of CreativeField's own packs.`}); });
});
export type EngineManifest = z.infer<typeof engineManifestSchema>;

export const TIERS = ["S", "A", "B", "C"] as const;
export type Tier = typeof TIERS[number];
/** Tiers that render on this computer; C runs in the cloud and installs no models. */
export const LOCAL_TIERS = ["S", "A", "B"] as const;

const workflowId = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
export const modelCatalogSchema = z.object({
  schema: z.literal(1),
  tiers: z.array(z.object({
    id: z.enum(TIERS),
    /** Lowest graphics memory in GB (Apple: unified memory) for this tier. */
    minVramGb: z.number().nonnegative(),
    minRamGb: z.number().nonnegative(),
    /** Unified-memory Macs need more than a card with the same number. */
    minUnifiedGb: z.number().nonnegative(),
    hint: z.string().min(1),
    /** The Film Studio's film model renders on a card of this tier. Without it the setup adds no editor and Film
        Studio offers no film model download; the tier's hint says why. */
    film: z.boolean().optional(),
  }).strict()).length(TIERS.length),
  packs: z.array(z.object({
    id: z.string().regex(/^[a-z][a-z0-9-]*$/),
    title: z.string().min(1),
    summary: z.string().min(1),
    /** Native workflow ids per tier. A tier left out means the pack is not offered there. */
    workflows: z.partialRecord(z.enum(LOCAL_TIERS), z.array(workflowId).min(1)),
    /** Offered as a choice at the first setup (server/engine/starter-packs.ts). */
    starter: z.boolean().optional(),
    /** The choice that is offered first and picked until the person picks another. */
    recommended: z.boolean().optional(),
    /** Packs downloaded before this one when it is chosen (Video brings Pictures: a clip starts from a picture). */
    with: z.array(z.string()).optional(),
  }).strict()).min(1),
}).strict().superRefine((value, context) => {
  value.packs.forEach((pack, index) => pack.with?.forEach((id, at) => { if (!value.packs.some(other => other.id === id && other.id !== pack.id)) context.addIssue({code: "custom", path: ["packs", index, "with", at], message: `No other pack is called ${id}.`}); }));
  TIERS.forEach((id, index) => { if (value.tiers[index]?.id !== id) context.addIssue({code: "custom", path: ["tiers", index], message: `Tiers are listed S, A, B, C.`}); });
  for (let index = 1; index < value.tiers.length; index++)
    if (value.tiers[index].minVramGb > value.tiers[index - 1].minVramGb) context.addIssue({code: "custom", path: ["tiers", index, "minVramGb"], message: "Each tier needs no more memory than the one above it."});
});
export type ModelCatalog = z.infer<typeof modelCatalogSchema>;

const engineFile = (name: string) => fileURLToPath(new URL(`../../engine/${name}`, import.meta.url));
const readJson = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

export function loadEngineManifest(file = engineFile("engine-manifest.json")): EngineManifest {
  return engineManifestSchema.parse(readJson(file));
}
export function loadModelCatalog(file = engineFile("model-catalog.json")): ModelCatalog {
  return modelCatalogSchema.parse(readJson(file));
}
