/* The sizes a HyperFlow video finish lands on, from the one video ladder (native-workflows/video-tiers.json,).
   One source for the graph builder (hyperflow-quality.ts), the quality menu (video-tiers.ts) and, through
   scripts/h3-editor-cf/cf_ladder.py, the Film Studio. Kept apart so the page does not load graph templates to show a size. */
import LADDER from "../../native-workflows/video-tiers.json";

/** Every video side sits on this grid: H3's latent needs it, and so does the latent upscaler. */
export const GRID = LADDER.grid;
/** Upscale finishes reach at least this many pixels on the long side. */
export const FINISH_LONG_SIDE = LADDER.finish.long_side;
/** The image-to-video finishing scale: the tested 1.44x, or more for small drafts so they still finish at 1472 px. */
export const finishScale = (width:number, height:number) => Math.max(LADDER.finish.min_scale, FINISH_LONG_SIDE / Math.max(width, height));
/** "HD upscale", the 2K tier: the draft redrawn at 2048 px on the long side (480x832 -> 1184x2048). */
export const HD_LONG_SIDE = LADDER.redraw.long_side;
export const hdFinishScale = (width:number, height:number) => HD_LONG_SIDE / Math.max(width, height);
/** The sigmas every finish redraws over (upscale and hd-upscale, image, text and first/last frame). */
export const FINISH_REFINE_SIGMAS = LADDER.redraw.sigmas;
const ENGINE_REDRAW: Record<string, {sigmas: string}> = LADDER.redraw.engines;
/** The sigmas an engine draws its 2K over: its own where the ladder names one (pi-H3), else the ladder's. */
export const redrawSigmasFor = (engine: string) => ENGINE_REDRAW[engine]?.sigmas ?? FINISH_REFINE_SIGMAS;
/** The scale a Finish enlarges a draft of this size by. */
export const scaleFor = (quality:string, width:number, height:number) => quality === "hd-upscale" ? hdFinishScale(width, height) : finishScale(width, height);
/** Output size of a finish, on the grid. */
export const finishSize = (width:number, height:number, scale:number) => ({width:GRID*Math.round(width*scale/GRID), height:GRID*Math.round(height*scale/GRID)});
const ENGINE_DRAFT: Record<string, {pixels: number}> = LADDER.draft.engines;
/** A draft's size for a shape: the ladder's draft pixels at that shape, each side on the grid (832x480 for 16:9); an
 *  engine the ladder names drafts at its own pixels (pi-H3: 1024x576). */
export function draftSize(shape:{width:number;height:number}, engine?:string) {
  const ratio = shape.width / shape.height, pixels = (engine && ENGINE_DRAFT[engine]?.pixels) || LADDER.draft.pixels;
  return {width:GRID*Math.round(Math.sqrt(pixels*ratio)/GRID), height:GRID*Math.round(Math.sqrt(pixels/ratio)/GRID)};
}
/** Native 2K for a shape: drawn at the redraw's long side from the start (video-tiers.json native), on the grid. */
export const nativeSize = (shape:{width:number;height:number}) => finishSize(shape.width, shape.height, HD_LONG_SIDE / Math.max(shape.width, shape.height));
/** 1080p: the 2K redraw scaled down so its short side is the ladder's deliver.short_side (2048x1152 -> 1920x1080),
 *  each side even for the video encoder. */
export const DELIVER_SHORT_SIDE = LADDER.deliver.short_side;
/** The Finish that is the 2K redraw scaled down to 1080p (video-deliver.ts). */
export const DELIVER_FINISH = LADDER.deliver.finish;
export function deliverSize(width:number, height:number) {
  const scale = Math.min(1, DELIVER_SHORT_SIDE / Math.min(width, height));
  return {width:2*Math.round(width*scale/2), height:2*Math.round(height*scale/2)};
}
