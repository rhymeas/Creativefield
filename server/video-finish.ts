import {createReadStream} from "node:fs";
import type {CapabilityManifestV2} from "../src/capabilities/types";
import {usesH3AudioPolish, withPolishedH3Audio} from "./h3-audio-polish";
import {crispEyes, findEyeOutlines} from "./video-eye-detail";
export {localComfyOrigins} from "./video-eye-detail";
import {measureClipToes, withToeHeldVideo} from "./video-toe-hold";
import type {DiskStore} from "./storage";

type Stored = {key: string; sha256?: string; bytes?: number; metadata?: unknown};

/** An H3 video pack: the H3 family list, or a manifest that says its model makes the sound itself (pi-H3). */
export const isH3VideoResult = (manifest: Pick<CapabilityManifestV2, "id" | "generatesAudio">) => manifest.generatesAudio === true || usesH3AudioPolish(manifest.id);

/** A pack whose clips get the toe hold: every H3 pack, and any workflow whose manifest asks for it (videoTone "hold_toe",
 *  the video upscalers: a source clip that sinks into black keeps sinking through the upscale, user 2026-12-04). */
export const holdsVideoToe = (manifest: Pick<CapabilityManifestV2, "id" | "generatesAudio" | "videoTone">) => isH3VideoResult(manifest) || manifest.videoTone === "hold_toe";

/** A pack whose crushed clips get the open curve first (video-finish.json open): H3 renders, which start crushed. Not the
 *  video upscalers: their source is a finished clip that was opened already, and opening twice turned a take milky
 *  (Film Studio, 2026-11-27: 23.6 -> 3.4 % pure black). */
export const opensShadows = (manifest: Pick<CapabilityManifestV2, "id" | "generatesAudio">) => isH3VideoResult(manifest);

/** A pack whose clips get Cinema Clean motion de-shimmer, subtle OLPF softness and 16-bit deband in finishVideo. */
export const cleansVideoMotion = (manifest: Pick<CapabilityManifestV2, "id" | "generatesAudio" | "videoTone">) => holdsVideoToe(manifest);

/** A pack whose clips get the eye detail (videoEyes "detail", the video upscalers). */
export const detailsVideoEyes = (manifest: Pick<CapabilityManifestV2, "videoEyes">) => manifest.videoEyes === "detail";

type EyesFound = Awaited<ReturnType<typeof findEyeOutlines>>;
/** Reads of the picture started on the worker's file as soon as it is downloaded, so they run while an upscale's sound
 *  is put back (a stream copy: the same frames): the eye search and every frame's toe. Only for upscalers (videoEyes
 *  "detail"), whose clip reaches the finish unchanged; `finishVideo` takes each read only when it still fits the clip. */
export type EarlyReads = {eyes?: Promise<EyesFound>; toes?: Promise<number[][] | undefined>};
export function startFinishReads(manifest: Pick<CapabilityManifestV2, "id" | "generatesAudio" | "videoTone" | "videoEyes">, file: string, origins: () => Promise<string[]>): EarlyReads | undefined {
  if (!detailsVideoEyes(manifest)) return undefined;
  return {eyes: origins().then(list => findEyeOutlines(file, list)).catch(() => undefined),
    toes: holdsVideoToe(manifest) ? measureClipToes(file).catch(() => undefined) : undefined};
}

type Clip = {width?: number; height?: number; durationSeconds?: number; frameRate?: string};
/** The frame count a probed clip's duration and rate give, or undefined. */
function framesOf(clip: unknown) {
  const c = (clip ?? {}) as Clip;
  const [num, den] = String(c.frameRate ?? "").split("/").map(Number), fps = num / (den || 1);
  return Number.isFinite(fps) && fps > 0 && c.durationSeconds ? Math.round(c.durationSeconds * fps) : undefined;
}
/** Outlines found earlier fit the clip: same size, and the frame count its duration and rate give (+-1). */
export function eyesFit(found: EyesFound, clip: unknown): found is NonNullable<EyesFound> {
  const c = (clip ?? {}) as Clip, frames = framesOf(clip);
  return !!found && found.width === c.width && found.height === c.height && frames !== undefined && Math.abs(found.frames - frames) <= 1;
}
/** Toes measured earlier fit the clip: one per frame (+-1). */
export const toesFit = (toes: number[][] | undefined, clip: unknown): toes is number[][] => {
  const frames = framesOf(clip);
  return !!toes && frames !== undefined && Math.abs(toes.length - frames) <= 1;
};

/** The finishing steps of a finished clip made on this computer, in order; returns the file the asset is made from.
 *  1. Toe hold (video-toe-hold.ts), H3 packs and videoTone "hold_toe": shadows that sink back into black over the clip are held at the opening's.
 *     An H3 clip that starts crushed is opened first by the approved shadow curve, in the same pass (opensShadows).
 *     Eye detail (video-eye-detail.ts), videoEyes "detail": in the same pass, searched by a ComfyUI on this computer (`comfyOrigins`).
 *  2. Sound polish (h3-audio-polish.ts), H3 packs only: a cleaned track first, the original kept as track 2.
 *  A clip stitched from a far-face crop skips both: it carries its source clip's picture tone and sound.
 *  Each step replaces the stored file only when it changed something; a failed step keeps the clip as it was. */
export async function finishVideo(store: DiskStore, workspaceId: string, manifest: CapabilityManifestV2, last: Stored, filename: string,
  o: {stitched: boolean; polishAudio: boolean; comfyOrigins?: () => Promise<string[]>; early?: EarlyReads}): Promise<string> {
  const holdToe = holdsVideoToe(manifest), cinemaClean = cleansVideoMotion(manifest), eyes = detailsVideoEyes(manifest) && o.comfyOrigins !== undefined;
  if ((!holdToe && !cinemaClean && !eyes) || o.stitched) return filename;
  const put = (output: string) => store.put(workspaceId, createReadStream(output));
  const swap = async (result: {key: string} | undefined, metadata: Record<string, unknown>) => {
    if (!result) return;
    const old = last.key;
    Object.assign(last, result, {metadata: {...(last.metadata as object), ...metadata}});
    await store.remove(workspaceId, old).catch(() => {});
    filename = await store.file(workspaceId, last.key);
  };
  // The eye search runs while the toe is measured; the eyes are changed in the toe hold's pass.
  const started = Date.now();
  let eyeCount = 0, search = 0, outlines: Awaited<ReturnType<typeof findEyeOutlines>>;
  const early = Promise.resolve(o.early?.eyes).catch(() => undefined);
  const step = eyes ? early.then(found => eyesFit(found, last.metadata) ? found : o.comfyOrigins!().then(origins => findEyeOutlines(filename, origins)))
    .catch(() => undefined).then(found => {
    outlines = found; search = Math.round((Date.now() - started) / 100) / 10;
    return found && ((pixels: Uint16Array, width: number, height: number, index: number) => { eyeCount += crispEyes(pixels, width, height, found.eyes[index]); });
  }) : undefined;
  const clip = last.metadata as Clip | undefined;
  const info = clip?.width && clip.height ? {width: clip.width, height: clip.height, frameRate: clip.frameRate} : undefined;
  const toes = o.early?.toes?.then(found => toesFit(found, clip) ? found : undefined);
  const held = await withToeHeldVideo(filename, put, {holdToe, cinemaClean, open: opensShadows(manifest), step, info, toes}).catch(error => { console.warn(`[toe-hold] kept the clip as made: ${(error as Error).message}`); return undefined; });
  if (held) await swap(held.result, {...(holdToe ? {toeHold: held.hold} : {}), ...(cinemaClean ? {cinemaClean: true} : {}), ...(outlines ? {eyeDetail: {eyes: eyeCount, frames: outlines.frames, searchSeconds: search}} : {})});
  if (o.polishAudio && isH3VideoResult(manifest)) {
    const polished = await withPolishedH3Audio(filename, put).catch(() => undefined);
    await swap(polished, {audioPolish: {originalTrack: 1, defaultTrack: 0}});
  }
  return filename;
}
