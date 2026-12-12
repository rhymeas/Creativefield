import { blankCanvas } from "./editor/bitmaps";
import { canvasPng as canvasToPngBlob } from "./fast-png";
import {
  cleanPlatePrompt,
  completeHiddenPrompt,
  compositeCleanPlate,
  DECOMPOSE_FG_PROMPT,
  DECOMPOSE_MIN_COVERAGE,
  DECOMPOSE_TEXT_PROMPT,
  emptyScenePrompt,
  namedRemovePrompt,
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
import { timedRunner, timingSummary, type StepTime } from "./decompose-timing";
import { alphaMask, apartObjects, dropSpecks, layerNames, objectKinds, leftoverShare, markShare, paintMask, softenHardEdge, meanChange, standingFinds, distinctObjects, matteInsideMask, nearestOwner, roomOfOwner, settleOnUnder, solidUnderNeighbours, textApartFromObjects } from "./layer-objects";

export type DecomposeRunner = {
  uploadPng: (canvas: HTMLCanvasElement, kind: "image" | "mask", name: string) => Promise<{ id: string }>;
  runSegment: (sourceAssetId: string, prompt: string) => Promise<string | null>;
  /** One mask per object, when the segment model can give them: then every object gets its own layer. `threshold`
   *  (0..1) raises how sure the model must be, where it has that setting. */
  runInstances?: (sourceAssetId: string, prompt: string, threshold?: number) => Promise<string[] | null>;
  /** A cut-out with soft alpha of one picture, when a matte model is ready: object edges are refined with it. */
  runMatte?: (sourceAssetId: string) => Promise<string | null>;
  /** The same for a box of the stored picture, cut where the model runs (the warm helper); null sends a crop to
   *  `runMatte` instead. */
  runMatteIn?: (sourceAssetId: string, box: { x: number; y: number; w: number; h: number }) => Promise<string | null>;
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
  /** The text layer lies under the objects: one of them covers it (a hand on a poster). */
  textBelow?: boolean;
  /** Layers partly covered by ones in front, with what draws the covered part when it is uncovered. */
  covered?: CoveredLayer[];
  /** The background redrawn by the image model, when the layers came back with the fast fill first: it resolves to
   *  the better plate, or null when the fill stays. */
  improvedPlate?: Promise<HTMLCanvasElement | null>;
  /** Every model call of this split with its start and length (ms), and the whole split's length. */
  timings?: { total: number; steps: StepTime[] };
};

/** A layer partly covered by the object layers in front of it (`front`, by index). `complete` asks the edit model for
 *  the covered part: it resolves to a picture holding only that part (transparent elsewhere), to lay under the layer's
 *  own pixels, or null when the model did not draw it. */
export type CoveredLayer = { layer: number | "text"; front: number[]; complete: () => Promise<HTMLCanvasElement | null> };

/** The covered part drawn on its own crop on grey with the part marked magenta; two tries. */
async function completeCovered(runner: DecomposeRunner, crop: Uint8ClampedArray, hidden: Uint8ClampedArray, box: { x: number; y: number; w: number; h: number }, w: number, h: number): Promise<HTMLCanvasElement | null> {
  const cropCanvas = canvasFromRgba(crop, box.w, box.h);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const id = await runner.runCleanPlate((await runner.uploadPng(cropCanvas, "image", `decompose-complete-${Date.now()}.png`)).id, completeHiddenPrompt());
      if (!id) continue;
      const part = new Uint8ClampedArray(w * h * 4);
      if (takeCompleted(part, await runner.loadRgba(id, box.w, box.h), hidden, box, w) < 0) continue;
      return canvasFromRgba(part, w, h);
    } catch {
      // Completion is an enhancement: the layer keeps its hole, as before.
    }
  }
  return null;
}

function canvasFromRgba(rgba: Uint8ClampedArray, w: number, h: number): HTMLCanvasElement {
  const out = blankCanvas(w, h);
  const ctx = out.getContext("2d")!;
  const img = new ImageData(new Uint8ClampedArray(rgba), w, h);
  ctx.putImageData(img, 0, 0);
  return out;
}

/** What a tool keeps of the split. `objects: false` (Canvas, which places the plate, the foreground and the text only)
 *  skips what only separate object layers need: their names and their completed hidden parts. The soft edges stay:
 *  the foreground is built from the object layers (user 2026-12-11: stair-step edges on the Canvas cutout). */
export type DecomposeOptions = {
  objects?: boolean;
  /** The image model's background: after the layers (default), before them (false), or not at all ("skip"). */
  polish?: boolean | "skip";
  /** The stored picture the flat canvas was drawn from, at its full size: used as is instead of a new upload. */
  sourceId?: string;
};

/** Shared DOM orchestrator for flat-image decomposition across FotoField and Canvas. */
export async function decomposeImageToCanvases(
  flatCanvas: HTMLCanvasElement,
  untimed: DecomposeRunner,
  options: DecomposeOptions = {},
): Promise<DecomposedLayers> {
  const wantObjects = options.objects !== false;
  const t0 = performance.now(), steps: StepTime[] = [];
  const runner = timedRunner(untimed, steps, t0);
  /* The browser's own work between model calls, as steps named "browser: ...": how long since the last mark. */
  let lastMark = performance.now();
  const mark = (what: string, from = lastMark) => {
    const now = performance.now();
    steps.push({ step: `browser: ${what}`, startMs: Math.round(from - t0), ms: Math.round(now - from), ok: true });
    lastMark = now;
  };
  const w = flatCanvas.width;
  const h = flatCanvas.height;
  if (w <= 0 || h <= 0) throw new Error("Source picture is empty.");

  const srcCtx = flatCanvas.getContext("2d", { willReadFrequently: true })!;
  const origRgba = new Uint8ClampedArray(srcCtx.getImageData(0, 0, w, h).data);

  /* A picture already stored at this size (a Canvas tile) is not encoded and sent again. */
  const srcAsset = options.sourceId ? { id: options.sourceId } : await runner.uploadPng(flatCanvas, "image", `decompose-src-${Date.now()}.png`);
  /* The lettering search runs while the objects are looked for: it needs only the picture. The objects are asked
     first: the word search answers in turn, and the objects are waited for first. */
  const objectSearch = runner.runInstances?.(srcAsset.id, DECOMPOSE_FG_PROMPT);
  const textSearch = runner.runSegment(srcAsset.id, DECOMPOSE_TEXT_PROMPT).catch(() => null);
  const instanceIds = (await objectSearch) ?? [];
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

  /* Each object's edges and the layer names are asked for now, while the lettering is still being looked for: edges run on their own helper beside the word search. The box comes from the object as found; taking
     the lettering away later only makes the object smaller, so it still fits. */
  const reach = Math.max(8, Math.round(Math.min(w, h) * 0.06));
  const edgesIn = async (box: { x: number; y: number; w: number; h: number }, index: number) => {
    let matteId = (await runner.runMatteIn?.(srcAsset.id, box).catch(() => null)) ?? null;
    if (!matteId && runner.runMatte) {
      const crop = blankCanvas(box.w, box.h);
      crop.getContext("2d")!.drawImage(flatCanvas, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
      matteId = await runner.runMatte((await runner.uploadPng(crop, "image", `decompose-object-${Date.now()}-${index}.png`)).id);
    }
    return matteId ? runner.loadRgba(matteId, box.w, box.h) : null;
  };
  const edgeJobs = (instances.length ? instances : [mFg]).map((mask, index) => {
    const box = runner.runMatte ? maskBox(mask, w, h, reach) : null;
    return box ? { box, rgba: edgesIn(box, index).catch(() => null) } : null;
  });
  /* Names: the same search asked kind by kind (person, animal, vehicle) until every object has one. */
  const labelled: { label: string; masks: Uint8ClampedArray[] }[] = [];
  const naming = wantObjects && instances.length && runner.runInstances ? (async () => {
    for (const kind of LAYER_KINDS) {
      if (objectKinds(instances, labelled).every(Boolean)) break;
      const ids = (await runner.runInstances!(srcAsset.id, kind.prompt, PLATE_CHECK_THRESHOLD).catch(() => null)) ?? [];
      labelled.push({ label: kind.label, masks: await Promise.all(ids.slice(0, 12).map(id => runner.loadRgba(id, w, h))) });
    }
  })().catch(() => undefined) : undefined;

  let mText: Uint8ClampedArray | null = null;
  let hasText = false;
  try {
    const textMaskId = await textSearch;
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

  mark("lettering mask", performance.now());
  const fgOnlyMask = hasText && mText ? subtractMask(mFg, mText) : mFg;
  const fgRgba = extractMaskedPixels(origRgba, fgOnlyMask, w, h);
  const textRgba = hasText && mText ? extractMaskedPixels(origRgba, mText, w, h) : null;

  /* Each object on its own crop through the matte model. Towards the background the matte decides the edge, with
     room for loose hair; towards another object the segment mask does. The hard mask on any failure. */
  const border = Math.max(3, Math.round(Math.min(w, h) * 0.004));
  const objectRgba: Uint8ClampedArray[] = [];
  let shown: Uint8ClampedArray = hasText && mText ? unionMasks(mFg, mText) : mFg;
  const masks = (instances.length ? instances : [mFg]).map(instance => hasText && mText ? subtractMask(instance, mText) : instance);
  mark("masks");
  const owner = runner.runMatte ? nearestOwner(hasText && mText ? [...masks, mText] : masks, w, h) : null;
  /* The edges asked for above, laid inside each object's final mask. */
  const mattes = await Promise.all(masks.map(async (mask, index) => {
    const job = edgeJobs[index];
    if (!job || !owner || !maskBox(mask, w, h, reach)) return null;
    try {
      const crop = await job.rgba;
      if (!crop) return null;
      const room = roomOfOwner(mask, dilateMask(mask, w, h, reach), owner, index);
      const matted = matteInsideMask(crop, job.box, mask, room, w, h);
      /* A loose speck the edge model kept beside the object (seen next to an ear) stays in the background. */
      if (matted) dropSpecks(matted, w, h);
      return matted;
    } catch {
      return null; // Edge refinement is an enhancement; the hard mask still gives a usable layer.
    }
  }));
  mark("edges inside masks");
  for (const [index, mask] of masks.entries()) {
    let rgba = instances.length ? extractMaskedPixels(origRgba, mask, w, h) : fgRgba;
    let matteDone = false;
    const matted = mattes[index];
    if (matted) { rgba = matted; shown = unionMasks(shown, alphaMask(matted)); matteDone = true; }
    /* No matte: the hard mask's stair steps are softened and laid onto the picture's edges instead. */
    if (!matteDone) {
      rgba = new Uint8ClampedArray(rgba);
      softenHardEdge(rgba, origRgba, w, h);
      shown = unionMasks(shown, alphaMask(rgba));
    }
    /* Seamless with everything stacked above it: the later objects and the text layer. */
    const above = hasText && mText ? [...masks.slice(index + 1), mText] : masks.slice(index + 1);
    if (above.length) {
      if (rgba === fgRgba) rgba = new Uint8ClampedArray(rgba);
      solidUnderNeighbours(rgba, origRgba, dilateMask(mask, w, h, border), dilateMask(above.reduce((all, one) => unionMasks(all, one)), w, h, border));
    }
    objectRgba.push(rgba === fgRgba ? new Uint8ClampedArray(rgba) : rgba);
  }

  /* The names are waited for only at the end (and by the named plate): the background does not need them. */
  let kinds: (string | null)[] = masks.map(() => null);
  const kindsKnown = Promise.resolve(naming).then(() => { if (labelled.length) kinds = objectKinds(masks, labelled); });

  /* Hidden parts (,): a layer that one in front of it covers keeps that part empty, and gets it drawn
     by the edit model only when asked, when the layer is uncovered (moved, hidden, deleted). Drawn during the split,
     the completions made it 16 to 96 s slower for parts most people never see. A text layer that an object covers (a
     hand on a poster) lies under the objects. At most three layers. */
  mark("object layers");
  const objectAlphas = objectRgba.map(rgba => alphaMask(rgba));
  const covered: CoveredLayer[] = [];
  const coverOf = (layer: number | "text", rgba: Uint8ClampedArray, fronts: number[]) => {
    if (!fronts.length || covered.length >= 3) return;
    const own = alphaMask(rgba), hidden = hiddenPart(own, fronts.map(i => objectAlphas[i]).reduce((all, one) => unionMasks(all, one)), w, h, reach);
    const box = hidden ? maskBox(unionMasks(own, hidden), w, h, border * 4) : undefined;
    if (!hidden || !box) return;
    const crop = completionCrop(rgba, hidden, box, w);
    /* The layers in front that actually lie over the part: only moving, hiding or deleting one of them uncovers it. */
    const near = dilateMask(hidden, w, h, 2);
    const by = fronts.filter(i => { const a = objectAlphas[i]; for (let p = 0; p < a.length; p += 4) if (a[p] > 127 && near[p] > 127) return true; return false; });
    covered.push({ layer, front: by.length ? by : fronts, complete: () => completeCovered(runner, crop, hidden, box, w, h) });
  };
  if (textRgba) coverOf("text", textRgba, objectAlphas.map((_, i) => i));
  const textBelow = covered.some(one => one.layer === "text");
  if (wantObjects) for (const index of objectRgba.keys()) coverOf(index, objectRgba[index], objectAlphas.map((_, i) => i).slice(index + 1));

  /* The plate is redrawn wherever a layer shows something, so loose hair the masks missed does not stay behind. */
  mark("hidden parts");
  const dilated = dilateMask(shown, w, h, 6);

  /* The plate, as a chain with a check. Each way is tried in turn; after each, the same object search looks at the
     new background: something still (or again) standing where things were removed sends the next way in. The
     cleanest wins. Ways: the app's masked Remove; the edit model on the picture whose removed area is a soft wash of
     its surroundings (no outline left for it to fill with a figure); the edit model on the picture itself. When every
     model plate still shows something, the wash itself is the plate: soft, but nothing stands in it. */
  let washed: string | undefined, washPixels: Uint8ClampedArray | undefined, washByRemover = false;
  /* The hole goes up once, and a whole picture is fetched once: the fill, the masked way and the checks share them. */
  let holeMask: Promise<string> | undefined;
  const holeMaskId = () => (holeMask ??= runner.uploadPng(canvasFromRgba(dilated, w, h), "mask", `decompose-hole-${Date.now()}.png`).then(asset => asset.id));
  const fetched = new Map<string, Promise<Uint8ClampedArray>>();
  const loadFull = (id: string) => {
    if (!fetched.has(id)) fetched.set(id, runner.loadRgba(id, w, h));
    return fetched.get(id)!;
  };
  const washedId = async () => {
    if (washed) return washed;
    if (runner.runRemove) {
      const removed = await runner.runRemove(srcAsset.id, await holeMaskId()).catch(() => null);
      if (removed) { washPixels = await loadFull(removed); washByRemover = true; return (washed = removed); }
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
    return runner.runMaskedPlate!(await washedId(), await holeMaskId(), cleanPlatePrompt());
  };
  const run: Record<PlateWay, () => Promise<string | null>> = {
    surround: surroundWash, remover: washedId, marked, masked, refine: refineWash,
    empty: () => runner.runCleanPlate(srcAsset.id, emptyScenePrompt(hasText)),
    named: async () => {
      await kindsKnown;
      /* Canvas skips the layer names; the sentence needs them, so the kinds are looked up here when missing. */
      if (instances.length && runner.runInstances && kinds.every(kind => !kind)) {
        for (const kind of LAYER_KINDS) {
          if (kinds.every(Boolean)) break;
          const ids = (await runner.runInstances(srcAsset.id, kind.prompt, PLATE_CHECK_THRESHOLD).catch(() => null)) ?? [];
          labelled.push({ label: kind.label, masks: await Promise.all(ids.slice(0, 12).map(id => runner.loadRgba(id, w, h))) });
          kinds = objectKinds(masks, labelled);
        }
      }
      const id = await runner.runCleanPlate(srcAsset.id, namedRemovePrompt(kinds));
      /* The lettering is not named (the model drops one of two things asked for): its area comes from the fill. */
      if (!id || !textRegion || !(await washedId().catch(() => null)) || !washPixels) return id;
      const plate = new Uint8ClampedArray(await loadFull(id));
      for (let i = 0; i < plate.length; i += 4) if (textRegion[i] > 127) for (let c = 0; c < 3; c++) plate[i + c] = washPixels[i + c];
      const canvas = blankCanvas(w, h);
      canvas.getContext("2d")!.putImageData(new ImageData(plate, w, h), 0, 0);
      return (await runner.uploadPng(canvas, "image", `decompose-named-${Date.now()}.png`)).id;
    },
  };
  /* The order is decided in plateWays (layer-decompose.ts). The edit model is not reliable from one try to the next
     (the named try removed the person 3 of 5 times, the marked hole 1 of 7, 2026-12-11,); the first plate that passes
     ends the chain, so the usual cost is one or two tries. With the fast remover its fill is the plate when no model
     plate passes (judged below like the wash). */
  const plateOrder = plateWays({
    plain: plainSurround(origRgba, dilated, w, h),
    narrow: holeDepth(dilated, w, h) <= LAMA_ALONE_DEPTH * Math.min(w, h),
    remover: !!runner.runRemove,
    masked: !!runner.runMaskedPlate,
  });
  const ways = plateOrder.ways.map(way => run[way]);
  mark("plate plan");
  /* A plate is judged twice: nothing standing in the removed area (a figure found there, lettering when there is a text
     layer, an object kept where it was, paint of the marked try), and the area really redrawn, not the wash handed back. */
  const textRegion = hasText && mText ? dilateMask(mText, w, h, border) : null;
  const objectMasks = hasText && mText ? [...masks, mText] : masks;
  const judge = async (plateId: string) => {
    const plate = await loadFull(plateId);
    /* Redrawn: the area moved away from the wash. */
    const change = washPixels ? meanChange(plate, washPixels, dilated) : 255;
    /* A plate that kept a removed object where it was (barely changed there) still shows it, whatever the search finds.
       Paint of the marked try left in it is a hole, as bad as a figure. Either fails it fully: no search is asked. */
    const kept = objectMasks.some(mask => meanChange(plate, origRgba, mask) < PLATE_REDRAW_MIN) || markShare(plate, dilated, origRgba) > 0.02;
    if (kept) return { leftover: 1, change };
    /* Figures and lettering are looked for at once. Lettering is judged like figures: only a sure find lying mostly
       inside the old text area counts (a brick wall read as "letters" around it does not). */
    const search = async (prompt: string) => {
      const ids = (await runner.runInstances?.(plateId, prompt, PLATE_CHECK_THRESHOLD).catch(() => null)) ?? [];
      return Promise.all(ids.slice(0, 12).map(id => runner.loadRgba(id, w, h)));
    };
    const [masks, textFinds] = await Promise.all([search(PLATE_CHECK_PROMPT), textRegion ? search(DECOMPOSE_TEXT_PROMPT) : Promise.resolve([])]);
    const textLeft = textRegion ? leftoverShare(textFinds, textRegion) : 0;
    /* Any sure figure standing in the area fails it, however small (an invented passer-by on the tram picture). */
    const figure = standingFinds(masks, dilated) ? 1 : 0;
    return { leftover: Math.max(leftoverShare(masks, dilated), figure, textLeft), change };
  };
  /* Best first: no figure left, then the stronger redraw. */
  const better = (a: { leftover: number; change: number }, b: { leftover: number; change: number }) =>
    (a.leftover < PLATE_LEFTOVER_MAX) !== (b.leftover < PLATE_LEFTOVER_MAX) ? a.leftover < PLATE_LEFTOVER_MAX : a.change > b.change;
  let cleanId: string | null = null;
  /* A plain surrounding is filled from itself, with no model asked. */
  if (plateOrder.direct) {
    const id = await run[plateOrder.direct]().catch(() => null);
    if (id) cleanId = id;
  }
  /* A narrow hole is filled believably by the fast remover alone: when its fill passes the same check (nothing
     standing, no lettering or object left), it is the plate and the edit model is not asked at all. */
  if (!cleanId && plateOrder.trial) {
    const id = await run[plateOrder.trial]().catch(() => null);
    const score = id && washByRemover ? await judge(id).catch(() => null) : null;
    if (id && score && score.leftover < PLATE_LEFTOVER_MAX) cleanId = id;
  }
  /* The model chain, tried in turn until a plate passes. No plate passed: the fill is one more candidate, judged the
     same way, and the plate with the least left standing wins (a plate that removed the person but kept a poster
     beats a fill the check still reads as a figure). Answers the fill's own id when nothing beats it. */
  const polish = async (): Promise<string | null> => {
    let pick: string | null = null, top: { leftover: number; change: number } | null = null;
    for (const way of ways) {
      const id = await way().catch(() => null);
      if (!id) continue;
      const score = await judge(id).catch(() => ({ leftover: 0, change: 255 }));
      if (!top || better(score, top)) { pick = id; top = score; }
      if (score.leftover < PLATE_LEFTOVER_MAX && score.change >= PLATE_REDRAW_MIN) break;
    }
    if (!top || top.leftover >= PLATE_LEFTOVER_MAX) {
      const wash = await washedId().catch(() => null);
      const washLeft = wash ? (await judge(wash).catch(() => null))?.leftover ?? Infinity : Infinity;
      if (wash && washLeft < (top?.leftover ?? Infinity)) pick = wash;
    }
    return pick;
  };
  /* A chosen plate made whole: small paint the marked try left (it passed the check, so under 2 % of the removed
     area) is filled from the fill there, the redraw is brought to the tone around it (no lighter strip where
     an object stood), and only the removed area is taken from it. */
  const toPlate = async (id: string) => {
    const raw = new Uint8ClampedArray(await loadFull(id));
    const paint = id === washed ? null : paintMask(raw, dilated, origRgba);
    if (paint && (await washedId().catch(() => null)) && washPixels) {
      const spots = dilateMask(paint, w, h, 3);
      for (let i = 0; i < spots.length; i += 4) if (spots[i] > 127 && dilated[i] > 127) for (let c = 0; c < 3; c++) raw[i + c] = washPixels[i + c];
    }
    return compositeCleanPlate(origRgba, id === washed ? raw : matchToneAround(raw, origRgba, dilated, w, h), dilated, w, h, 4);
  };
  /* Layers first, the redraw after (user 2026-12-11, "50x faster"): the image model's tries took 38 of 53 s on the
     bench. Without a plate yet, the fast fill is the plate the layers come back with, and the model chain runs on;
     `improvedPlate` brings its plate when one beats the fill. `polish: false` waits for the chain as before; "skip"
     keeps the fill and asks no model (a comparison of fill models). */
  let improvedPlate: Promise<HTMLCanvasElement | null> | undefined;
  if (!cleanId && options.polish === false) cleanId = await polish();
  else if (!cleanId && options.polish === "skip") cleanId = await washedId();
  else if (!cleanId) {
    cleanId = await washedId();
    const draft = cleanId;
    improvedPlate = polish()
      .then(async id => {
        const plate = id && id !== draft ? canvasFromRgba(await toPlate(id), w, h) : null;
        console.info(`[decompose] plate ${plate ? "improved" : "kept"} after ${Math.round(performance.now() - t0)} ms`, timingSummary(steps));
        return plate;
      })
      .catch(() => null);
  }
  if (!cleanId) throw new Error("Clean-plate background reconstruction did not finish.");
  const plateFrom = performance.now();
  const cleanPlateRgba = await toPlate(cleanId);
  mark("plate", plateFrom);

  /* Bottom to top, every layer is settled on what lies under it: all layers together show the picture exactly. A
     completed part is left as drawn: it lies under the layer in front, and is what shows under that layer's soft edge. */
  const under = new Uint8ClampedArray(cleanPlateRgba);
  const objectText = textRgba ? new Uint8ClampedArray(textRgba) : null;
  const order = textBelow && objectText ? [objectText, ...objectRgba] : objectText ? [...objectRgba, objectText] : objectRgba;
  for (const rgba of order) settleOnUnder(rgba, origRgba, under);

  /* The foreground is the finished object layers drawn bottom to top: their soft, colour-cleaned edges reach every
     tool, the Canvas included, which places only this one (it used to get the hard mask's cut, with stair steps). */
  const foreground = blankCanvas(w, h);
  const fgCtx = foreground.getContext("2d")!;
  mark("settle layers");
  const finish = () => {
    const total = Math.round(performance.now() - t0);
    console.info(`[decompose] ${total} ms`, timingSummary(steps), steps);
    return { total, steps };
  };
  for (const rgba of objectRgba) fgCtx.drawImage(canvasFromRgba(rgba, w, h), 0, 0);
  await kindsKnown;

  return {
    cleanPlate: canvasFromRgba(cleanPlateRgba, w, h),
    foreground,
    objects: objectRgba.map(rgba => canvasFromRgba(rgba, w, h)),
    text: objectText ? canvasFromRgba(objectText, w, h) : null,
    textBelow,
    covered,
    names: layerNames(kinds),
    timings: finish(),
    improvedPlate,
  };
}

export async function canvasToPngFile(canvas: HTMLCanvasElement, filename: string): Promise<File> {
  return new File([await canvasToPngBlob(canvas)], filename, { type: "image/png" });
}
