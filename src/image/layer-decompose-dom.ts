import { blankCanvas } from "./editor/bitmaps";

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error("Could not encode PNG."))), "image/png");
  });
}
import {
  cleanPlatePrompt,
  completeHiddenPrompt,
  compositeCleanPlate,
  DECOMPOSE_FG_PROMPT,
  DECOMPOSE_MIN_COVERAGE,
  DECOMPOSE_TEXT_PROMPT,
  emptyScenePrompt,
  refinePatchPrompt,
  markedPatchPrompt,
  PLATE_MARK_RGB,
  PLATE_CHECK_PROMPT,
  PLATE_CHECK_THRESHOLD,
  LAYER_KINDS,
  PLATE_REDRAW_MIN,
  LAMA_ALONE_DEPTH,
  PLATE_LEFTOVER_MAX,
  plainSurround,
  plateWays,
  type PlateWay,
  dilateMask,
  extractMaskedPixels,
  maskCoverage,
  subtractMask,
  unionMasks,
} from "./layer-decompose";
import { maskBox } from "../team/canvas/crop-stitch";
import { fillFromSurroundings, holeDepth, matchToneAround } from "./hole-fill";
import { completionCrop, hiddenPart, takeCompleted } from "./layer-complete";
import { alphaMask, apartObjects, layerNames, objectKinds, leftoverShare, markShare, paintMask, meanChange, standingFinds, distinctObjects, matteInsideMask, nearestOwner, roomOfOwner, settleOnUnder, solidUnderNeighbours, textApartFromObjects } from "./layer-objects";

export type DecomposeRunner = {
  uploadPng: (canvas: HTMLCanvasElement, kind: "image" | "mask", name: string) => Promise<{ id: string }>;
  runSegment: (sourceAssetId: string, prompt: string) => Promise<string | null>;
  /** One mask per object, when the segment model can give them: then every object gets its own layer. `threshold`
   *  (0..1) raises how sure the model must be, where it has that setting. */
  runInstances?: (sourceAssetId: string, prompt: string, threshold?: number) => Promise<string[] | null>;
  /** A cut-out with soft alpha of one picture, when a matte model is ready: object edges are refined with it. */
  runMatte?: (sourceAssetId: string) => Promise<string | null>;
  runCleanPlate: (prefilledAssetId: string, prompt: string) => Promise<string | null>;
  /** The app's masked Remove, when it is ready: it gets the real mask (white = remove) and is tried first. The
   *  unmasked edit above is the fallback when it fails or is missing. */
  runMaskedPlate?: (prefilledAssetId: string, maskAssetId: string, prompt: string) => Promise<string | null>;
  /** Fills the mask (white) from its surroundings with no prompt (LaMa), when it is ready: the first fill is then a
   *  believable background in about a second instead of a soft wash. */
  runRemove?: (sourceAssetId: string, maskAssetId: string) => Promise<string | null>;
  loadRgba: (assetId: string, width: number, height: number) => Promise<Uint8ClampedArray>;
};

export type DecomposedLayers = {
  cleanPlate: HTMLCanvasElement;
  foreground: HTMLCanvasElement;
  /** The foreground object by object, biggest first; one entry (the foreground) without separate masks. */
  objects: HTMLCanvasElement[];
  text: HTMLCanvasElement | null;
  /** One name per object layer ("Person", "Person 2", "Vehicle", "Foreground cutout"). */
  names: string[];
  /** The text layer lies under the objects: one of them covers it (a hand on a poster), and its covered part was drawn. */
  textBelow?: boolean;
};

function canvasFromRgba(rgba: Uint8ClampedArray, w: number, h: number): HTMLCanvasElement {
  const out = blankCanvas(w, h);
  const ctx = out.getContext("2d")!;
  const img = new ImageData(new Uint8ClampedArray(rgba), w, h);
  ctx.putImageData(img, 0, 0);
  return out;
}

/** What a tool keeps of the split. `objects: false` (Canvas, which places the plate, the foreground and the text only)
 *  skips what only the object layers use: their soft edges, their names and their completed hidden parts. The plate,
 *  the foreground and the text layer (with its completion) are the same either way. */
export type DecomposeOptions = { objects?: boolean };

/** Shared DOM orchestrator for flat-image decomposition across FotoField and Canvas. */
export async function decomposeImageToCanvases(
  flatCanvas: HTMLCanvasElement,
  runner: DecomposeRunner,
  options: DecomposeOptions = {},
): Promise<DecomposedLayers> {
  const wantObjects = options.objects !== false;
  const w = flatCanvas.width;
  const h = flatCanvas.height;
  if (w <= 0 || h <= 0) throw new Error("Source picture is empty.");

  const srcCtx = flatCanvas.getContext("2d", { willReadFrequently: true })!;
  const origRgba = new Uint8ClampedArray(srcCtx.getImageData(0, 0, w, h).data);

  const srcAsset = await runner.uploadPng(flatCanvas, "image", `decompose-src-${Date.now()}.png`);
  const instanceIds = (await runner.runInstances?.(srcAsset.id, DECOMPOSE_FG_PROMPT)) ?? [];
  const instances = apartObjects(distinctObjects(await Promise.all(instanceIds.slice(0, 12).map(id => runner.loadRgba(id, w, h)))), w, h);
  let mFg: Uint8ClampedArray;
  if (instances.length) mFg = instances.reduce((all, one) => unionMasks(all, one));
  else {
    const fgMaskId = await runner.runSegment(srcAsset.id, DECOMPOSE_FG_PROMPT);
    if (!fgMaskId) throw new Error("Foreground segmentation did not finish.");
    mFg = await runner.loadRgba(fgMaskId, w, h);
  }
  if (maskCoverage(mFg) < DECOMPOSE_MIN_COVERAGE) {
    throw new Error("No clear foreground subject was detected to separate.");
  }

  let mText: Uint8ClampedArray | null = null;
  let hasText = false;
  try {
    const textMaskId = await runner.runSegment(srcAsset.id, DECOMPOSE_TEXT_PROMPT);
    if (textMaskId) {
      const found = await runner.loadRgba(textMaskId, w, h);
      // With separate objects, a text patch inside one of them stays part of that object.
      const candidate = instances.length ? textApartFromObjects(found, mFg, w, h) : found;
      if (maskCoverage(candidate) >= DECOMPOSE_MIN_COVERAGE) {
        mText = candidate;
        hasText = true;
      }
    }
  } catch {
    // Text/logo detection is optional enhancement; foreground + clean plate proceed cleanly.
  }

  const fgOnlyMask = hasText && mText ? subtractMask(mFg, mText) : mFg;
  const fgRgba = extractMaskedPixels(origRgba, fgOnlyMask, w, h);
  const textRgba = hasText && mText ? extractMaskedPixels(origRgba, mText, w, h) : null;

  /* Each object on its own crop through the matte model. Towards the background the matte decides the edge, with
     room for loose hair; towards another object the segment mask does. The hard mask on any failure. */
  const reach = Math.max(8, Math.round(Math.min(w, h) * 0.06));
  const border = Math.max(3, Math.round(Math.min(w, h) * 0.004));
  const objectRgba: Uint8ClampedArray[] = [];
  let shown: Uint8ClampedArray = hasText && mText ? unionMasks(mFg, mText) : mFg;
  const masks = (instances.length ? instances : [mFg]).map(instance => hasText && mText ? subtractMask(instance, mText) : instance);
  const owner = wantObjects && runner.runMatte ? nearestOwner(hasText && mText ? [...masks, mText] : masks, w, h) : null;
  for (const [index, mask] of masks.entries()) {
    let rgba = instances.length ? extractMaskedPixels(origRgba, mask, w, h) : fgRgba;
    const box = wantObjects && runner.runMatte ? maskBox(mask, w, h, reach) : null;
    if (box && owner && runner.runMatte) {
      try {
        const crop = blankCanvas(box.w, box.h);
        crop.getContext("2d")!.drawImage(flatCanvas, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
        const cropAsset = await runner.uploadPng(crop, "image", `decompose-object-${Date.now()}.png`);
        const matteId = await runner.runMatte(cropAsset.id);
        const room = roomOfOwner(mask, dilateMask(mask, w, h, reach), owner, index);
        const matted = matteId ? matteInsideMask(await runner.loadRgba(matteId, box.w, box.h), box, mask, room, w, h) : null;
        if (matted) { rgba = matted; shown = unionMasks(shown, alphaMask(matted)); }
      } catch {
        // Edge refinement is an enhancement; the hard mask still gives a usable layer.
      }
    }
    /* Seamless with everything stacked above it: the later objects and the text layer. */
    const above = hasText && mText ? [...masks.slice(index + 1), mText] : masks.slice(index + 1);
    if (above.length) {
      if (rgba === fgRgba) rgba = new Uint8ClampedArray(rgba);
      solidUnderNeighbours(rgba, origRgba, dilateMask(mask, w, h, border), dilateMask(above.reduce((all, one) => unionMasks(all, one)), w, h, border));
    }
    objectRgba.push(rgba === fgRgba ? new Uint8ClampedArray(rgba) : rgba);
  }

  /* Names: the same search asked kind by kind (person, animal, vehicle) until every object has one. */
  const labelled: { label: string; masks: Uint8ClampedArray[] }[] = [];
  let kinds: (string | null)[] = masks.map(() => null);
  if (wantObjects && instances.length && runner.runInstances) {
    for (const kind of LAYER_KINDS) {
      if (kinds.every(Boolean)) break;
      const ids = (await runner.runInstances(srcAsset.id, kind.prompt, PLATE_CHECK_THRESHOLD).catch(() => null)) ?? [];
      labelled.push({ label: kind.label, masks: await Promise.all(ids.slice(0, 12).map(id => runner.loadRgba(id, w, h))) });
      kinds = objectKinds(masks, labelled);
    }
  }

  /* Hidden parts completed: a layer that one in front of it covers gets the covered part drawn by the edit
     model, on its own crop on grey with the part marked magenta, so it moves without a hole. A text layer that an
     object covers (a hand on a poster) then lies under the objects. Two tries each, at most three layers. */
  const objectAlphas = objectRgba.map(rgba => alphaMask(rgba));
  const hiddenOf = new Map<Uint8ClampedArray, Uint8ClampedArray>();
  let completions = 0;
  const completeHidden = async (layer: Uint8ClampedArray, front: Uint8ClampedArray | undefined) => {
    if (!front || completions >= 3) return;
    const own = alphaMask(layer), hidden = hiddenPart(own, front, w, h, reach);
    const box = hidden ? maskBox(unionMasks(own, hidden), w, h, border * 4) : undefined;
    if (!hidden || !box) return;
    completions++;
    const crop = canvasFromRgba(completionCrop(layer, hidden, box, w), box.w, box.h);
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const id = await runner.runCleanPlate((await runner.uploadPng(crop, "image", `decompose-complete-${Date.now()}.png`)).id, completeHiddenPrompt());
        if (!id) continue;
        const trial = new Uint8ClampedArray(layer);
        if (takeCompleted(trial, await runner.loadRgba(id, box.w, box.h), hidden, box, w) < 0) continue;
        layer.set(trial);
        hiddenOf.set(layer, hidden);
        return;
      } catch {
        // Completion is an enhancement: the layer keeps its hole, as before.
      }
    }
  };
  const union = (masks: Uint8ClampedArray[]) => masks.length ? masks.reduce((all, one) => unionMasks(all, one)) : undefined;
  if (textRgba) await completeHidden(textRgba, union(objectAlphas));
  const textBelow = !!textRgba && hiddenOf.has(textRgba);
  if (wantObjects) for (const [index, rgba] of objectRgba.entries()) await completeHidden(rgba, union(objectAlphas.slice(index + 1)));

  /* The plate is redrawn wherever a layer shows something, so loose hair the masks missed does not stay behind. */
  const dilated = dilateMask(shown, w, h, 6);

  /* The plate, as a chain with a check. Each way is tried in turn; after each, the same object search looks at the
     new background: something still (or again) standing where things were removed sends the next way in. The
     cleanest wins. Ways: the app's masked Remove; the edit model on the picture whose removed area is a soft wash of
     its surroundings (no outline left for it to fill with a figure); the edit model on the picture itself. When every
     model plate still shows something, the wash itself is the plate: soft, but nothing stands in it. */
  let washed: string | undefined, washPixels: Uint8ClampedArray | undefined, washByRemover = false;
  const washedId = async () => {
    if (washed) return washed;
    if (runner.runRemove) {
      const maskAsset = await runner.uploadPng(canvasFromRgba(dilated, w, h), "mask", `decompose-remove-mask-${Date.now()}.png`);
      const removed = await runner.runRemove(srcAsset.id, maskAsset.id).catch(() => null);
      if (removed) { washPixels = await runner.loadRgba(removed, w, h); washByRemover = true; return (washed = removed); }
    }
    return surroundWash();
  };
  /* The removed area filled from its surroundings in the browser: soft, exact on a plain background. */
  const surroundWash = async () => {
    const canvas = blankCanvas(w, h);
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(flatCanvas, 0, 0);
    const image = ctx.getImageData(0, 0, w, h);
    fillFromSurroundings(image.data, dilated, w, h);
    washPixels = image.data;
    ctx.putImageData(image, 0, 0);
    return (washed = (await runner.uploadPng(canvas, "image", `decompose-prefill-${Date.now()}.png`)).id);
  };
  const refineWash = async () => runner.runCleanPlate(await washedId(), refinePatchPrompt());
  /* The removed area painted flat magenta: an edit model that keeps a soft wash as part of the picture still reads a
     flat unnatural patch as a hole to fill. Each object's hole is a plain rectangle around it: a hole shaped like a
     person is filled with a new person (poster picture). Only the removed area itself is taken from the result. */
  const marked = async () => {
    const canvas = blankCanvas(w, h);
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(flatCanvas, 0, 0);
    const image = ctx.getImageData(0, 0, w, h);
    const paint = (i: number) => { image.data[i] = PLATE_MARK_RGB[0]; image.data[i + 1] = PLATE_MARK_RGB[1]; image.data[i + 2] = PLATE_MARK_RGB[2]; image.data[i + 3] = 255; };
    for (let i = 0; i < dilated.length; i += 4) if (dilated[i] > 127) paint(i);
    /* Rectangles only around objects, never around scattered lettering, and only while small: a hole over half the
       picture comes back as paint (tram signs, 2026-12-10). */
    for (const mask of masks) {
      const box = maskBox(mask, w, h, border * 3);
      if (box && box.w * box.h <= 0.4 * w * h) for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) paint((y * w + x) * 4);
    }
    ctx.putImageData(image, 0, 0);
    return runner.runCleanPlate((await runner.uploadPng(canvas, "image", `decompose-marked-${Date.now()}.png`)).id, markedPatchPrompt());
  };
  const masked = async () => {
    const maskAsset = await runner.uploadPng(canvasFromRgba(dilated, w, h), "mask", `decompose-plate-mask-${Date.now()}.png`);
    return runner.runMaskedPlate!(await washedId(), maskAsset.id, cleanPlatePrompt());
  };
  const run: Record<PlateWay, () => Promise<string | null>> = {
    surround: surroundWash, remover: washedId, marked, masked, refine: refineWash,
    empty: () => runner.runCleanPlate(srcAsset.id, emptyScenePrompt(hasText)),
  };
  /* The order is decided in plateWays (layer-decompose.ts). The edit model is not reliable from one try to the next
     (about half the marked holes came back unchanged on the poster picture, 2026-12-10); the first plate that passes
     ends the chain, so the usual cost is one or two tries. With the fast remover its fill is the plate when no model
     plate passes (judged below like the wash). */
  const plateOrder = plateWays({
    plain: plainSurround(origRgba, dilated, w, h),
    narrow: holeDepth(dilated, w, h) <= LAMA_ALONE_DEPTH * Math.min(w, h),
    remover: !!runner.runRemove,
    masked: !!runner.runMaskedPlate,
  });
  const ways = plateOrder.ways.map(way => run[way]);
  /* A plate is judged twice: nothing standing in the removed area (a figure found there, lettering when there is a text
     layer, an object kept where it was, paint of the marked try), and the area really redrawn, not the wash handed back. */
  const textRegion = hasText && mText ? dilateMask(mText, w, h, border) : null;
  const objectMasks = hasText && mText ? [...masks, mText] : masks;
  const judge = async (plateId: string) => {
    const found = (await runner.runInstances?.(plateId, PLATE_CHECK_PROMPT, PLATE_CHECK_THRESHOLD).catch(() => null)) ?? [];
    const masks = await Promise.all(found.slice(0, 12).map(id => runner.loadRgba(id, w, h)));
    const plate = await runner.loadRgba(plateId, w, h);
    /* Redrawn: the area moved away from the wash. */
    const change = washPixels ? meanChange(plate, washPixels, dilated) : 255;
    /* Lettering is judged like figures: only a sure find lying mostly inside the old text area counts (a brick wall
       read as "letters" around it does not). */
    const textFound = textRegion ? (await runner.runInstances?.(plateId, DECOMPOSE_TEXT_PROMPT, PLATE_CHECK_THRESHOLD).catch(() => null)) ?? [] : [];
    const textLeft = textRegion ? leftoverShare(await Promise.all(textFound.slice(0, 12).map(id => runner.loadRgba(id, w, h))), textRegion) : 0;
    /* A plate that kept a removed object where it was (barely changed there) still shows it, whatever the search finds. */
    /* Paint of the marked try left in it is a hole, as bad as a figure. */
    const kept = objectMasks.some(mask => meanChange(plate, origRgba, mask) < PLATE_REDRAW_MIN) || markShare(plate, dilated, origRgba) > 0.02 ? 1 : 0;
    /* Any sure figure standing in the area fails it, however small (an invented passer-by on the tram picture). */
    const figure = standingFinds(masks, dilated) ? 1 : 0;
    return { leftover: Math.max(leftoverShare(masks, dilated), figure, textLeft, kept), change };
  };
  /* Best first: no figure left, then the stronger redraw. */
  const better = (a: { leftover: number; change: number }, b: { leftover: number; change: number }) =>
    (a.leftover < PLATE_LEFTOVER_MAX) !== (b.leftover < PLATE_LEFTOVER_MAX) ? a.leftover < PLATE_LEFTOVER_MAX : a.change > b.change;
  let cleanId: string | null = null, best: { leftover: number; change: number } | null = null;
  /* A plain surrounding is filled from itself, with no model asked. */
  if (plateOrder.direct) {
    const id = await run[plateOrder.direct]().catch(() => null);
    if (id) { cleanId = id; best = { leftover: 0, change: 255 }; }
  }
  /* A narrow hole is filled believably by the fast remover alone: when its fill passes the same check (nothing
     standing, no lettering or object left), it is the plate and the edit model is not asked at all. */
  if (!cleanId && plateOrder.trial) {
    const id = await run[plateOrder.trial]().catch(() => null);
    const score = id && washByRemover ? await judge(id).catch(() => null) : null;
    if (id && score && score.leftover < PLATE_LEFTOVER_MAX) { cleanId = id; best = score; }
  }
  for (const way of cleanId ? [] : ways) {
    const id = await way().catch(() => null);
    if (!id) continue;
    const score = await judge(id).catch(() => ({ leftover: 0, change: 255 }));
    if (!best || better(score, best)) { cleanId = id; best = score; }
    if (score.leftover < PLATE_LEFTOVER_MAX && score.change >= PLATE_REDRAW_MIN) break;
  }
  /* No plate passed: the soft wash is one more candidate, judged the same way, and the plate with the least left
     standing wins (a plate that removed the person but kept a poster beats a wash the check still reads as a figure). */
  if (!best || best.leftover >= PLATE_LEFTOVER_MAX) {
    const wash = await washedId().catch(() => null);
    const washLeft = wash ? (await judge(wash).catch(() => null))?.leftover ?? Infinity : Infinity;
    if (wash && washLeft < (best?.leftover ?? Infinity)) cleanId = wash;
  }
  if (!cleanId) throw new Error("Clean-plate background reconstruction did not finish.");
  const rawCleanRgba = await runner.loadRgba(cleanId, w, h);
  /* Small paint the marked try left (it passed the check, so under 2 % of the removed area) is filled from the
     remover's fill or the wash there, instead of staying pink in an otherwise good plate. */
  const paint = cleanId === washed ? null : paintMask(rawCleanRgba, dilated, origRgba);
  if (paint && (await washedId().catch(() => null)) && washPixels) {
    const spots = dilateMask(paint, w, h, 3);
    for (let i = 0; i < spots.length; i += 4) if (spots[i] > 127 && dilated[i] > 127) for (let c = 0; c < 3; c++) rawCleanRgba[i + c] = washPixels[i + c];
  }

  /* The redraw brought to the tone around it first: no lighter strip where a removed object stood. */
  const cleanPlateRgba = compositeCleanPlate(origRgba, cleanId === washed ? rawCleanRgba : matchToneAround(rawCleanRgba, origRgba, dilated, w, h), dilated, w, h, 4);

  /* Bottom to top, every layer is settled on what lies under it: all layers together show the picture exactly. A
     completed part is left as drawn: it lies under the layer in front, and is what shows under that layer's soft edge. */
  const under = new Uint8ClampedArray(cleanPlateRgba);
  const objectText = textRgba ? new Uint8ClampedArray(textRgba) : null;
  if (objectText && textRgba && hiddenOf.has(textRgba)) hiddenOf.set(objectText, hiddenOf.get(textRgba)!);
  const settle = (rgba: Uint8ClampedArray) => {
    const hidden = hiddenOf.get(rgba);
    const drawn = hidden ? new Uint8ClampedArray(rgba) : null;
    if (hidden) for (let i = 0; i < rgba.length; i += 4) if (hidden[i] > 127) rgba[i + 3] = 0;
    settleOnUnder(rgba, origRgba, under);
    if (hidden && drawn) for (let i = 0; i < rgba.length; i += 4) if (hidden[i] > 127 && drawn[i + 3]) {
      for (let c = 0; c < 4; c++) rgba[i + c] = drawn[i + c];
      for (let c = 0; c < 3; c++) under[i + c] = drawn[i + c];
    }
  };
  const order = textBelow && objectText ? [objectText, ...objectRgba] : objectText ? [...objectRgba, objectText] : objectRgba;
  for (const rgba of order) settle(rgba);

  return {
    cleanPlate: canvasFromRgba(cleanPlateRgba, w, h),
    foreground: canvasFromRgba(fgRgba, w, h),
    objects: objectRgba.map(rgba => canvasFromRgba(rgba, w, h)),
    text: objectText ? canvasFromRgba(objectText, w, h) : textRgba ? canvasFromRgba(textRgba, w, h) : null,
    textBelow,
    names: layerNames(kinds),
  };
}

export async function canvasToPngFile(canvas: HTMLCanvasElement, filename: string): Promise<File> {
  return new File([await canvasToPngBlob(canvas)], filename, { type: "image/png" });
}
