/* Quick upscale, one tile: what the request asks the model for, and how its answer becomes the tile's patch at the
   target size. The planning and the feathering live in quick-upscale.ts; the loop over tiles stays in ImageEditor. */
import type {CapabilityManifestV2} from "../../capabilities/types";
import {blankCanvas} from "./bitmaps";
import type {QuickTile} from "./quick-upscale";

export const QUICK_UPSCALE_PROMPT = "Rebuild only this tile section as a photorealistic, high-detail image. Use the reference image as the whole-frame context: preserve the exact composition, framing, lighting, colours and identity, but replace blur, mush and compression with clean natural micro-detail, sharp realistic textures and crisp edges. Do not add, remove or move objects. If this tile is mostly flat colour or a smooth gradient, keep it clean and do not invent texture or details.";

/** The controls for one tile. `plain` is the plain AI upscaler (scale only); every other engine redraws the tile. */
export function quickTileControls(manifest: CapabilityManifestV2, plain: boolean, tile: QuickTile, factor: 2 | 4): Record<string, unknown> {
  const control = (id: string) => manifest.controls.find(item => item.id === id);
  const controls: Record<string, unknown> = control("prompt") ? {prompt: QUICK_UPSCALE_PROMPT} : {};
  if (control("denoise")) controls.denoise = 0.3;
  /* Speed: the smallest size that still covers the tile at its target resolution (usually 1 MP, not 2),
     and fewer steps, since the model refines a picture it is given instead of inventing one. */
  const megapixels = control("megapixels");
  if (megapixels) {
    const options = (megapixels.options ?? []).map(Number).filter(Number.isFinite).sort((x, y) => x - y);
    const need = tile.source.w * tile.source.h * factor * factor / 1e6;
    controls.megapixels = options.find(option => option >= need) ?? options[options.length - 1] ?? 2;
  }
  /* A refinement needs half the steps of a fresh picture (Fibo: 4 of 8, 18 s per 1024 tile instead of 35 s, with
     more detail and closer to the original than Z-Image); the ancestral sampler keeps the texture natural and the
     prompt goes in as written, not rewritten by the model's prompt helper. */
  const steps = control("steps");
  if (!plain && steps) controls.steps = Math.max(steps.min ?? 1, Math.round(Number(steps.default ?? 16) / 2));
  if (control("sampler")?.options?.includes("euler_ancestral")) controls.sampler = "euler_ancestral";
  if (control("improve_prompt")) controls.improve_prompt = false;
  /* A snapback that puts unchanged areas back would put the blurry original back over the redraw (Ideogram 4.6):
     the detail transfer (quick-detail-transfer.ts) already keeps the original's colour and light. */
  if (control("keep_unchanged")) controls.keep_unchanged = 0;
  // The tile's detail is transferred by the app; a face refine on the tile as well overdrew eyes and lips.
  if (control("refine_faces")) controls.refine_faces = false;
  if (control("aspect_ratio")?.options?.includes("Same as Picture 1")) controls.aspect_ratio = "Same as Picture 1";
  if (plain) controls.scale_by = factor === 4 ? 1 : 0.5;
  return controls;
}

/** The answer drawn at the tile's target size. Some edit models answer with the whole frame even when only a tile is
 *  wanted (`wholeFrameAllowed`: they had the frame as context); then only the region of this tile is kept. */
export function tilePatch(answer: CanvasImageSource & {width: number; height: number}, tile: QuickTile, factor: number, doc: {width: number; height: number}, wholeFrameAllowed: boolean): HTMLCanvasElement {
  const patch = blankCanvas(tile.source.w * factor, tile.source.h * factor);
  const context = patch.getContext("2d")!;
  if (wholeFrameAllowed && Math.abs(answer.width / answer.height - doc.width / doc.height) < 0.06) {
    context.drawImage(answer,
      tile.source.x / doc.width * answer.width, tile.source.y / doc.height * answer.height,
      tile.source.w / doc.width * answer.width, tile.source.h / doc.height * answer.height,
      0, 0, patch.width, patch.height);
  } else {
    context.drawImage(answer, 0, 0, patch.width, patch.height);
  }
  return patch;
}
