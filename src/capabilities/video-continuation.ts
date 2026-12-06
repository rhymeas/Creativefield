/* Size and length of an H3 Motion Context continuation (manifest `continuesVideo`). The graph's `length` arrives as the
   new part in seconds; H3 draws 22 context frames plus whole 17-frame blocks at 24 fps. Without a size of its own the
   new part follows the source's shape at about 1024 x 576 pixels, on the 32-pixel grid, 256 to 1280 per edge.
   The server measures the source only when the person chose no size (run-submission.ts), and the controls already
   hold the defaults here, so a measured size is the signal, not an empty width. */
import type {ApiGraph} from "../workflow/build";

const CONTEXT_FRAMES = 22, BLOCK = 17, FPS = 24, AREA = 1024 * 576;
const edge = (value: number) => Math.max(256, Math.min(1280, Math.round(value / 32) * 32));

export function continuationFrames(seconds: number): number {
  const blocks = Math.max(1, Math.round(Math.max(BLOCK, Math.round(seconds * FPS)) / BLOCK));
  return CONTEXT_FRAMES + blocks * BLOCK;
}

export function applyContinuationSize(graph: ApiGraph, sourceSize?: {width: number; height: number}): ApiGraph {
  const node = graph["5"].inputs;
  node.length = continuationFrames(Number(node.length));
  const source = sourceSize && sourceSize.width > 0 && sourceSize.height > 0 ? sourceSize : undefined;
  const scale = source ? Math.min(1, Math.sqrt(AREA / (source.width * source.height))) : 1;
  node.width = edge(source ? source.width * scale : Number(node.width));
  node.height = edge(source ? source.height * scale : Number(node.height));
  return graph;
}
