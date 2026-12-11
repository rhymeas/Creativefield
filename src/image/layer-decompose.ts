/** Shared O(n) flat-image layer decomposition helpers (FotoField + Canvas).
 *  Splits a flat image into a cutout foreground mask, optional text/logo mask,
 *  and pixel-preserving clean-plate composite using separable 1D box operations. */

export const DECOMPOSE_MIN_COVERAGE = 0.0015;
/** A find covering more than this share of the picture is the scene, not an object: a shop front read as one
 *  "vehicle" left a flat grey plate (2026-12-10). A person in a tight portrait covers about 0.6 and stays. */
export const DECOMPOSE_MAX_COVERAGE = 0.85;
export const DECOMPOSE_FG_PROMPT = "main subject, foreground object, person";
export const DECOMPOSE_TEXT_PROMPT = "text, letters, logo, sign, title";

export function cleanPlatePrompt(subject?: string): string {
  const what = subject?.trim() || "foreground subject and overlays";
  return (
    `Remove the ${what} completely and reconstruct only the hidden background behind it cleanly. ` +
    "Match the surrounding textures, lighting, colours, shadows and perspective seamlessly. Do not keep any ghost silhouette or halo."
  );
}

/** The clean plate asked for on the picture itself: an edit model removes what it can see far more reliably than it
 *  fills a blank shape, which it tends to complete into a new figure. */
export function emptyScenePrompt(withText = false): string {
  const what = withText ? "every person, every foreground object and every poster, sign, text or logo" : "every person and every foreground object";
  return (
    `Remove ${what} from this picture and show only the empty background that was behind them. ` +
    "Do not add any person, animal or object. Keep the rest of the picture, its framing, lighting and colours exactly as they are."
  );
}
/** The plate asked for on the whole picture with the removed things named, the way a person asks for it ("remove the
 *  person, continue the background"): in Modify this removed a woman with no hair left, where the fill and its
 *  redraw stayed blurred. Kinds come from the object search (Person, Animal, Vehicle); an unknown one is
 *  "the object in front". Objects only, short: asked for the person and the lettering at once, the model removed one
 *  and kept the other (tram and poster pictures, 2026-12-11); the lettering is filled by the fast remover instead. */
export function namedRemovePrompt(kinds: readonly (string | null)[]): string {
  const count = new Map<string, number>();
  for (const kind of kinds) { const name = kind ? kind.toLowerCase() : "object in front"; count.set(name, (count.get(name) ?? 0) + 1); }
  const plural = (name: string) => name === "person" ? "people" : name === "object in front" ? "objects in front" : `${name}s`;
  const things = [...count].map(([name, n]) => n > 1 ? `the ${n} ${plural(name)}` : `the ${name}`);
  const list = things.length > 1 ? `${things.slice(0, -1).join(", ")} and ${things[things.length - 1]}` : things[0] ?? "the object in front";
  return `remove ${list}, continue the background`;
}
/** The plate asked for on a picture whose removed area is already a soft wash of its surroundings (hole-fill.ts): the
 *  model only has to turn the blur into the background it continues. */
export function refinePatchPrompt(): string {
  return (
    "This picture shows an empty scene with one soft, blurred patch. Redraw only the blurred patch as the sharp background it continues: " +
    "the same surfaces, lines, textures, lighting and perspective as around it. Do not add any person, animal or object; keep everything else exactly as it is."
  );
}
/** The completion asked for on one layer shown on plain grey, its covered part painted magenta (layer-complete.ts). */
export function completeHiddenPrompt(): string {
  return (
    "This picture shows one object on a plain grey background. Part of it is hidden under a flat magenta patch. " +
    "Redraw only the magenta patch: where the object continues under it, draw the object as it continues, with the same print, letters, " +
    "texture, colours and light; where it does not, plain grey like the background. No magenta may remain. Keep everything else exactly as it is."
  );
}
/** The colour a removed area is painted in for the marked try: a flat, unnatural patch an edit model reads as a hole
 *  to fill, where it may keep a soft wash as part of the picture. */
export const PLATE_MARK_RGB = [255, 0, 255] as const;
/** The plate asked for on a picture whose removed area is painted flat magenta (PLATE_MARK_RGB). Short on purpose: on
 *  the bench picture (2026-12-11,) this one sentence redrew three clean seats where the long instruction
 *  left one half missing; no instruction at all leaves the paint unchanged. */
export function markedPatchPrompt(): string {
  return "Fill in the background.";
}
/** What the plate check looks for: the figures an edit model invents in a removed area. Background it rightly
 *  restores there (a window frame, a pole behind a person) is not a leftover. */
/** Kinds asked for one by one to name the object layers, until every object has one. */
export const LAYER_KINDS: readonly { label: string; prompt: string }[] = [
  { label: "Person", prompt: "person" }, { label: "Animal", prompt: "animal" }, { label: "Vehicle", prompt: "car, vehicle, bicycle" },
];
export const PLATE_CHECK_PROMPT = "person, people, animal";
/** How sure the plate check must be: a figure an edit model invents is a clear hit; a reflection, poster or soft
 *  patch read as a person is a weak one (seen on the poster picture at the model's default 0.35). Objects kept in
 *  place are caught apart from this, by comparing with the original. */
export const PLATE_CHECK_THRESHOLD = 0.6;
/** A plate is clean when what is found in it covers less than this share of the removed area. */
export const PLATE_LEFTOVER_MAX = 0.2;
/** A plate drawn from the soft wash is finished when its removed area changed by at least this much (mean, 0..255);
 *  less means the model handed the wash back. */
export const PLATE_REDRAW_MIN = 8;
/** The fast remover's fill alone is the plate while the deepest point of the removed area lies at most this share of
 *  the picture's short side from what is kept (lettering, stickers, a pole, a small far figure). Measured 2026-12-10 on
 *  LaMa's own fills: a shop sign and sticker at 0.043 and a board at 0.052 came back clean; two people at 0.057 left a
 *  ghost bicycle and a smeared facade, a woman at 0.27 a smeared column. Deeper holes go on to the edit model. */
export const LAMA_ALONE_DEPTH = 0.05;
/** One way to the plate: the fill from the surroundings, the fast remover's fill, the edit model on the marked hole,
 *  the masked plate model on the remover's fill, the edit model refining that fill, or the edit model asked for the
 *  empty scene on the whole picture. */
export type PlateWay = "surround" | "remover" | "marked" | "masked" | "refine" | "empty" | "named";
/** The order the plate is looked for in (, 2026-12-11).
 *  - `direct`: taken as the plate with no model asked. A plain surrounding is filled from itself: an edit model reads
 *    the hole's outline as the object and draws it again (car on white).
 *  - `trial`: taken when it passes the plate check. The fast remover's fill of a narrow hole (LAMA_ALONE_DEPTH).
 *  - `ways`: the models, tried in turn until a plate passes. First the whole picture with the objects named ("remove
 *    the person, continue the background"): clean on the first try 3 of 5 times on the tram, poster and close-up
 *    pictures, the marked hole 1 of 7 (it often came back with the paint left, 2026-12-11,). Then the marked
 *    hole: on a deep hole the remover's rough fill handed to the edit model gave a see-through seat and a grey patch,
 *    the marked hole three clean seats. */
export function plateWays(o: { plain: boolean; narrow: boolean; remover: boolean; masked: boolean }): { direct: PlateWay | null; trial: PlateWay | null; ways: PlateWay[] } {
  return {
    direct: o.plain ? "surround" : null,
    trial: !o.plain && o.remover && o.narrow ? "remover" : null,
    ways: ["named", "marked", ...(o.masked ? ["masked" as const] : []), ...(o.remover ? ["refine" as const] : ["marked" as const, "refine" as const, "marked" as const, "empty" as const])],
  };
}
/** Width of the ring around a removed area that decides whether the background is plain. */
export const PLAIN_RING = 16;
/** Share of ring pixels that must be smooth (no edge or texture) for the background to count as plain. */
export const PLAIN_SMOOTH_SHARE = 0.95;

/** True when what surrounds the removed area is plain: a studio white, a sky, a soft gradient. There a fill from the
 *  surroundings is the right plate, and an edit model is wrong: it reads the hole's outline as the object and draws a
 *  new one (car on white, 2026-12-11,). A pixel is smooth when it differs from its neighbours 3 px away by
 *  at most a few levels in every channel. */
export function plainSurround(rgba: Uint8ClampedArray, hole: Uint8ClampedArray, w: number, h: number, ring = PLAIN_RING): boolean {
  const around = dilateMask(hole, w, h, ring);
  const step = 3, limit = 6;
  let inRing = 0, smooth = 0;
  const close = (i: number, j: number) =>
    Math.abs(rgba[i] - rgba[j]) <= limit && Math.abs(rgba[i + 1] - rgba[j + 1]) <= limit && Math.abs(rgba[i + 2] - rgba[j + 2]) <= limit;
  /* The neighbour is taken on the side away from the hole: what stands in the hole says nothing about the background. */
  const outside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && hole[(y * w + x) * 4] <= 127;
  const along = (i: number, x: number, y: number, dx: number, dy: number) =>
    outside(x + dx, y + dy) ? close(i, ((y + dy) * w + x + dx) * 4) : outside(x - dx, y - dy) ? close(i, ((y - dy) * w + x - dx) * 4) : true;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (around[i] <= 127 || hole[i] > 127) continue;
    inRing++;
    if (along(i, x, y, step, 0) && along(i, x, y, 0, step)) smooth++;
  }
  return inRing > 0 && smooth / inRing >= PLAIN_SMOOTH_SHARE;
}

/** Measure bright mask coverage [0..1] from RGBA mask pixels (uses R/L channel). */
export function maskCoverage(maskRgba: Uint8ClampedArray): number {
  const total = Math.floor(maskRgba.length / 4);
  if (total <= 0) return 0;
  let active = 0;
  for (let i = 0; i < maskRgba.length; i += 4) {
    if (maskRgba[i] > 127) active++;
  }
  return active / total;
}

/** Combine maskA and maskB via per-pixel maximum (grayscale R channel copied to RGB, A=255). */
export function unionMasks(a: Uint8ClampedArray, b: Uint8ClampedArray): Uint8ClampedArray {
  const len = Math.min(a.length, b.length);
  const out = new Uint8ClampedArray(len);
  for (let i = 0; i < len; i += 4) {
    const v = Math.max(a[i], b[i]);
    out[i] = out[i + 1] = out[i + 2] = v;
    out[i + 3] = 255;
  }
  return out;
}

/** Remove `subtract` pixels from `primary` mask so foreground and text layers stay disjoint. */
export function subtractMask(primary: Uint8ClampedArray, subtract: Uint8ClampedArray): Uint8ClampedArray {
  const len = Math.min(primary.length, subtract.length);
  const out = new Uint8ClampedArray(len);
  for (let i = 0; i < len; i += 4) {
    const keep = primary[i] * (1 - subtract[i] / 255);
    const v = Math.max(0, Math.min(255, Math.round(keep)));
    out[i] = out[i + 1] = out[i + 2] = v;
    out[i + 3] = 255;
  }
  return out;
}

/** Separable O(w*h) 1D sliding-window morphological dilation on RGBA grayscale masks.
 *  Runs independent of radius via integral prefix counts in each row and column. */
export function dilateMask(maskRgba: Uint8ClampedArray, w: number, h: number, radius: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(maskRgba.length);
  const r = Math.max(0, Math.round(radius));
  if (w <= 0 || h <= 0) return out;
  if (r === 0) {
    for (let i = 0; i < maskRgba.length; i += 4) {
      out[i] = out[i + 1] = out[i + 2] = maskRgba[i];
      out[i + 3] = 255;
    }
    return out;
  }

  // Horizontal pass: sliding max approximation via thresholded integral sum + exact grey retention
  const horiz = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    // Deque-based O(w) exact 1D sliding maximum
    const deque = new Int32Array(w);
    let head = 0;
    let tail = 0;
    for (let x = 0; x < Math.min(r, w); x++) {
      const val = maskRgba[(row + x) * 4];
      while (tail > head && maskRgba[(row + deque[tail - 1]) * 4] <= val) tail--;
      deque[tail++] = x;
    }
    for (let x = 0; x < w; x++) {
      const enter = x + r;
      if (enter < w) {
        const val = maskRgba[(row + enter) * 4];
        while (tail > head && maskRgba[(row + deque[tail - 1]) * 4] <= val) tail--;
        deque[tail++] = enter;
      }
      if (deque[head] < x - r) head++;
      horiz[row + x] = maskRgba[(row + deque[head]) * 4];
    }
  }

  // Vertical pass: O(w) deque sliding maximum per column
  const deque = new Int32Array(h);
  for (let x = 0; x < w; x++) {
    let head = 0;
    let tail = 0;
    for (let y = 0; y < Math.min(r, h); y++) {
      const val = horiz[y * w + x];
      while (tail > head && horiz[deque[tail - 1] * w + x] <= val) tail--;
      deque[tail++] = y;
    }
    for (let y = 0; y < h; y++) {
      const enter = y + r;
      if (enter < h) {
        const val = horiz[enter * w + x];
        while (tail > head && horiz[deque[tail - 1] * w + x] <= val) tail--;
        deque[tail++] = enter;
      }
      if (deque[head] < y - r) head++;
      const v = horiz[deque[head] * w + x];
      const p = (y * w + x) * 4;
      out[p] = out[p + 1] = out[p + 2] = v;
      out[p + 3] = 255;
    }
  }
  return out;
}

/** Extract RGBA cutout layer pixels by multiplying source alpha with the grayscale mask. */
export function extractMaskedPixels(
  sourceRgba: Uint8ClampedArray,
  maskRgba: Uint8ClampedArray,
  w: number,
  h: number,
): Uint8ClampedArray {
  const n = Math.min(sourceRgba.length, maskRgba.length, w * h * 4);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < n; i += 4) {
    const m = maskRgba[i] / 255;
    if (m <= 0) continue;
    out[i] = sourceRgba[i];
    out[i + 1] = sourceRgba[i + 1];
    out[i + 2] = sourceRgba[i + 2];
    out[i + 3] = Math.round(sourceRgba[i + 3] * m);
  }
  return out;
}

/** O(w*h) separable 1D box blur on scalar [0..255] values for soft mask feathering. */
function boxBlurScalar(src: Uint8ClampedArray, w: number, h: number, radius: number): Float32Array {
  const n = w * h;
  if (radius <= 0) {
    const exact = new Float32Array(n);
    for (let i = 0; i < n; i++) exact[i] = src[i * 4];
    return exact;
  }
  const tmp = new Float32Array(n);
  const out = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    let count = 0;
    for (let x = 0; x <= Math.min(radius, w - 1); x++) {
      sum += src[(row + x) * 4];
      count++;
    }
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / count;
      const removeX = x - radius;
      const addX = x + radius + 1;
      if (removeX >= 0) {
        sum -= src[(row + removeX) * 4];
        count--;
      }
      if (addX < w) {
        sum += src[(row + addX) * 4];
        count++;
      }
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    let count = 0;
    for (let y = 0; y <= Math.min(radius, h - 1); y++) {
      sum += tmp[y * w + x];
      count++;
    }
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / count;
      const removeY = y - radius;
      const addY = y + radius + 1;
      if (removeY >= 0) {
        sum -= tmp[removeY * w + x];
        count--;
      }
      if (addY < h) {
        sum += tmp[addY * w + x];
        count++;
      }
    }
  }
  return out;
}

/** Composite clean-plate inpainting strictly inside the dilated cutout mask while keeping
 *  unmasked background pixels bit-identical to `originalRgba`. */
export function compositeCleanPlate(
  originalRgba: Uint8ClampedArray,
  inpaintedRgba: Uint8ClampedArray,
  maskRgba: Uint8ClampedArray,
  w: number,
  h: number,
  featherRadius = 3,
): Uint8ClampedArray {
  const blurred = boxBlurScalar(maskRgba, w, h, Math.max(0, Math.round(featherRadius)));
  const out = new Uint8ClampedArray(originalRgba.length);
  const n = Math.min(w * h, Math.floor(originalRgba.length / 4), Math.floor(inpaintedRgba.length / 4));
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    // Keep zero-feather pixels strictly 0 so untouched background suffers zero quantization noise
    const a = maskRgba[i] === 0 && blurred[p] < 1 ? 0 : Math.min(1, blurred[p] / 255);
    if (a <= 0) {
      out[i] = originalRgba[i];
      out[i + 1] = originalRgba[i + 1];
      out[i + 2] = originalRgba[i + 2];
      out[i + 3] = originalRgba[i + 3];
    } else if (a >= 1) {
      out[i] = inpaintedRgba[i];
      out[i + 1] = inpaintedRgba[i + 1];
      out[i + 2] = inpaintedRgba[i + 2];
      out[i + 3] = originalRgba[i + 3];
    } else {
      const inv = 1 - a;
      out[i] = Math.round(originalRgba[i] * inv + inpaintedRgba[i] * a);
      out[i + 1] = Math.round(originalRgba[i + 1] * inv + inpaintedRgba[i + 1] * a);
      out[i + 2] = Math.round(originalRgba[i + 2] * inv + inpaintedRgba[i + 2] * a);
      out[i + 3] = originalRgba[i + 3];
    }
  }
  return out;
}
