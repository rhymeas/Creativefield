/** One layer per object (, M1.2): pure helpers beside layer-decompose.ts. A segment model gives one hard mask
 *  per object; a matte model gives soft edges but knows no objects. Each object is matted on its own crop and the
 *  matte is kept only in that object's room: its mask plus the space around it that is nearest to it. Towards
 *  the background the matte decides the edge (loose hair included); towards a neighbour the segment mask does.
 *  Masks are RGBA with the value in R (as everywhere in layer-decompose.ts). */
import {sameRegion} from "./editor/region-tools";
import {DECOMPOSE_MAX_COVERAGE, DECOMPOSE_MIN_COVERAGE, subtractMask} from "./layer-decompose";
import {filterComponents} from "./part-clean";
import {snapSmooth} from "./part-smooth";
import type {Box} from "../team/canvas/crop-stitch";

export const MAX_OBJECT_LAYERS = 6;

const area = (mask: Uint8ClampedArray) => { let n = 0; for (let i = 0; i < mask.length; i += 4) if (mask[i] > 127) n++; return n; };
/** A part of a bigger object rather than a thing of its own: it lies almost wholly inside it and covers a good share
 *  of it, as a worn jacket covers a person. A held phone or cup is a small share and stays its own object. */
export function partOf(part: Uint8ClampedArray, whole: Uint8ClampedArray, inside = 0.9, share = 0.25): boolean {
  let own = 0, both = 0, big = 0;
  for (let i = 0; i < part.length; i += 4) {
    if (whole[i] > 127) big++;
    if (part[i] > 127) { own++; if (whole[i] > 127) both++; }
  }
  return own > 0 && big > 0 && both / own >= inside && own / big >= share;
}

/** The objects worth a layer: no specks, nothing as big as the scene itself, no near-copies of a bigger one (a model often returns the same thing twice),
 *  no parts of a bigger one (a jacket found apart from the person wearing it: one person is one layer), biggest
 *  first, so the stack reads back to front. */
export function distinctObjects(masks: readonly Uint8ClampedArray[], max = MAX_OBJECT_LAYERS, minCoverage = DECOMPOSE_MIN_COVERAGE): Uint8ClampedArray[] {
  const sized = masks.map(mask => ({ mask, alpha: mask, area: area(mask), size: area(mask) })).filter(item => item.size >= minCoverage * (item.mask.length / 4) && item.size <= DECOMPOSE_MAX_COVERAGE * (item.mask.length / 4)).sort((a, b) => b.size - a.size);
  const kept: typeof sized = [];
  for (const item of sized) {
    if (kept.length >= max) break;
    if (kept.some(other => sameRegion(item, other, 0.8, 0) || partOf(item.mask, other.mask))) continue;
    kept.push(item);
  }
  return kept.map(item => item.mask);
}

/** The object as a picture-sized RGBA layer from its crop's matte: colour and soft alpha from the matte, limited to the
 *  grown mask. Null when the matte misses the object (it covers under half of the hard mask): the caller then keeps
 *  the hard mask instead of half an object. */
export function matteInsideMask(matte: Uint8ClampedArray, box: Box, mask: Uint8ClampedArray, grown: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray | null {
  const out = new Uint8ClampedArray(w * h * 4);
  let inMask = 0, covered = 0;
  for (let cy = 0; cy < box.h; cy++) for (let cx = 0; cx < box.w; cx++) {
    const from = (cy * box.w + cx) * 4, to = ((box.y + cy) * w + box.x + cx) * 4;
    const alpha = Math.round(matte[from + 3] * grown[to] / 255);
    if (mask[to] > 127) { inMask++; if (alpha > 127) covered++; }
    if (!alpha) continue;
    out[to] = matte[from]; out[to + 1] = matte[from + 1]; out[to + 2] = matte[from + 2]; out[to + 3] = alpha;
  }
  return inMask && covered / inMask >= 0.5 ? out : null;
}

/** Which mask each pixel is nearest to (index into `masks`, -1 with no mask at all). Inside a mask that is the mask
 *  itself, the first one where two overlap. Space no mask claims goes to the nearest, so two touching objects never
 *  both take the gap between them. */
export function nearestOwner(masks: readonly Uint8ClampedArray[], w: number, h: number): Int16Array {
  const owner = new Int16Array(w * h).fill(-1), queue = new Int32Array(w * h);
  let tail = 0;
  masks.forEach((mask, index) => { for (let p = 0; p < w * h; p++) if (owner[p] < 0 && mask[p * 4] > 127) { owner[p] = index; queue[tail++] = p; } });
  for (let head = 0; head < tail; head++) {
    const p = queue[head], x = p % w, index = owner[p];
    if (x > 0 && owner[p - 1] < 0) { owner[p - 1] = index; queue[tail++] = p - 1; }
    if (x < w - 1 && owner[p + 1] < 0) { owner[p + 1] = index; queue[tail++] = p + 1; }
    if (p >= w && owner[p - w] < 0) { owner[p - w] = index; queue[tail++] = p - w; }
    if (p < w * (h - 1) && owner[p + w] < 0) { owner[p + w] = index; queue[tail++] = p + w; }
  }
  return owner;
}

/** Where an object's matte may show: its own mask, and the grown space around it that is nearest to it. */
export function roomOfOwner(mask: Uint8ClampedArray, grown: Uint8ClampedArray, owner: Int16Array, index: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(mask.length);
  for (let p = 0, i = 0; i < mask.length; p++, i += 4) {
    const value = owner[p] === index ? Math.max(mask[i], grown[i]) : mask[i];
    out[i] = out[i + 1] = out[i + 2] = value; out[i + 3] = 255;
  }
  return out;
}

/** The text mask without the patches that lie inside an object (at least `inside` of the patch): a display, a print
 *  on a jacket or a badge belongs to its object and moves with it. Lettering that reaches over the background (a
 *  title, a caption) stays text. */
export function textApartFromObjects(text: Uint8ClampedArray, objects: Uint8ClampedArray, w: number, h: number, inside = 0.9): Uint8ClampedArray {
  const out = new Uint8ClampedArray(text), seen = new Uint8Array(w * h), queue = new Int32Array(w * h);
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || text[start * 4] <= 127) continue;
    let tail = 0, within = 0;
    seen[start] = 1; queue[tail++] = start;
    for (let head = 0; head < tail; head++) {
      const p = queue[head], x = p % w;
      if (objects[p * 4] > 127) within++;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (q >= 0 && q < w * h && !seen[q] && text[q * 4] > 127) { seen[q] = 1; queue[tail++] = q; }
    }
    if (within / tail >= inside) for (let k = 0; k < tail; k++) { const i = queue[k] * 4; out[i] = out[i + 1] = out[i + 2] = 0; }
  }
  return out;
}

/** A layer's alpha as a mask (value in R), for "everything this layer shows". Faint alpha counts: it is still seen. */
export function alphaMask(rgba: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) { const value = rgba[i + 3] > 16 ? 255 : 0; out[i] = out[i + 1] = out[i + 2] = value; out[i + 3] = 255; }
  return out;
}

/** No seam between stacked layers: where a layer comes close to one stacked above it, it is made solid with the
 *  picture's own pixels, on both sides of the border. Soft or anti-aliased edges of the two would otherwise add up to
 *  less than opaque there and let the plate shine through as a bright line. `own` and `above` are the two masks,
 *  each already grown by the width of that border zone. Changes `layer` in place. */
export function solidUnderNeighbours(layer: Uint8ClampedArray, picture: Uint8ClampedArray, own: Uint8ClampedArray, above: Uint8ClampedArray): void {
  for (let i = 0; i < layer.length; i += 4) {
    if (own[i] <= 127 || above[i] <= 127) continue;
    layer[i] = picture[i]; layer[i + 1] = picture[i + 1]; layer[i + 2] = picture[i + 2]; layer[i + 3] = 255;
  }
}

/** A mask without its islands: pieces smaller than `minShare` of its largest piece are dropped (the part cleaner's
 *  own piece filter). Segment models leave such crumbs inside a neighbouring object; as a layer they would show as
 *  specks of that neighbour. */
export function withoutIslands(mask: Uint8ClampedArray, w: number, h: number, minShare = 0.02): Uint8ClampedArray {
  const inside = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) inside[p] = mask[p * 4] > 127 ? 1 : 0;
  filterComponents(inside, w, h, 1, minShare);
  const out = new Uint8ClampedArray(mask);
  for (let p = 0; p < w * h; p++) if (!inside[p]) out[p * 4] = out[p * 4 + 1] = out[p * 4 + 2] = 0;
  return out;
}

/** Makes a layer sit on what lies under it so that the stack shows the picture exactly: seen = alpha x layer +
 *  (1 - alpha) x under, solved for the layer's colour. Where no colour can give the picture's pixel, alpha is raised
 *  by the least that can. Opaque pixels take the picture's own colour. `under` (RGB of plate plus lower layers) is
 *  updated to what is seen with this layer on, ready for the next layer up. Both changed in place. */
export function settleOnUnder(layer: Uint8ClampedArray, picture: Uint8ClampedArray, under: Uint8ClampedArray): void {
  for (let i = 0; i < layer.length; i += 4) {
    if (!layer[i + 3]) continue;
    let alpha = layer[i + 3] / 255;
    for (let c = 0; c < 3; c++) {
      const seen = picture[i + c], below = under[i + c];
      const need = seen > below ? (seen - below) / (255 - below) : below > seen ? (below - seen) / below : 0;
      if (need > alpha) alpha = need;
    }
    const alpha8 = Math.min(255, Math.ceil(alpha * 255));
    alpha = alpha8 / 255;
    for (let c = 0; c < 3; c++) {
      const colour = Math.max(0, Math.min(255, Math.round((picture[i + c] - (1 - alpha) * under[i + c]) / alpha)));
      layer[i + c] = colour; under[i + c] = Math.round(alpha * colour + (1 - alpha) * under[i + c]);
    }
    layer[i + 3] = alpha8;
  }
}

/** Every pixel in one object only: where two masks overlap, the smaller object keeps the pixel (a segment model
 *  counts a held thing to the person holding it as well). Then each mask loses its islands. Biggest first, as given. */
export function apartObjects(masks: readonly Uint8ClampedArray[], w: number, h: number): Uint8ClampedArray[] {
  return masks.map((mask, index) => withoutIslands(masks.slice(index + 1).reduce((left, smaller) => subtractMask(left, smaller), mask), w, h));
}

/** How much of `region` the mask covers, 0..1: what a new background still (or again) shows where things were removed. */
export function coveredShare(mask: Uint8ClampedArray, region: Uint8ClampedArray): number {
  let inside = 0, both = 0;
  for (let i = 0; i < region.length; i += 4) if (region[i] > 127) { inside++; if (mask[i] > 127) both++; }
  return inside ? both / inside : 0;
}

/** What still (or again) stands where things were removed: the share of `removed` covered by found objects that lie
 *  mostly inside it (at least `within` of their own area). Things that only reach into the area from outside, such
 *  as a tram behind a removed person or a shop window beside her, are part of the background and do not count. */
export function leftoverShare(found: readonly Uint8ClampedArray[], removed: Uint8ClampedArray, within = 0.5): number {
  let inside = 0;
  for (let i = 0; i < removed.length; i += 4) if (removed[i] > 127) inside++;
  if (!inside) return 0;
  const standing = found.filter(mask => { let own = 0, hit = 0; for (let i = 0; i < mask.length; i += 4) if (mask[i] > 127) { own++; if (removed[i] > 127) hit++; } return own > 0 && hit / own >= within; });
  if (!standing.length) return 0;
  let covered = 0;
  for (let i = 0; i < removed.length; i += 4) if (removed[i] > 127 && standing.some(mask => mask[i] > 127)) covered++;
  return covered / inside;
}

/** How many found figures stand in the removed area (mostly inside it) and are big enough to see (at least
 *  `minShare` of it). One is enough to fail a plate: a small invented passer-by covers little of the area. */
export function standingFinds(found: readonly Uint8ClampedArray[], removed: Uint8ClampedArray, within = 0.5, minShare = 0.01): number {
  let inside = 0;
  for (let i = 0; i < removed.length; i += 4) if (removed[i] > 127) inside++;
  if (!inside) return 0;
  return found.filter(mask => { let own = 0, hit = 0; for (let i = 0; i < mask.length; i += 4) if (mask[i] > 127) { own++; if (removed[i] > 127) hit++; } return own > 0 && hit / own >= within && hit >= minShare * inside; }).length;
}

/** Whether a found mask is the same thing as an object: most of the smaller of the two lies in the other. */
function sameThing(object: Uint8ClampedArray, find: Uint8ClampedArray, overlap = 0.6): boolean {
  let a = 0, b = 0, both = 0;
  for (let i = 0; i < object.length; i += 4) { const x = object[i] > 127, y = find[i] > 127; if (x) a++; if (y) b++; if (x && y) both++; }
  return a > 0 && b > 0 && both / Math.min(a, b) >= overlap;
}

/** The kind of each object from labelled finds, first label wins ("Person"); null when none matches. */
export function objectKinds(objects: readonly Uint8ClampedArray[], labelled: readonly { label: string; masks: readonly Uint8ClampedArray[] }[]): (string | null)[] {
  return objects.map(object => labelled.find(entry => entry.masks.some(find => sameThing(object, find)))?.label ?? null);
}

/** Layer names from kinds: a kind that occurs twice is numbered ("Person 1", "Person 2"); an unknown object is
 *  "Object" (numbered the same way), and a single unknown object keeps the old name "Foreground cutout". */
export function layerNames(kinds: readonly (string | null)[]): string[] {
  const named = kinds.map(kind => kind ?? "Object");
  if (named.length === 1 && kinds[0] === null) return ["Foreground cutout"];
  const total = new Map<string, number>(), seen = new Map<string, number>();
  for (const name of named) total.set(name, (total.get(name) ?? 0) + 1);
  return named.map(name => { const n = (seen.get(name) ?? 0) + 1; seen.set(name, n); return total.get(name)! > 1 ? `${name} ${n}` : name; });
}

/** Mean colour change between two pictures inside `region` (0..255): near 0 when an edit model handed the soft wash
 *  back as it was, large when it redrew the area. Smooth content (glass, sky) redrawn in place still counts as a redraw,
 *  which a sharpness measure would miss. */
export function meanChange(a: Uint8ClampedArray, b: Uint8ClampedArray, region: Uint8ClampedArray): number {
  let sum = 0, count = 0;
  for (let i = 0; i < region.length; i += 4) {
    if (region[i] <= 127) continue;
    sum += (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3; count++;
  }
  return count ? sum / count : 0;
}

/** Share of `region` still painted in the marked try's colour (pure magenta, give or take): a hole the model left. */
export function markShare(rgba: Uint8ClampedArray, region: Uint8ClampedArray, picture?: Uint8ClampedArray): number {
  /* Pure paint, or (with the picture) any magenta tint the picture did not have there: a model that reads the paint as
     light turns a facade neon pink (tram picture, 2026-12-10). */
  const pink = (px: Uint8ClampedArray, i: number) => Math.min(px[i], px[i + 2]) > 90 && Math.min(px[i], px[i + 2]) - px[i + 1] > 40;
  let inside = 0, painted = 0;
  for (let i = 0; i < region.length; i += 4) {
    if (region[i] <= 127) continue;
    inside++;
    if (rgba[i] > 200 && rgba[i + 1] < 70 && rgba[i + 2] > 200) painted++;
    else if (picture && pink(rgba, i) && !pink(picture, i)) painted++;
  }
  return inside ? painted / inside : 0;
}

/** Where paint of the marked try is left in a plate, inside the removed area: the same test as markShare, as a mask.
 *  A small spot (a headrest,) is filled from the remover's fill there instead of losing an otherwise good plate. */
export function paintMask(rgba: Uint8ClampedArray, region: Uint8ClampedArray, picture?: Uint8ClampedArray): Uint8ClampedArray | null {
  const pink = (px: Uint8ClampedArray, i: number) => Math.min(px[i], px[i + 2]) > 90 && Math.min(px[i], px[i + 2]) - px[i + 1] > 40;
  const out = new Uint8ClampedArray(rgba.length);
  let any = false;
  for (let i = 0; i < region.length; i += 4) {
    out[i + 3] = 255;
    if (region[i] <= 127) continue;
    if ((rgba[i] > 200 && rgba[i + 1] < 70 && rgba[i + 2] > 200) || (picture && pink(rgba, i) && !pink(picture, i))) {
      out[i] = out[i + 1] = out[i + 2] = 255;
      any = true;
    }
  }
  return any ? out : null;
}

/** A layer cut with a hard on/off mask, given a soft edge when no matte model is there: the alpha is softened twice
 *  with a 3 x 3 box (its one-half line runs through the stair steps' middles, a curve), pixels it newly reaches take
 *  the picture's colour, then the edge is laid onto the picture's own edges (snapSmooth, as quick select does). */
export function softenHardEdge(rgba: Uint8ClampedArray, picture: Uint8ClampedArray, w: number, h: number): void {
  const n = w * h, a = new Float32Array(n), b = new Float32Array(n);
  for (let k = 0; k < n; k++) a[k] = rgba[k * 4 + 3] / 255;
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = y * w + x;
      b[k] = (a[x > 0 ? k - 1 : k] + a[k] + a[x < w - 1 ? k + 1 : k]) / 3;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = y * w + x;
      a[k] = (b[y > 0 ? k - w : k] + b[k] + b[y < h - 1 ? k + w : k]) / 3;
    }
  }
  for (let k = 0; k < n; k++) {
    const i = k * 4, alpha = Math.round(a[k] * 255);
    if (alpha && !rgba[i + 3]) for (let c = 0; c < 3; c++) rgba[i + c] = picture[i + c];
    rgba[i + 3] = alpha;
  }
  snapSmooth(rgba, picture, w, h);
}

/** Drops loose specks from a soft cutout: every patch of the layer that does not touch its biggest piece and is under
 *  `minShare` of that piece's size is made transparent (a bit of a chair next to an ear, a fleck of the backdrop the
 *  edge model kept). Faint hair stays: pixels from `faint` alpha up count as connected. Returns how many pixels went. */
export function dropSpecks(rgba: Uint8ClampedArray, w: number, h: number, minShare = 0.01, faint = 8): number {
  const label = new Int32Array(w * h).fill(-1), sizes: number[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (label[start] >= 0 || rgba[start * 4 + 3] < faint) continue;
    const id = sizes.length;
    let size = 0;
    label[start] = id; stack.push(start);
    while (stack.length) {
      const p = stack.pop()!, x = p % w;
      size++;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
        if (q < 0 || q >= w * h || label[q] >= 0 || rgba[q * 4 + 3] < faint) continue;
        label[q] = id; stack.push(q);
      }
    }
    sizes.push(size);
  }
  if (sizes.length < 2) return 0;
  const biggest = Math.max(...sizes);
  let dropped = 0;
  for (let p = 0; p < w * h; p++) {
    const id = label[p];
    if (id >= 0 && sizes[id] < minShare * biggest) { rgba[p * 4 + 3] = 0; dropped++; }
  }
  return dropped;
}
