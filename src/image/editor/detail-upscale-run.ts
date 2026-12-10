/* Detailed 2x upscale of a whole picture or layer (Layers menu: Upscale image 2x, Upscale selected layer 2x; user
   2026-12-10: the plain ESRGAN result was crunchy). The same steps as the detailed Quick upscale, over the whole canvas
   in document pixels instead of the visible area: tiles of about 1 MP, each redrawn about 4 MP by the detail model,
   only its fine detail kept over the original's colour and light (quick-detail-transfer.ts), seams feathered. */
import type {CapabilityManifestV2} from "../../capabilities/types";
import {blankCanvas} from "./bitmaps";
import {detailPatch} from "./quick-detail-transfer";
import {DETAIL_TILE_PX, detailShare, featherTile, MIN_DETAIL_SHARE, planQuickTiles, tileDetail} from "./quick-upscale";
import {quickTileControls, tilePatch} from "./quick-upscale-tile";

type Picture = CanvasImageSource & {width: number; height: number};
export type DetailUpscaleDeps = {
  manifest: CapabilityManifestV2;
  /** Uploads one tile and returns its asset id. */
  upload: (tile: HTMLCanvasElement, index: number) => Promise<string>;
  /** Runs the detail model on one tile; undefined when the editor went away or the run was stopped. */
  redraw: (assetId: string, controls: Record<string, unknown>) => Promise<{state: string; output_ids: string[]; error?: string | null} | null | undefined>;
  load: (assetId: string) => Promise<Picture>;
  alive: () => boolean;
  onTile?: (done: number, total: number) => void;
};

/** The source at twice its size with redrawn detail; null when the editor went away part-way. */
export async function detailUpscaleCanvas(source: HTMLCanvasElement, deps: DetailUpscaleDeps): Promise<HTMLCanvasElement | null> {
  const factor = 2, w = source.width, h = source.height, doc = {width: w, height: h};
  const tiles = planQuickTiles({x: 0, y: 0, w, h}, w, h, {screenPx: w * h <= DETAIL_TILE_PX * DETAIL_TILE_PX ? Math.max(w, h) : DETAIL_TILE_PX, documentPerScreen: 1, maxTiles: 24});
  const out = blankCanvas(w * factor, h * factor), outContext = out.getContext("2d")!;
  outContext.imageSmoothingQuality = "high"; outContext.drawImage(source, 0, 0, out.width, out.height);
  for (const [index, tile] of tiles.entries()) {
    if (!deps.alive()) return null;
    const piece = blankCanvas(tile.source.w, tile.source.h);
    piece.getContext("2d")!.drawImage(source, tile.source.x, tile.source.y, tile.source.w, tile.source.h, 0, 0, tile.source.w, tile.source.h);
    const detail = tileDetail(piece);
    if (detailShare(detail) >= MIN_DETAIL_SHARE) {
      const done = await deps.redraw(await deps.upload(piece, index), quickTileControls(deps.manifest, false, tile, factor));
      if (!done || !deps.alive()) return null;
      if (done.state !== "succeeded" || !done.output_ids[0]) throw new Error(done.error || "The detailed upscale did not finish.");
      const patch = detailPatch(piece, tilePatch(await deps.load(done.output_ids[0]), tile, factor, doc, false), detail);
      featherTile(patch, tile.feather * factor);
      outContext.drawImage(patch, tile.source.x * factor, tile.source.y * factor);
    }
    deps.onTile?.(index + 1, tiles.length);
  }
  return out;
}
