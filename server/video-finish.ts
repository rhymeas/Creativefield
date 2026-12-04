import {createReadStream} from "node:fs";
import type {CapabilityManifestV2} from "../src/capabilities/types";
import {usesH3AudioPolish, withPolishedH3Audio} from "./h3-audio-polish";
import {withToeHeldVideo} from "./video-toe-hold";
import type {DiskStore} from "./storage";

type Stored = {key: string; sha256?: string; bytes?: number; metadata?: unknown};

/** An H3 video pack: the H3 family list, or a manifest that says its model makes the sound itself (pi-H3). */
export const isH3VideoResult = (manifest: Pick<CapabilityManifestV2, "id" | "generatesAudio">) => manifest.generatesAudio === true || usesH3AudioPolish(manifest.id);

/** The finishing steps of a finished H3 clip made on this computer, in order; returns the file the asset is made from.
 *  1. Toe hold (video-toe-hold.ts): shadows that sink back into black over the clip are held at the opening's.
 *  2. Sound polish (h3-audio-polish.ts): a cleaned track first, the original kept as track 2.
 *  A clip stitched from a far-face crop skips both: it carries its source clip's picture tone and sound.
 *  Each step replaces the stored file only when it changed something; a failed step keeps the clip as it was. */
export async function finishH3Video(store: DiskStore, workspaceId: string, manifest: CapabilityManifestV2, last: Stored, filename: string,
  o: {stitched: boolean; polishAudio: boolean}): Promise<string> {
  if (!isH3VideoResult(manifest) || o.stitched) return filename;
  const put = (output: string) => store.put(workspaceId, createReadStream(output));
  const swap = async (result: {key: string} | undefined, metadata: Record<string, unknown>) => {
    if (!result) return;
    const old = last.key;
    Object.assign(last, result, {metadata: {...(last.metadata as object), ...metadata}});
    await store.remove(workspaceId, old).catch(() => {});
    filename = await store.file(workspaceId, last.key);
  };
  const held = await withToeHeldVideo(filename, put).catch(error => { console.warn(`[toe-hold] kept the clip as made: ${(error as Error).message}`); return undefined; });
  if (held) await swap(held.result, {toeHold: held.hold});
  if (o.polishAudio) {
    const polished = await withPolishedH3Audio(filename, put).catch(() => undefined);
    await swap(polished, {audioPolish: {originalTrack: 1, defaultTrack: 0}});
  }
  return filename;
}
