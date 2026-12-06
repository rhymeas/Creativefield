/* The finished file of a run that is bound to its source clip (user 2026-12-05, option 1 of the extension plan):
   - OpenJutsu Flash: the exact source frame count, the source's sound;
   - a continuation (manifest `continuesVideo`): the source and the new part joined, seam and sound matched
     (h3-video-extend.ts), unless the caller stitches itself (`stitch_source: false`, the Edit video screen);
   - reframe: the source's sound under the reframed picture. */
import type {CapabilityManifestV2, Invocation} from "../src/capabilities/types";
import {withStitchedH3Continuation} from "./h3-video-extend";
import {withExactOpenJutsuFlashOutput} from "./openjutsu-flash-timeline";
import {withReframedAudio} from "./video-reframe";

/** Whether this run's output is joined to its source clip on the server. */
export const stitchesSource = (manifest: Pick<CapabilityManifestV2, "continuesVideo">, controls: Record<string, unknown> | undefined) =>
  !!manifest.continuesVideo && controls?.stitch_source !== false;

export function withSourceBoundOutput<T>(kind: {flashFrames?: number; stitch: boolean}, source: string, rendered: string,
  invocation: Pick<Invocation, "controls" | "audioPolicy">, use: (file: string) => Promise<T>): Promise<T> {
  if (kind.flashFrames) return withExactOpenJutsuFlashOutput(source, rendered, kind.flashFrames, use);
  if (kind.stitch) return withStitchedH3Continuation(source, rendered, file => use(file), {audioPolicy: invocation.audioPolicy});
  return withReframedAudio(source, rendered, invocation.controls.aspect_ratio, use);
}
