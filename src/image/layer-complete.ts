/* Hidden parts completed: a layer that another one covered gets the covered part drawn, so it can move
   without a hole. The pixel steps live here, free of the DOM; the model run is in layer-decompose-dom.ts. */
import { dilateMask } from "./layer-decompose";
import { maskBox, type Box } from "../team/canvas/crop-stitch";

/** The grey a layer is shown on for completion, and the magenta that marks what to draw (PLATE_MARK_RGB). */
export const COMPLETE_GREY = 128;
const isMark = (r: number, g: number, b: number) => r > 200 && g < 70 && b > 200;

/** What of a layer the layers in front hide, near it: the front pixels inside its box and within `reach` of it.
 *  Null when that is too little to matter (under `minShare` of the layer). */
export function hiddenPart(own: Uint8ClampedArray, front: Uint8ClampedArray, w: number, h: number, reach: number, minShare = 0.03): Uint8ClampedArray | null {
  const box = maskBox(own, w, h, 0);
  if (!box) return null;
  const near = dilateMask(own, w, h, reach), hidden = new Uint8ClampedArray(own.length);
  let ownArea = 0, hiddenArea = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (own[i] > 127) { ownArea++; continue; }
    const inBox = x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
    if (inBox && near[i] > 127 && front[i] > 127) { hidden[i] = hidden[i + 1] = hidden[i + 2] = hidden[i + 3] = 255; hiddenArea++; }
  }
  return ownArea && hiddenArea >= minShare * ownArea ? hidden : null;
}

/** The crop the model sees: the layer on plain grey, its hidden part painted magenta. */
export function completionCrop(layer: Uint8ClampedArray, hidden: Uint8ClampedArray, box: Box, w: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(box.w * box.h * 4);
  for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) {
    const from = ((box.y + y) * w + box.x + x) * 4, to = (y * box.w + x) * 4;
    if (hidden[from] > 127) { out[to] = 255; out[to + 1] = 0; out[to + 2] = 255; }
    else {
      const a = layer[from + 3] / 255;
      for (let c = 0; c < 3; c++) out[to + c] = Math.round(a * layer[from + c] + (1 - a) * COMPLETE_GREY);
    }
    out[to + 3] = 255;
  }
  return out;
}

/** Takes the model's drawing into the layer: inside the hidden part, every pixel that is not background grey and not
 *  left magenta becomes the layer's own. Returns the share of the hidden part that was drawn, or -1 when the model
 *  left the mark (then nothing is taken). */
export function takeCompleted(layer: Uint8ClampedArray, drawn: Uint8ClampedArray, hidden: Uint8ClampedArray, box: Box, w: number, greyTolerance = 24): number {
  let inside = 0, marked = 0;
  for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) {
    const at = ((box.y + y) * w + box.x + x) * 4, d = (y * box.w + x) * 4;
    if (hidden[at] <= 127) continue;
    inside++;
    if (isMark(drawn[d], drawn[d + 1], drawn[d + 2])) marked++;
  }
  if (!inside || marked > inside * 0.02) return -1;
  let taken = 0;
  for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) {
    const at = ((box.y + y) * w + box.x + x) * 4, d = (y * box.w + x) * 4;
    if (hidden[at] <= 127) continue;
    const off = Math.abs(drawn[d] - COMPLETE_GREY) + Math.abs(drawn[d + 1] - COMPLETE_GREY) + Math.abs(drawn[d + 2] - COMPLETE_GREY);
    if (off <= greyTolerance * 3) continue;
    layer[at] = drawn[d]; layer[at + 1] = drawn[d + 1]; layer[at + 2] = drawn[d + 2]; layer[at + 3] = 255;
    taken++;
  }
  return taken / inside;
}
