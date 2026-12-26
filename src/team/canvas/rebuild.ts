import {mapPictureMentions} from "../prompt-reference";
/** Pure 1-click "Rebuild block" from any Canvas output (run record or embedded PNG recipe).
 *  Zero hardcoded workflow IDs: infers block kind and controls strictly from manifest schema and invocation. */
import type { CapabilityManifestV2 } from "../../capabilities/types";
import type { Run } from "../api";
import type { PngRecipe } from "../png-recipe";
import {
  BLOCK_SIZE,
  GAP,
  MAX_INPUTS,
  addItems,
  connect,
  free,
  isMedia,
  mediaSize,
  newItemId,
  type BlockItem,
  type BlockType,
  type Board,
  type MediaItem,
  type MediaKind,
} from "./board";
import { blockControls } from "./blocks";

export function mentionsToCanvas(prompt: string): string {
  return mapPictureMentions(prompt,slot=>`@${slot}`);
}

/** Infer Canvas BlockType from manifest outputs, category, inputs and controls — never by workflow ID. */
export function inferBlockTypeFromRun(
  run: Pick<Run, "invocation">,
  manifest?: CapabilityManifestV2,
): BlockType {
  const inputs = Object.entries(run.invocation?.inputs ?? {}).filter(
    ([, id]) => typeof id === "string" && !!id,
  );
  const hiddenMaskId = run.invocation?.maskReviewSnapshot?.maskAssetId;
  const visible = inputs.filter(([, id]) => id !== hiddenMaskId);
  const hasVideoIn = visible.some(([port]) => /video|clip/i.test(port));
  const hasImageIn = visible.some(([port]) => !/video|clip|audio|mask/i.test(port));

  if (manifest) {
    if (manifest.category === "3d") return "make3d";
    const outputsVideo = manifest.outputs.some(o => o.type === "video");
    if (outputsVideo) {
      if (hasVideoIn && hasImageIn) {
        return manifest.category === "replacement" ? "animate" : "iterate";
      }
      if (hasVideoIn) return "extend";
      return "animate";
    }
    if (manifest.controls.some(c => c.id === "train_steps")) return "style";
    if (hasImageIn) return "modify";
    return "create";
  }

  if (hasVideoIn && hasImageIn) return "iterate";
  if (hasVideoIn) return "extend";
  if (hasImageIn) return "modify";
  return "create";
}

function visibleRunInputEntries(run: Pick<Run, "invocation">): Array<{ kind: MediaKind; assetId: string }> {
  const hiddenId =
    run.invocation?.maskReviewSnapshot?.mode === "automatic_edit"
      ? run.invocation.maskReviewSnapshot.maskAssetId
      : undefined;
  const seen = new Set<string>();
  const out: Array<{ kind: MediaKind; assetId: string }> = [];
  for (const [port, value] of Object.entries(run.invocation?.inputs ?? {})) {
    if (typeof value !== "string" || !value || value === hiddenId || seen.has(value)) continue;
    seen.add(value);
    const kind: MediaKind = /video|clip/i.test(port) ? "video" : "image";
    out.push({ kind, assetId: value });
    if (out.length >= MAX_INPUTS) break;
  }
  return out;
}

function pickQuickParams(
  run: Pick<Run, "invocation">,
  manifest?: CapabilityManifestV2,
): Record<string, string | number | boolean> {
  const controls = run.invocation?.controls ?? {};
  const allowed = manifest ? new Set(blockControls(manifest).map(c => c.id)) : null;
  const params: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(controls)) {
    if (key === "prompt" || key === "seed" || key === "noise_seed") continue;
    if (allowed && !allowed.has(key)) continue;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      params[key] = value;
    }
  }
  return params;
}

export function rebuildBlockFromRun(
  board: Board,
  anchor: MediaItem,
  run: Pick<Run, "capability_id" | "invocation">,
  catalogue: readonly CapabilityManifestV2[],
): { board: Board; blockId: string; createdMediaIds: string[] } {
  const manifest = catalogue.find(m => m.id === run.capability_id);
  const blockType = inferBlockTypeFromRun(run, manifest);
  const rawPrompt = String(run.invocation?.controls?.prompt ?? "");
  const prompt = mentionsToCanvas(rawPrompt);
  const params = pickQuickParams(run, manifest);

  let next = board;
  const inputEntries = visibleRunInputEntries(run);
  const wiredIds: string[] = [];
  const createdMediaIds: string[] = [];

  // Place rebuilt block to the left-bottom / clear space near anchor (so it mirrors source -> block -> output).
  const preferredBlock = free(next, {
    x: anchor.x - BLOCK_SIZE.w - GAP,
    y: anchor.y,
    ...BLOCK_SIZE,
  });

  let inputY = preferredBlock.y;
  for (const entry of inputEntries) {
    const existing = next.items.find(
      (item): item is MediaItem => isMedia(item) && item.assetId === entry.assetId,
    );
    if (existing) {
      wiredIds.push(existing.id);
      continue;
    }
    const dim = mediaSize(entry.kind === "video" ? 16 / 9 : 1);
    const id = newItemId("m");
    const spot = free(next, {
      x: preferredBlock.x - dim.w - GAP,
      y: inputY,
      ...dim,
    });
    inputY = spot.y + spot.h + GAP / 2;
    const tile: MediaItem = { id, kind: entry.kind, assetId: entry.assetId, ...spot };
    next = addItems(next, [tile]);
    wiredIds.push(id);
    createdMediaIds.push(id);
  }

  const blockId = newItemId("b");
  const block: BlockItem = {
    id: blockId,
    kind: "block",
    block: blockType,
    prompt,
    params,
    runs: [],
    ...preferredBlock,
  };
  next = addItems(next, [block]);
  for (const fromId of wiredIds) next = connect(next, fromId, blockId);
  return { board: next, blockId, createdMediaIds };
}

export function rebuildBlockFromPngRecipe(
  board: Board,
  anchor: MediaItem,
  recipe: PngRecipe,
): { board: Board; blockId: string } {
  const spot = free(board, {
    x: anchor.x - BLOCK_SIZE.w - GAP,
    y: anchor.y,
    ...BLOCK_SIZE,
  });
  const blockId = newItemId("b");
  const params: Record<string, string | number | boolean> = {};
  if (recipe.aspectRatio) params.aspect_ratio = recipe.aspectRatio;
  const block: BlockItem = {
    id: blockId,
    kind: "block",
    block: "create",
    prompt: mentionsToCanvas(recipe.prompt),
    params,
    runs: [],
    ...spot,
  };
  return { board: addItems(board, [block]), blockId };
}
