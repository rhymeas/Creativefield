/** Shared local Modify policy. Keep complete sheets together. Only scene placement
 * needs a cropped anchor. Rebuild helpers finish legacy two-stage jobs. */
import sharp from "sharp";
import type { Pool } from "pg";
import type { CapabilityBundle, CapabilityManifestV2, Invocation, SheetModifySnapshot, WorkerInventory } from "../src/capabilities/types";
import type { ApiGraph } from "../src/workflow/build";
import {supportsDetail} from "./prepare-image-graph";
import { canDrawSheet, characterSheetControls, characterSheetPrompt } from "../src/capabilities/character-sheet";
import { SHEET_HEAD } from "../src/capabilities/prompt-templates/character-sheet";
import { EDIT_SOURCE_FORMAT } from "../src/capabilities/edit-size";
import { capabilityReadiness } from "../src/capabilities/readiness";
import { qualifiesFor, routeTask } from "../src/capabilities/tasks";
import { isWorkerStoppedOnPurpose } from "./app-shutdown";
import { inventoryWhileRestarting } from "../src/capabilities/worker-restart-wait";
import { inspectCharacterReference, type CharacterReferenceAnalysis } from "./openjutsu-reference";
import { visionWorker } from "./reference-describe";
import type { Worker } from "./ai-text/local-comfy";

export const SHEET_MODIFY_MIN_ASPECT = 1.55;
const SHEET_CACHE_LIMIT = 128;
const sheetCache = new Map<string, CharacterReferenceAnalysis>();

const EXPLICIT_REBUILD_RE = /\b(?:character[\s-]?sheet|turnaround|reference\s+sheet|neutral\s+background|grey\s+backdrop|gray\s+backdrop|poses?\s+intact|all\s+three|three\s+panels)\b/i;
const SCENE_PLACEMENT_RE = /\b(?:standing\s+(?:on|in|at|by)|sitting\s+(?:on|in|at)|walking\s+(?:on|in|down|through)|running\s+(?:on|in|through)|(?:on|in|at)\s+(?:a|an|the)\s+(?:[\w-]+\s+){0,3}(?:field|pitch|court|beach|street|road|rooftop|stage|mountain|bridge|balcony|forest|park|caf[eé]|kitchen|room|office|city|alley|bar|restaurant|desert|garden|stadium|gym|warehouse|car|train)|instead\s+of\s+the\s+(?:flower|shop|street|stand|room|studio))\b/i;

export function clearSheetModifyCache(): void {
  sheetCache.clear();
}

/** True when a run is a regular Modify/Edit call eligible for automatic character-sheet handling. */
export function isSheetModifyCandidate(
  manifest: Pick<CapabilityManifestV2, "id" | "category" | "inputs" | "controls" | "tasks" | "role">,
  invocation: Pick<Invocation, "inputs" | "controls" | "sheetModify" | "sheetRebuild">,
  sourceMetadata?: Record<string, unknown> | null,
): boolean {
  if (manifest.category !== "image") return false;
  if (!(qualifiesFor(manifest, "image.edit") || qualifiesFor(manifest, "image.modify"))) return false;
  if (!manifest.inputs.some((input) => input.required && input.type === "image" && input.id === "source_image")) return false;
  if (!manifest.controls.some((control) => control.id === "prompt")) return false;
  if (invocation.inputs?.edit_mask || sourceMetadata?.intermediate === true) return false;
  if (invocation.sheetModify || invocation.sheetRebuild) return false;
  const prompt = String(invocation.controls?.prompt ?? "").trim();
  if (!prompt || prompt.includes(SHEET_HEAD)) return false;
  return true;
}

/** Decide whether to rebuild a 3-panel sheet after Stage 1 or return the edited single-person scene. */
export function sheetModifyMode(prompt: string): "rebuild" | "scene" {
  if (EXPLICIT_REBUILD_RE.test(prompt)) return "rebuild";
  if (SCENE_PLACEMENT_RE.test(prompt)) return "scene";
  return "rebuild";
}

/** Clean multi-panel wording out of Stage 1's prompt when editing a single cropped front-view anchor. */
export function anchorPromptForSheetModify(prompt: string, mode: "rebuild" | "scene"): string {
  if (mode === "scene") return prompt;
  let cleaned = prompt
    .replace(/,?\s*\bkeep\s+(?:the\s+)?(?:character[\s-]?sheet|turnaround(?:\s+sheet)?|reference\s+sheet|three[\s-]?panel\s+sheet)(?:\s+and\s+[^,.;]+)*\s*(?:intact|the\s+same)?/gi, "")
    .replace(/\b(?:character[\s-]?sheet|turnaround(?:\s+sheet)?|reference\s+sheet|all\s+three\s+panels?|three\s+panels?|multi[\s-]?view)\b/gi, "")
    .replace(/\s*,\s*,+/g, ", ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/[,;\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned && !/[.!?]$/.test(cleaned)) cleaned += ".";
  const anchorTail = "Single full-body front view of this one person on a plain mid-grey seamless backdrop, head to toe with both feet visible, neutral studio light, no split panels.";
  return cleaned ? `${cleaned} ${anchorTail}` : anchorTail;
}

/** Prepare Stage 1 controls: disable keep_unchanged on any model that exposes it, and for rebuild mode
 *  keep the cropped anchor fast (<= 2 MP), upright, and skip Stage 1 face-refine (Stage 2 refines the sheet). */
export function anchorControlsForSheetModify(
  manifest: Pick<CapabilityManifestV2, "controls">,
  controls: Record<string, unknown>,
  mode: "rebuild" | "scene",
): Record<string, unknown> {
  const next: Record<string, unknown> = {
    ...controls,
    prompt: anchorPromptForSheetModify(String(controls.prompt ?? ""), mode),
  };
  if (manifest.controls.some((c) => c.id === "keep_unchanged")) next.keep_unchanged = 0;
  if (mode !== "rebuild") return next;

  const aspect = manifest.controls.find((c) => c.id === "aspect_ratio");
  if (aspect?.options?.length) {
    if (aspect.options.includes(EDIT_SOURCE_FORMAT)) {
      next.aspect_ratio = EDIT_SOURCE_FORMAT;
    } else {
      const vertical = aspect.options.find((opt) => /^(?:2:3|3:4|9:16)/.test(String(opt)));
      if (vertical !== undefined) next.aspect_ratio = vertical;
    }
  }
  const mp = manifest.controls.find((c) => c.id === "megapixels");
  if (mp) {
    const requested = Number(controls.megapixels ?? mp.default ?? 2);
    const opts = (mp.options ?? []).map(Number).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
    if (opts.length) {
      const underTwo = opts.filter((n) => n <= 2);
      const cap = underTwo.length ? underTwo[underTwo.length - 1] : opts[0];
      if (!Number.isFinite(requested) || requested > cap) next.megapixels = cap;
    } else if (!Number.isFinite(requested) || requested > 2) {
      next.megapixels = 2;
    }
  }
  if (manifest.controls.some((c) => c.id === "refine_faces")) next.refine_faces = false;
  return next;
}

/** Bypass Ideogram46Snapback in any compiled graph so full-subject edits cannot restore old pixels. */
export function stripSnapback(graph: ApiGraph): ApiGraph {
  for (const [id, node] of Object.entries(graph)) {
    if (node.class_type !== "Ideogram46Snapback") continue;
    for (const other of Object.values(graph)) {
      for (const [field, value] of Object.entries(other.inputs)) {
        if (Array.isArray(value) && String(value[0]) === id) other.inputs[field] = node.inputs.image;
      }
    }
    delete graph[id];
  }
  return graph;
}

/** The general sheet template drops props. Keep the edited reference's grip and the requested object. */
export function sheetFromAnchor(prompt:string){
  const held=/\b(?:not|without|stop|no longer)\s+(?:holding|carrying)\b/i.test(prompt) ? undefined : prompt.match(/\b(?:holding|carrying)\s+([^,.;!\n]{1,90})/i)?.[1]
    ?.split(/\s+(?:instead of|rather than|while|and keep)\b/i)[0].trim();
  const grip=held ? 'holding '+held+' exactly as shown in @Image 1' : 'preserving any object held in @Image 1';
  return characterSheetPrompt({hasReference:true,subject:grip})
    .replace("arms at the sides, hands visible",()=>grip+", hands visible")
    .replace("Only props the person always carries","Keep all held objects from the reference")
    .replace("visible pores, age-true texture, one or two specific small imperfections","natural skin texture in soft light");
}

export type SheetAnchorResult =
  | { kind: "not-sheet" }
  | { kind: "sheet"; box: [number, number, number, number]; bytes: Buffer; width: number; height: number; mediaType: "image/png" };

export type DetectSheetDeps = {
  wholeSheet?: boolean;
  pool: Pool;
  workspaceId: string;
  assetId: string;
  sha256: string;
  metadata?: Record<string, unknown> | null;
  runWorker: { id: string; origin: string; api_prefix?: string | null };
  bytes: Buffer;
  signal?: AbortSignal;
  inspect?: (worker: Worker, png: Buffer, options: { signal?: AbortSignal; timeoutMs?: number }) => Promise<CharacterReferenceAnalysis>;
  findVisionWorker?: (pool: Pool, workspaceId: string, workerId?: string) => Promise<Worker | undefined>;
  freeWorker?: (worker: Worker) => Promise<void>;
};

function readCachedAnalysis(metadata: Record<string, unknown> | null | undefined, cacheKey: string): CharacterReferenceAnalysis | undefined {
  const cached = sheetCache.get(cacheKey);
  if (cached) return cached;
  const stored = metadata?.sheetAnalysis as Record<string, unknown> | undefined;
  if (!stored || typeof stored !== "object") return undefined;
  if (stored.kind === "single") return { kind: "single" };
  if (stored.kind === "ambiguous") return { kind: "ambiguous", reason: String(stored.reason ?? "ambiguous") };
  if (stored.kind === "repeated" && Array.isArray(stored.box) && stored.box.length === 4 && stored.box.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 1000)) {
    return { kind: "repeated", box: stored.box as [number, number, number, number] };
  }
  return undefined;
}

function writeMemoryCache(key: string, analysis: CharacterReferenceAnalysis): void {
  sheetCache.set(key, analysis);
  while (sheetCache.size > SHEET_CACHE_LIMIT) sheetCache.delete(sheetCache.keys().next().value!);
}

/** Detect whether the source image is a multi-view character sheet and crop its front full-body anchor.
 *  Never throws or fails a normal Modify run: any unavailable vision check returns `{ kind: "not-sheet" }`. */
export async function detectAndCropSheetAnchor(deps: DetectSheetDeps): Promise<SheetAnchorResult> {
  let oriented: { data: Buffer; info: { width: number; height: number } };
  try {
    const meta = await sharp(deps.bytes, { animated: false, failOn: "warning", limitInputPixels: 64 * 1024 * 1024 }).metadata();
    if (!meta.width || !meta.height) return { kind: "not-sheet" };
    const rotated = [5, 6, 7, 8].includes(meta.orientation ?? 1);
    const width = rotated ? meta.height : meta.width;
    const height = rotated ? meta.width : meta.height;
    if (width / height < SHEET_MODIFY_MIN_ASPECT && deps.metadata?.characterSheet !== true) return { kind: "not-sheet" };
    oriented = await sharp(deps.bytes, { animated: false, failOn: "warning", limitInputPixels: 64 * 1024 * 1024 }).rotate().png().toBuffer({ resolveWithObject: true });
  } catch {
    return { kind: "not-sheet" };
  }

  // A previously published sheet needs no vision worker when using the entire frame.
  if (deps.wholeSheet && deps.metadata?.characterSheet === true) {
    return { kind: "sheet", box: [0,0,1000,1000], bytes: oriented.data,
      width: oriented.info.width, height: oriented.info.height, mediaType: "image/png" };
  }
  const cacheKey = `${deps.workspaceId}|${deps.sha256}`;
  let analysis = readCachedAnalysis(deps.metadata, cacheKey);
  if (!analysis) {
    try {
      const vWorker = await (deps.findVisionWorker ?? visionWorker)(deps.pool, deps.workspaceId, deps.runWorker.id);
      if (!vWorker) return { kind: "not-sheet" };
      analysis = await (deps.inspect ?? inspectCharacterReference)(vWorker, oriented.data, { signal: deps.signal, timeoutMs: 45_000 });
      writeMemoryCache(cacheKey, analysis);
      void deps.pool.query(
        "UPDATE assets SET metadata=jsonb_set(COALESCE(metadata,'{}'::jsonb),'{sheetAnalysis}',$3::jsonb) WHERE workspace_id=$1 AND id=$2",
        [deps.workspaceId, deps.assetId, JSON.stringify(analysis)],
      ).catch(() => {});
      if (vWorker.origin !== deps.runWorker.origin) {
        const free = deps.freeWorker ?? (async (w: Worker) => {
          await fetch(`${w.origin}${w.api_prefix ?? ""}/free`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ unload_models: true, free_memory: true }),
            signal: AbortSignal.timeout(5_000),
          });
        });
        void free(vWorker).catch(() => {});
      }
    } catch (error) {
      console.warn(`[sheet-modify] ${deps.assetId}: vision check skipped: ${(error as Error)?.message ?? error}`);
      return { kind: "not-sheet" };
    }
  } else {
    writeMemoryCache(cacheKey, analysis);
  }

  if (analysis.kind !== "repeated") return { kind: "not-sheet" };
  const [l, t, r, b] = analysis.box;
  const { width, height } = oriented.info;
  if (deps.wholeSheet) return { kind: "sheet", box: analysis.box, bytes: oriented.data, width, height, mediaType: "image/png" };
  const marginX = Math.round(((r - l) * width) / 1000 * 0.02);
  const marginY = Math.round(((b - t) * height) / 1000 * 0.02);
  const left = Math.max(0, Math.floor((l * width) / 1000) - marginX);
  const top = Math.max(0, Math.floor((t * height) / 1000) - marginY);
  const right = Math.min(width, Math.ceil((r * width) / 1000) + marginX);
  const bottom = Math.min(height, Math.ceil((b * height) / 1000) + marginY);
  if (right <= left || bottom <= top) return { kind: "not-sheet" };
  const cropW = right - left;
  const cropH = bottom - top;
  const cropped = await sharp(oriented.data).extract({ left, top, width: cropW, height: cropH }).png().toBuffer();
  return { kind: "sheet", box: analysis.box, bytes: cropped, width: cropW, height: cropH, mediaType: "image/png" };
}

export type SheetRebuildTarget = {
  bundle: CapabilityBundle;
  routeId: string;
  workerId: string;
  inputs: Record<string, string>;
  controls: Record<string, string | number | boolean>;
};

function buildSheetRebuildControls(manifest: CapabilityManifestV2, seed: number): Record<string, string | number | boolean> {
  const controls: Record<string, string | number | boolean> = {
    ...characterSheetControls(manifest),
    prompt: characterSheetPrompt({ hasReference: true }),
  };
  if (manifest.controls.some((c) => c.id === "seed")) controls.seed = Number.isFinite(seed) && seed >= 0 ? Math.round(seed) : 42;
  if (manifest.controls.some((c) => c.id === "keep_unchanged")) controls.keep_unchanged = 0;
  if (manifest.controls.some((c) => c.id === "images")) controls.images = 1;
  return controls;
}

function buildSheetRebuildInputs(manifest: CapabilityManifestV2, anchorAssetId: string): Record<string, string> {
  const inputs: Record<string, string> = {};
  for (const input of manifest.inputs) {
    if (input.required && input.type === "image") inputs[input.id] = anchorAssetId;
  }
  return inputs;
}

/** Pick the best ready local workflow + worker for Stage 2's 3-panel character-sheet rebuild.
 *  For 2K FLUX.2 edits stay on the selected model. Otherwise prefers the app's canonical `image.sheet` route (`minimax-h3-image-edit`), falling back to
 *  Stage 1's own model if it can draw a 16:9 sheet from a reference image. */
export async function pickSheetRebuildTarget(
  pool: Pool,
  catalogue: CapabilityBundle[],
  run: { workspace_id: string; worker_id: string; invocation?: Pick<Invocation, "controls"> | null },
  stage1Manifest: CapabilityManifestV2,
  anchorAssetId: string,
): Promise<SheetRebuildTarget | undefined> {
  const workers = (await pool.query(
    "SELECT id,origin,enabled,kind,checked_at,inventory FROM workers WHERE workspace_id=$1 AND enabled=true AND kind='local'",
    [run.workspace_id],
  )).rows;
  const freshWorkers = workers.flatMap((worker) => {
    const inventory: WorkerInventory = structuredClone(worker.inventory ?? { online: false, nodes: [], models: [], credentials: [] });
    if (!worker.checked_at || Date.now() - new Date(worker.checked_at).getTime() > 5 * 60 * 1000) inventory.online = false;
    const restarting = isWorkerStoppedOnPurpose(worker.origin) ? undefined : inventoryWhileRestarting({ ...worker, inventory }, Date.now());
    if (restarting) Object.assign(inventory, restarting);
    if (!inventory.online) return [];
    return [{ id: String(worker.id), inventory }];
  });
  if (!freshWorkers.length) return undefined;

  const readyMatches: Array<{ bundle: CapabilityBundle; routeId: string; workerId: string }> = [];
  for (const bundle of catalogue) {
    const route = bundle.manifest.routes.find((r) => r.execution === "local_comfy" && r.implementation === "implemented");
    if (!route || !bundle.template) continue;
    const preferred = freshWorkers.find((w) => w.id === run.worker_id && capabilityReadiness(bundle.manifest, route.id, w.inventory).state === "ready");
    const chosen = preferred ?? freshWorkers.find((w) => capabilityReadiness(bundle.manifest, route.id, w.inventory).state === "ready");
    if (chosen) readyMatches.push({ bundle, routeId: route.id, workerId: chosen.id });
  }

  const seed = Number(run.invocation?.controls?.seed ?? 42);
  const selected = readyMatches.find(m=>m.bundle.manifest.id===stage1Manifest.id);
  const requested = Number(run.invocation?.controls?.megapixels);
  if(selected && supportsDetail(stage1Manifest) && canDrawSheet(stage1Manifest) && requested===4
      && stage1Manifest.controls.find(c=>c.id==="megapixels")?.options?.some(v=>Number(v)===requested)){
    const controls = buildSheetRebuildControls(stage1Manifest,seed);
    controls.megapixels=requested;
    controls.prompt=sheetFromAnchor(String(run.invocation?.controls?.prompt??""));
    if(stage1Manifest.controls.some(c=>c.id==="refine_faces"))controls.refine_faces=false;
    return {...selected,inputs:buildSheetRebuildInputs(stage1Manifest,anchorAssetId),controls};
  }
  const sheetRoute = routeTask("image.sheet", readyMatches.map((m) => m.bundle.manifest), ["source_image"]);
  if (sheetRoute) {
    const match = readyMatches.find((m) => m.bundle.manifest.id === sheetRoute.pack.id);
    if (match) {
      return {
        bundle: match.bundle,
        routeId: match.routeId,
        workerId: match.workerId,
        inputs: buildSheetRebuildInputs(match.bundle.manifest, anchorAssetId),
        controls: buildSheetRebuildControls(match.bundle.manifest, seed),
      };
    }
  }
  if (canDrawSheet(stage1Manifest)) {
    const fallback = readyMatches.find((m) => m.bundle.manifest.id === stage1Manifest.id);
    if (fallback) {
      return {
        bundle: fallback.bundle,
        routeId: fallback.routeId,
        workerId: fallback.workerId,
        inputs: buildSheetRebuildInputs(fallback.bundle.manifest, anchorAssetId),
        controls: buildSheetRebuildControls(fallback.bundle.manifest, seed),
      };
    }
  }
  return undefined;
}

export function buildSheetModifySnapshot(
  mode: SheetModifySnapshot["mode"],
  originalPrompt: string,
  sourceAssetId: string,
  box: [number, number, number, number],
  requestedMegapixels: unknown,
): SheetModifySnapshot {
  const mp = Number(requestedMegapixels);
  return {
    validationVersion: 1,
    contract: "sheet_modify_v1",
    mode,
    originalPrompt,
    sourceAssetId,
    box,
    ...(Number.isFinite(mp) && mp > 0 ? { requestedMegapixels: mp } : {}),
  };
}
