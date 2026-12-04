import {createReadStream} from "node:fs";
import type {CapabilityManifestV2} from "../src/capabilities/types";
import {usesH3AudioPolish, withPolishedH3Audio} from "./h3-audio-polish";
import {crispEyes, findEyeOutlines} from "./video-eye-detail";
export {localComfyOrigins} from "./video-eye-detail";
import {withToeHeldVideo} from "./video-toe-hold";
import type {DiskStore} from "./storage";

type Stored = {key: string; sha256?: string; bytes?: number; metadata?: unknown};

/** An H3 video pack: the H3 family list, or a manifest that says its model makes the sound itself (pi-H3). */
export const isH3VideoResult = (manifest: Pick<CapabilityManifestV2, "id" | "generatesAudio">) => manifest.generatesAudio === true || usesH3AudioPolish(manifest.id);

/** A pack whose clips get the toe hold: every H3 pack, and any workflow whose manifest asks for it (videoTone "hold_toe",
 *  the video upscalers: a source clip that sinks into black keeps sinking through the upscale, user 2026-12-04). */
export const holdsVideoToe = (manifest: Pick<CapabilityManifestV2, "id" | "generatesAudio" | "videoTone">) => isH3VideoResult(manifest) || manifest.videoTone === "hold_toe";

/** A pack whose clips get the eye detail (videoEyes "detail", the video upscalers). */
export const detailsVideoEyes = (manifest: Pick<CapabilityManifestV2, "videoEyes">) => manifest.videoEyes === "detail";

/** The finishing steps of a finished clip made on this computer, in order; returns the file the asset is made from.
 *  1. Toe hold (video-toe-hold.ts), H3 packs and videoTone "hold_toe": shadows that sink back into black over the clip are held at the opening's.
 *     Eye detail (video-eye-detail.ts), videoEyes "detail": in the same pass, searched by a ComfyUI on this computer (`comfyOrigins`).
 *  2. Sound polish (h3-audio-polish.ts), H3 packs only: a cleaned track first, the original kept as track 2.
 *  A clip stitched from a far-face crop skips both: it carries its source clip's picture tone and sound.
 *  Each step replaces the stored file only when it changed something; a failed step keeps the clip as it was. */
export async function finishVideo(store: DiskStore, workspaceId: string, manifest: CapabilityManifestV2, last: Stored, filename: string,
  o: {stitched: boolean; polishAudio: boolean; comfyOrigins?: () => Promise<string[]>}): Promise<string> {
  const holdToe = holdsVideoToe(manifest), eyes = detailsVideoEyes(manifest) && o.comfyOrigins !== undefined;
  if ((!holdToe && !eyes) || o.stitched) return filename;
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
  const step = eyes ? o.comfyOrigins!().then(origins => findEyeOutlines(filename, origins)).catch(() => undefined).then(found => {
    outlines = found; search = Math.round((Date.now() - started) / 100) / 10;
    return found && ((pixels: Uint16Array, width: number, height: number, index: number) => { eyeCount += crispEyes(pixels, width, height, found.eyes[index]); });
  }) : undefined;
  const held = await withToeHeldVideo(filename, put, {holdToe, step}).catch(error => { console.warn(`[toe-hold] kept the clip as made: ${(error as Error).message}`); return undefined; });
  if (held) await swap(held.result, {...(holdToe ? {toeHold: held.hold} : {}), ...(outlines ? {eyeDetail: {eyes: eyeCount, frames: outlines.frames, searchSeconds: search}} : {})});
  if (o.polishAudio && isH3VideoResult(manifest)) {
    const polished = await withPolishedH3Audio(filename, put).catch(() => undefined);
    await swap(polished, {audioPolish: {originalTrack: 1, defaultTrack: 0}});
  }
  return filename;
}
