/* Quick upscale of a selection (user 2026-12-10): "when I select one or more areas, quick upscale those areas". The
   selected areas are redrawn by the detailed route at the model's working size (a hand of 300 px is drawn at about
   1200 px), and the redraw's detail is laid over the picture at its CURRENT size: the canvas is not enlarged. Only the
   light detail finer than SHARPEN_SIGMA_PX comes from the redraw, as in the 2K head pass (server/face-head-pass.ts,
   3 px, the football trial the user liked), so colour, light and shapes stay the picture's own. The result is one
   layer, transparent outside the softened selection. */
import type {CapabilityManifestV2} from "../../capabilities/types";
import type {Run} from "../../team/api";
import {blankCanvas} from "./bitmaps";
import {alignment, ALIGNED_MIN, transferDetail} from "./quick-detail-transfer";
import {featherTile, planQuickTiles, type QuickRect, type QuickTile} from "./quick-upscale";
import {quickTileControls} from "./quick-upscale-tile";

/** Detail finer than this many picture pixels comes from the redraw (the head pass's band). */
export const SHARPEN_SIGMA_PX = 3;
/** One area is redrawn in one run up to this side; a larger area is split into tiles of SHARPEN_TILE_PX. */
export const SHARPEN_MAX_SIDE = 1024, SHARPEN_TILE_PX = 768;
/** Room around a selected area, so the model sees what it is (a hand needs its wrist), and the smallest area sent. */
export const SHARPEN_PAD = 0.15, SHARPEN_MIN_SIDE = 192;

const overlaps = (a: QuickRect, b: QuickRect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The separate selected areas as padded boxes in picture pixels. `alpha` holds one value per pixel (0..255). Areas
 *  whose padded boxes touch become one box, so nothing is redrawn twice. */
export function selectionIslands(alpha: ArrayLike<number>, W: number, H: number): QuickRect[] {
  const cell = Math.max(1, Math.ceil(Math.max(W, H) / 512)), gw = Math.ceil(W / cell), gh = Math.ceil(H / cell);
  const on = new Uint8Array(gw * gh);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (alpha[y * W + x] > 8) on[Math.floor(y / cell) * gw + Math.floor(x / cell)] = 1;
  const seen = new Uint8Array(gw * gh), boxes: QuickRect[] = [];
  for (let start = 0; start < on.length; start++) {
    if (!on[start] || seen[start]) continue;
    let x0 = gw, y0 = gh, x1 = -1, y1 = -1;
    const stack = [start]; seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!, x = i % gw, y = (i - x) / gw;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
        const j = ny * gw + nx;
        if (on[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    const bx = x0 * cell, by = y0 * cell, bw = Math.min(W, (x1 + 1) * cell) - bx, bh = Math.min(H, (y1 + 1) * cell) - by;
    if (bw * bh < 16) continue;
    const pad = Math.max(16, Math.round(Math.max(bw, bh) * SHARPEN_PAD));
    const w = Math.min(W, Math.max(SHARPEN_MIN_SIDE, bw + pad * 2)), h = Math.min(H, Math.max(SHARPEN_MIN_SIDE, bh + pad * 2));
    const x = Math.max(0, Math.min(W - w, Math.round(bx + bw / 2 - w / 2))), y = Math.max(0, Math.min(H - h, Math.round(by + bh / 2 - h / 2)));
    boxes.push({x, y, w, h});
  }
  for (let merged = true; merged;) {
    merged = false;
    for (let i = 0; i < boxes.length && !merged; i++) for (let j = i + 1; j < boxes.length && !merged; j++) {
      if (!overlaps(boxes[i], boxes[j])) continue;
      const a = boxes[i], b = boxes[j], x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
      boxes[i] = {x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y};
      boxes.splice(j, 1); merged = true;
    }
  }
  return boxes;
}

/** The runs for the selected areas: one per area, or tiles for an area larger than SHARPEN_MAX_SIDE. */
export function sharpenTiles(boxes: QuickRect[], W: number, H: number): QuickTile[] {
  return boxes.flatMap(box => Math.max(box.w, box.h) <= SHARPEN_MAX_SIDE
    ? [{...box, source: box, feather: 0}]
    : planQuickTiles(box, W, H, {screenPx: SHARPEN_TILE_PX, documentPerScreen: 1, maxTiles: 24}));
}

/** How much larger the model draws an area: 4x while that stays within its 4 MP working size, else 2x. */
export const sharpenFactor = (tile: QuickTile): 2 | 4 => tile.source.w * tile.source.h * 16 <= 4_200_000 ? 4 : 2;

const read = (canvas: HTMLCanvasElement) => canvas.getContext("2d", {willReadFrequently: true})!.getImageData(0, 0, canvas.width, canvas.height).data;
const luma = (d: Uint8ClampedArray) => Float32Array.from({length: d.length / 4}, (_, i) => .299 * d[i * 4] + .587 * d[i * 4 + 1] + .114 * d[i * 4 + 2]);

/** One area: the redraw brought down to the area's size, and only its fine detail laid over the original. Null when
 *  the redraw does not lie on the original (moved or reshaped): then the area stays as it was. */
export function sharpenPatch(source: HTMLCanvasElement, answer: CanvasImageSource): HTMLCanvasElement | null {
  const w = source.width, h = source.height, small = blankCanvas(w, h), sctx = small.getContext("2d")!;
  sctx.imageSmoothingQuality = "high"; sctx.drawImage(answer, 0, 0, w, h);
  const original = read(source), redraw = read(small);
  if (alignment(luma(original), luma(redraw), w, h) < ALIGNED_MIN) return null;
  const out = blankCanvas(w, h), octx = out.getContext("2d")!, image = octx.createImageData(w, h);
  image.data.set(transferDetail(original, redraw, new Float32Array(w * h).fill(1), w, h, SHARPEN_SIGMA_PX));
  octx.putImageData(image, 0, 0);
  return out;
}

export type SharpenDeps = {
  manifest: CapabilityManifestV2;
  upload: (tile: HTMLCanvasElement, index: number) => Promise<string>;
  redraw: (assetId: string, controls: Record<string, unknown>) => Promise<Run | null>;
  load: (assetId: string) => Promise<CanvasImageSource>;
  alive: () => boolean;
  onTile?: (index: number, patch: HTMLCanvasElement | null) => void;
};

/** The selected areas of `flat` sharpened, on a transparent canvas of the picture's size (masked by `softMask`, the
 *  selection with a soft edge). Returns null when stopped before any area finished; `kept` counts areas that changed. */
export async function sharpenSelection(flat: HTMLCanvasElement, softMask: HTMLCanvasElement, tiles: QuickTile[], deps: SharpenDeps): Promise<{canvas: HTMLCanvasElement; kept: number} | null> {
  const result = blankCanvas(flat.width, flat.height), rctx = result.getContext("2d")!;
  let finished = 0, kept = 0;
  for (const [index, tile] of tiles.entries()) {
    if (!deps.alive()) break;
    const {x, y, w, h} = tile.source, source = blankCanvas(w, h);
    source.getContext("2d")!.drawImage(flat, x, y, w, h, 0, 0, w, h);
    const done = await deps.redraw(await deps.upload(source, index), quickTileControls(deps.manifest, false, tile, sharpenFactor(tile)));
    if (!done || !deps.alive()) break;
    if (done.state !== "succeeded" || !done.output_ids[0]) throw new Error(done.error || "Quick upscale did not finish.");
    const patch = sharpenPatch(source, await deps.load(done.output_ids[0]));
    if (patch) { if (tile.feather) featherTile(patch, tile.feather); rctx.drawImage(patch, x, y); kept++; }
    finished++; deps.onTile?.(index, patch);
  }
  if (!finished) return null;
  rctx.globalCompositeOperation = "destination-in"; rctx.drawImage(softMask, 0, 0);
  return {canvas: result, kept};
}

/** The editor's side of a selection quick upscale: plans the areas from the selection mask, shows them as tiles with
 *  progress (`progress`), runs them and hands the finished layer picture to `land`. Kept here so ImageEditor only wires
 *  its state in. */
export async function quickUpscaleSelection(o: Omit<SharpenDeps, "onTile"> & {
  flat: HTMLCanvasElement; mask: HTMLCanvasElement; softMask: HTMLCanvasElement;
  progress: (tiles: QuickTile[], done: number, preview?: {index: number; patch: HTMLCanvasElement | null}) => void;
  land: (canvas: HTMLCanvasElement, kept: number, total: number) => void;
}): Promise<void> {
  const {width: W, height: H} = o.flat, alpha = read(o.mask), plane = new Uint8ClampedArray(W * H);
  for (let i = 0; i < plane.length; i++) plane[i] = alpha[i * 4 + 3];
  const tiles = sharpenTiles(selectionIslands(plane, W, H), W, H);
  if (!tiles.length) return;
  o.progress(tiles, 0);
  const done = await sharpenSelection(o.flat, o.softMask, tiles, {...o, onTile: (index, patch) => o.progress(tiles, index + 1, {index, patch})});
  if (done && o.alive()) o.land(done.canvas, done.kept, tiles.length);
}
