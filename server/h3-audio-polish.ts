import { mkdtemp, rmdir, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { hasOwnVideoFinish } from "./chain-upscale";
import { VIDEO_REFRAME_ID } from "../src/capabilities/video-reframe";
import { AudioProcessingError, ffmpegPath, probeMedia, runTool, streamsOfType, videoFrameTiming, videoPacketDigest } from "./audio-processing-validation";
import { AUDIO_POLISH, decodeMono, findWhines, notchFilters } from "./audio-whine";

const h3VideoPacks = new Set([
  VIDEO_REFRAME_ID,
  "h3-t2v", "h3-i2v", "h3-flf2v", "h3-effects", "minimax-h3-video",
  "h3-object-swap", "h3-object-swap-hyperflow", "h3-object-swap-hyperflow-area", "openjutsu-h3-swap", "openjutsu-h3-swap-hyperflow", "openjutsu-h3-advanced", "openjutsu-h3-advanced-hyperflow", "previs-to-video", "previs-to-video-hyperflow",
]);

export const usesH3AudioPolish = (id: string) => hasOwnVideoFinish(id) || h3VideoPacks.has(id);

// The clean-up and loudness come from native-workflows/h3-audio-polish.json, which the Film Studio reads too (CONVE-2707).
const cleanupFilters = AUDIO_POLISH.cleanup;
// Leave half a dB for AAC encoding overshoot.
const loudnessFilter = AUDIO_POLISH.loudness;

/** Stream-copy the picture and original audio, adding the polished track first. */
export async function withPolishedH3Audio<T>(source: string, use: (file: string) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(dirname(source), ".h3-audio-"));
  const output = join(folder, "polished.mp4");
  try {
    const originalAudio = streamsOfType(await probeMedia(source, "video"), "audio");
    const duration = originalAudio[0]?.duration;
    // Plus a notch at every steady whine this clip carries below the low-pass (2026-12-02, output/experiments/h3-audio-noise).
    const filters = [...cleanupFilters, ...notchFilters(findWhines(await decodeMono(source)))];
    // Let the dynamic normalizer finish its lookahead before removing the added silence.
    if (duration !== undefined && Number.isFinite(duration) && duration > 0) {
      if (duration >= 3) filters.push("apad=pad_dur=1");
      filters.push(loudnessFilter, `atrim=duration=${duration.toFixed(6)}`);
    } else {
      filters.push(loudnessFilter);
    }
    await runTool(ffmpegPath(), [
      "-hide_banner", "-loglevel", "error", "-nostdin", "-protocol_whitelist", "file,pipe",
      "-format_whitelist", "mov", "-i", source, "-map", "0:v:0", "-map", "0:a:0", "-map", "0:a",
      "-c:v", "copy", "-c:a", "copy", "-c:a:0", "aac", "-b:a:0", "192k", "-ar:a:0", "48000",
      "-filter:a:0", filters.join(","), "-disposition:a", "-default", "-disposition:a:0", "default",
      "-metadata:s:a:0", "handler_name=Polished audio", "-metadata:s:a:1", "handler_name=Original audio",
      "-movflags", "+faststart", output,
    ], undefined, 30000);
    const result = await probeMedia(output, "video");
    if (streamsOfType(result, "video").length !== 1 || streamsOfType(result, "audio").length !== originalAudio.length + 1) {
      throw new Error("Polished video does not contain the expected audio tracks");
    }
    return await use(output);
  } finally {
    await unlink(output).catch(() => {});
    await rmdir(folder).catch(() => {});
  }
}

/** How far a finished chain may drift from its source clip's length and still take its sound (FILM keeps the length). */
export const CHAIN_AUDIO_TOLERANCE_SECONDS = 0.3;

/** The end of an Enhance chain: every sound track of the clip the chain started from, on the chain's
 *  final picture. Frame interpolation drops the sound and an upscaler may keep one track only. */
export async function withSourceAudio<T>(source: string, video: string, use: (file: string) => Promise<T>): Promise<T> {
  const [sourceMedia, videoMedia] = await Promise.all([probeMedia(source, "video"), probeMedia(video, "video")]);
  const tracks = streamsOfType(sourceMedia, "audio").length;
  if (!tracks) throw new AudioProcessingError("The source clip has no sound to carry over.");
  if (Math.abs(sourceMedia.durationSeconds - videoMedia.durationSeconds) > CHAIN_AUDIO_TOLERANCE_SECONDS) {
    throw new AudioProcessingError("The finished clip is no longer as long as its source, so its sound would drift.");
  }
  const folder = await mkdtemp(join(dirname(video), ".chain-audio-"));
  const output = join(folder, "finished.mp4");
  try {
    await runTool(ffmpegPath(), [
      "-hide_banner", "-loglevel", "error", "-nostdin",
      "-protocol_whitelist", "file,pipe", "-format_whitelist", "mov,matroska,webm", "-i", video,
      "-protocol_whitelist", "file,pipe", "-format_whitelist", "mov,matroska,webm", "-i", source,
      "-map", "0:v:0", "-map", "1:a", "-c", "copy",
      "-t", videoMedia.durationSeconds.toFixed(6), "-map_metadata:s:a", "1:s:a", "-movflags", "+faststart", output,
    ], undefined, 60000);
    const result = await probeMedia(output, "video");
    if (streamsOfType(result, "video").length !== 1 || streamsOfType(result, "audio").length !== tracks) {
      throw new AudioProcessingError("The finished clip did not take the source clip's sound tracks.");
    }
    return await use(output);
  } finally {
    await unlink(output).catch(() => {});
    await rmdir(folder).catch(() => {});
  }
}

/** An upscaler can return only one audio stream. Use the finished source's full soundtrack. */
export async function withUpscaledH3Audio<T>(source: string, upscaled: string, use: (file: string) => Promise<T>): Promise<T> {
  const [sourceMedia, sourceTiming, upscaledTiming, upscaledPackets] = await Promise.all([
    probeMedia(source, "video"), videoFrameTiming(source, 0), videoFrameTiming(upscaled, 0), videoPacketDigest(upscaled, 0),
  ]);
  const tracks = streamsOfType(sourceMedia, "audio").length;
  if (tracks < 2 || sourceTiming.timingDigest !== upscaledTiming.timingDigest) {
    throw new AudioProcessingError("The upscale cannot retain the finished clip's audio tracks and timing.");
  }

  const folder = await mkdtemp(join(dirname(upscaled), ".h3-upscale-audio-"));
  const output = join(folder, "upscaled.mp4");
  try {
    await runTool(ffmpegPath(), [
      "-hide_banner", "-loglevel", "error", "-nostdin", "-copyts",
      "-protocol_whitelist", "file,pipe", "-format_whitelist", "mov,matroska,webm", "-i", upscaled,
      "-protocol_whitelist", "file,pipe", "-format_whitelist", "mov", "-i", source,
      "-map", "0:v:0", "-map", "1:a", "-c", "copy", "-disposition:a", "-default", "-disposition:a:0", "default",
      "-metadata:s:a:0", "handler_name=Polished audio", "-metadata:s:a:1", "handler_name=Original audio",
      "-movflags", "+faststart", output,
    ], undefined, 30000);
    /* A stream copy: the same packets prove the same frames and timing without decoding the clip again. */
    const [result, packets] = await Promise.all([probeMedia(output, "video"), videoPacketDigest(output, 0)]);
    if (streamsOfType(result, "audio").length !== tracks || packets !== upscaledPackets) {
      throw new AudioProcessingError("The upscaled clip did not retain the expected audio tracks and timing.");
    }
    return await use(output);
  } finally {
    await unlink(output).catch(() => {});
    await rmdir(folder).catch(() => {});
  }
}
