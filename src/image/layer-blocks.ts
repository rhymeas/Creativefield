/* The layer split's building blocks. Each block is one job on a picture, done by whichever model its task
   in the shared router (src/capabilities/tasks.ts, `image.layers.*`) lists first and is ready here:
     objects  find people, things and lettering as masks          (SAM 3)
     edges    soft edges for one object                          (BiRefNet)
     fill     fill a hole from its surroundings, no prompt        (LaMa)
     plate    remove inside a mask, aligned to the source        (FLUX 3 Klein preserve edit)
     draw     redraw the background, complete hidden parts       (the edit model)
   Every tool that splits a picture (FotoField's Decompose, Canvas) builds its runner here, so swapping the model behind
   one block changes it everywhere and nothing else. A pack can also join a block by declaring the block's function in
   its manifest `provides` (segment, remove, precision-edit): it then follows the router's list. */
import {taskPacks,type TaskId} from "../capabilities/tasks";
import type {Call,Run} from "../team/api";
import {runMaskedRemove} from "./editor/remove-run";
import type {DecomposeRunner} from "./layer-decompose-dom";
import type {ConceptAsker} from "./concepts-client";
import type {Box,QuickEditor} from "./quick-edit-client";
import {chosenPacks} from "./layer-block-choice";

export const LAYER_BLOCKS = {
  objects: "image.layers.objects",
  edges: "image.layers.edges",
  fill: "image.layers.fill",
  plate: "image.layers.plate",
  draw: "image.layers.draw",
} as const satisfies Record<string, TaskId>;
export type LayerBlock = keyof typeof LAYER_BLOCKS;

/** The manifest `provides` value that also puts a pack into a block, after the router's own list. */
const PROVIDES: Partial<Record<LayerBlock, string>> = { objects: "segment", fill: "remove", plate: "precision-edit" };

type Pack = { id: string; provides?: readonly string[]; trial?: boolean; tasks?: readonly string[]; role?: { task: string } };

/** Every pack a block may use, best first: the router's list (the pack under trial first, where it qualifies), then
 *  packs that declare the block's function. */
export function blockPacks(block: LayerBlock, catalogue: readonly Pack[]): string[] {
  const listed = [...taskPacks(LAYER_BLOCKS[block], catalogue)];
  const what = PROVIDES[block];
  const declared = what ? catalogue.filter(pack => pack.provides?.includes(what) && !listed.includes(pack.id)).map(pack => pack.id) : [];
  return [...listed, ...declared];
}

export type LayerBlocks<R> = Partial<Record<LayerBlock, R>>;

/** The packs of a block that are ready on this computer, best first. */
export function readyBlockPacks(block: LayerBlock, catalogue: readonly Pack[], routeFor: (id: string) => unknown): string[] {
  return blockPacks(block, catalogue).filter(id => routeFor(id) !== undefined);
}

/** The ready route of every block on this computer; `routeFor` turns a pack id into a route or undefined. A pack
 *  chosen for a block in Developer Mode (layer-block-choice.ts) comes first while it is ready; otherwise the list. */
export function layerBlocks<R>(catalogue: readonly Pack[], routeFor: (id: string) => R | undefined, chosen: Partial<Record<LayerBlock, string>> = chosenPacks()): LayerBlocks<R> {
  const blocks: LayerBlocks<R> = {};
  for (const block of Object.keys(LAYER_BLOCKS) as LayerBlock[]) {
    const listed = blockPacks(block, catalogue), pick = chosen[block];
    for (const id of pick && listed.includes(pick) ? [pick, ...listed.filter(one => one !== pick)] : listed) {
      const route = routeFor(id);
      if (route) { blocks[block] = route; break; }
    }
  }
  return blocks;
}

/** A route as the runner reads it: the manifest's controls and inputs. */
export type BlockRoute = { manifest: { id?: string; controls: readonly { id: string }[]; inputs: readonly { id: string; required?: boolean }[] } };

export type LayerRunDeps<R extends BlockRoute> = {
  blocks: LayerBlocks<R>;
  /** Runs one route and waits; null when the wait was abandoned. */
  runAndWait: (route: R, inputs: Record<string, string>, controls: Record<string, unknown>) => Promise<Run | null>;
  /** False once the screen closed: results that arrive later are dropped. */
  alive?: () => boolean;
  workspaceId: string;
  call: Call;
  /** The worker's word search (concepts-client.ts): the objects block asks it first, about 0.2 s a word instead of one
   *  queued SAM 3 run per prompt, and uses its route only when no worker here has it. */
  concepts?: ConceptAsker;
  /** The worker's warm edges and fill (quick-edit-client.ts,): asked first while the edges block is BiRefNet and
   *  the fill block LaMa (the models the helper holds), about 0.4 s instead of a 4-5 s queued run each. */
  quick?: QuickEditor;
};

/** The packs whose work the warm helper does with the same model, loader and code. */
export const QUICK_PACKS = { edges: "bg-remove-birefnet", fill: "remove-lama" } as const;

/** The word search answers for the objects block only while no other model was chosen for it: a chosen model is
 *  asked itself. */
export const usesWordSearch = (chosen: Partial<Record<LayerBlock, string>> = chosenPacks()): boolean => !chosen.objects;

/** Can this computer split a picture: something finds the objects and something draws the background. */
export const canSplit = <R>(blocks: LayerBlocks<R>): boolean => !!blocks.objects && !!blocks.draw;

/** The model calls of a Decompose runner; each tool adds how it uploads and loads pictures. */
export type LayerModels = Omit<DecomposeRunner, "uploadPng" | "loadRgba">;

/** Decompose's model calls from the blocks that are ready; null when objects or draw is missing. Optional blocks
 *  (edges, fill, plate) are left out when missing, and Decompose works without them, as before. */
export function layerRunner<R extends BlockRoute>(deps: LayerRunDeps<R>): LayerModels | null {
  const { objects, edges, fill, plate, draw } = deps.blocks;
  if (!objects || !draw) return null;
  const outputs = async (route: R, inputs: Record<string, string>, controls: Record<string, unknown> = {}) => {
    const done = await deps.runAndWait(route, inputs, controls);
    return !done || (deps.alive && !deps.alive()) || done.state !== "succeeded" ? null : done.output_ids;
  };
  const first = async (route: R, inputs: Record<string, string>, controls: Record<string, unknown> = {}) =>
    (await outputs(route, inputs, controls))?.[0] ?? null;
  const has = (route: R, control: string) => route.manifest.controls.some(one => one.id === control);
  const quickEdges = edges?.manifest.id === QUICK_PACKS.edges ? deps.quick : undefined;
  const quickFill = fill?.manifest.id === QUICK_PACKS.fill ? deps.quick : undefined;
  if (quickEdges || quickFill) deps.quick?.warm();
  return {
    runSegment: async (sourceId, prompt) =>
      (await deps.concepts?.(sourceId, prompt, { union: true }))?.[0] ?? first(objects, { source_image: sourceId }, { prompt }),
    ...(deps.concepts || has(objects, "individual_masks") ? {
      runInstances: async (sourceId: string, prompt: string, threshold?: number) => {
        const found = await deps.concepts?.(sourceId, prompt, threshold !== undefined ? { threshold } : {});
        if (found) return found;
        return has(objects, "individual_masks") ? outputs(objects, { source_image: sourceId },
          { prompt, individual_masks: true, ...(threshold !== undefined && has(objects, "threshold") ? { threshold } : {}) }) : null;
      },
    } : {}),
    ...(edges ? { runMatte: async (sourceId: string) =>
      (await quickEdges?.matte(sourceId)) ?? first(edges, { source_image: sourceId }) } : {}),
    /* The warm helper cuts the box from the stored picture itself: no crop is encoded and sent. */
    ...(quickEdges ? { runMatteIn: (sourceId: string, box: Box) => quickEdges.matte(sourceId, box) } : {}),
    ...(fill ? { runRemove: async (sourceId: string, maskId: string) =>
      (await quickFill?.fill(sourceId, maskId)) ?? first(fill, { source_image: sourceId, edit_mask: maskId }) } : {}),
    ...(plate ? {
      runMaskedPlate: (prefillId: string, maskId: string, prompt: string) =>
        runMaskedRemove({ precision: plate, workspaceId: deps.workspaceId, call: deps.call, runAndWait: deps.runAndWait }, prefillId, maskId, prompt),
    } : {}),
    runCleanPlate: (prefillId, prompt) => {
      const call = drawCall(draw, prefillId, prompt);
      return first(draw, call.inputs, call.controls);
    },
  };
}

/** One redraw on the draw block, as Decompose's plate and Modify's remove send it (src/image/editor/remove-selection.ts). */
export function drawCall(draw: BlockRoute, sourceId: string, prompt: string): { inputs: Record<string, string>; controls: Record<string, unknown> } {
  const has = (control: string) => draw.manifest.controls.some(one => one.id === control);
  const needsRef = draw.manifest.inputs.some(input => input.id === "reference_image" && input.required);
  /* No face pass: a background or a hidden part has no face to refine, and the search for one only cost time. */
  return {
    inputs: { source_image: sourceId, ...(needsRef ? { reference_image: sourceId } : {}) },
    controls: { prompt, ...(has("improve_prompt") ? { improve_prompt: false } : {}), ...(has("refine_faces") ? { refine_faces: false } : {}) },
  };
}
