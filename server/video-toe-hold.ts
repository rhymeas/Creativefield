import {spawn} from "node:child_process";
import {mkdtemp, rmdir, unlink} from "node:fs/promises";
import {readFileSync} from "node:fs";
import path, {dirname, join} from "node:path";
import {ffmpegPath, probeMedia, runTool, streamsOfType} from "./audio-processing-validation";

/** Toe hold for H3 video (user 2026-12-04: "the blacks are coming back and the natural look dissolves").
 *
 *  H3 clips open with soft, natural shadows and then sink back into crushed black while the colour hold keeps the mean
 *  in place: measured on eight HyperFlow Upscale results (2026-12-01/02) the first second had 0 % pure black and the
 *  last 7-15 % (8a8b9851 0 -> 15.5 %, 7756739d 0 -> 8.3 %, b00434d2 0 -> 7.1 %), mean luma unchanged. ColorTransfer
 *  matches mean and spread (mkl), not the toe.
 *
 *  The hold measures the dark quantiles of every frame and lifts a frame whose toe sank below the opening's:
 *  - reference: the median toe of the first half second, the look the model starts with;
 *  - per frame a monotone curve through (frame quantile -> max(frame quantile, reference quantile)), back to identity
 *    above the 12 % quantile, smoothed over +-6 frames so it cannot flicker;
 *  - lift only, never darker (CONVE: a finish is never deeper black than the take), and never more than the approved
 *    still-tone curve (STILL_TONE_FILTER), so a truly black coat stays black;
 *  - applied per channel in 16-bit RGB like the still and Film Studio curve; sound streams are copied.
 *  A clip whose toe never sinks is left untouched (no re-encode). */

/** Every number below comes from native-workflows/video-finish.json, which the Film Studio reads too (cf_tone.py). */
type VideoFinish = {open: {curve: Array<[number, number]>; black_luma: number; crushed_share: number; measure_width: number; every_frames: number};
  toe: {quantiles: number[]; reference_frames: number; smooth_radius: number; min_lift_255: number; measure_width: number; still_cap: Array<[number, number]>};
  cinema_clean: string; exact_sws: string; encode: {nvenc: string[]; libx264: string[]}};
export const VIDEO_FINISH: VideoFinish = JSON.parse(readFileSync(path.resolve("native-workflows", "video-finish.json"), "utf8"));
export const TOE_QUANTILES: readonly number[] = VIDEO_FINISH.toe.quantiles;
/** Frames the opening reference is taken from (half a second at 24 fps). */
export const REFERENCE_FRAMES = VIDEO_FINISH.toe.reference_frames;
/** Frames on each side the toe is smoothed over. */
export const SMOOTH_RADIUS = VIDEO_FINISH.toe.smooth_radius;
/** A clip is re-encoded only when some frame is lifted by at least this much (1.5 of 255). */
export const MIN_LIFT = VIDEO_FINISH.toe.min_lift_255 / 255;
/** The shadow curve a crushed H3 clip gets before the hold (user 2026-12-06: "as long the end result is natural"): H3
 *  renders start crushed (2-21 % pure black), and the hold only lifts frames that sink below the opening. The points of
 *  the approved still curve (server/still-tone.ts), as an ffmpeg filter on 16-bit RGB; cf_tone.py opens Film Studio
 *  takes with the same filter (cf_finish.open_filter). */
export const OPEN_FILTER = `format=gbrp16le,curves=master='${VIDEO_FINISH.open.curve.map(([x, y]) => `${x}/${y}`).join(" ")}'`;
/** A clip is opened when at least this share of its pixels is pure black (luma <= black_luma of 255). */
export const CRUSHED_SHARE = VIDEO_FINISH.open.crushed_share;

/** Share of pure-black pixels over one frame in every_frames, from small grey copies (cf_tone.py black_share). */
export async function blackShare(source: string): Promise<number> {
  const o = VIDEO_FINISH.open;
  const raw = await new Promise<Buffer>((resolve, reject) => {
    const ff = spawn(ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-nostdin", "-i", source, "-map", "0:v:0",
      "-vf", `select='not(mod(n\\,${o.every_frames}))',scale=${o.measure_width}:-2,format=gray`, "-fps_mode", "passthrough", "-f", "rawvideo", "-"], {windowsHide: true});
    const chunks: Buffer[] = []; (ff.stdout as NodeJS.EventEmitter).on("data", (chunk: Buffer) => chunks.push(chunk));
    ff.on("error", reject); ff.on("close", code => code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`ffmpeg black share exited ${code}`)));
  });
  let black = 0;
  for (const value of raw) if (value <= o.black_luma) black++;
  return raw.length ? black / raw.length : 0;
}

/** The approved still and Film Studio curve (server/still-tone.ts): the most the hold lifts. */
const STILL_CAP = VIDEO_FINISH.toe.still_cap;

const lerpPoints = (points: Array<[number, number]>, x: number) => {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) if (x <= points[i][0]) {
    const [x0, y0] = points[i - 1], [x1, y1] = points[i];
    return x1 === x0 ? y1 : y0 + (y1 - y0) * (x - x0) / (x1 - x0);
  }
  return points[points.length - 1][1];
};
export const stillCap = (x: number) => Math.max(x, lerpPoints(STILL_CAP, x));

/** The quantiles of TOE_QUANTILES of one frame's luma (0-1). */
export function toeOf(luma: Float32Array): number[] {
  const sorted = Float32Array.from(luma).sort();
  return TOE_QUANTILES.map(q => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]);
}

const median = (values: number[]) => { const s = [...values].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

/** Per frame the control points of its lift: [frame quantile, lifted value], already smoothed and capped. */
export function toeCurves(toes: number[][]): Array<Array<[number, number]>> {
  const reference = TOE_QUANTILES.map((_, p) => median(toes.slice(0, REFERENCE_FRAMES).map(toe => toe[p])));
  const smooth = toes.map((_, f) => TOE_QUANTILES.map((_, p) => median(toes.slice(Math.max(0, f - SMOOTH_RADIUS), f + SMOOTH_RADIUS + 1).map(toe => toe[p]))));
  return smooth.map(toe => {
    const points: Array<[number, number]> = [];
    let lastY = 0;
    toe.forEach((x, p) => {
      if (points.length && x <= points[points.length - 1][0]) return;   // equal quantiles (flat black) keep the first
      const y = Math.min(stillCap(x), Math.max(x, reference[p], lastY));
      points.push([x, y]); lastY = y;
    });
    // Back to identity: from the 12 % point the lift fades out over as much again (at least 0.1).
    const [kx, ky] = points[points.length - 1];
    const end = Math.min(1, Math.max(kx * 2, kx + 0.1));
    if (ky > kx && end > kx) points.push([end, end]);
    // Below the darkest quantile keep its lift, within the cap.
    const [fx, fy] = points[0];
    return [[0, Math.min(stillCap(0), Math.max(0, fy - fx))], ...points.filter(([x]) => x > 0), [1, 1]] as Array<[number, number]>;
  });
}

/** The largest lift any frame gets (0-1). */
export function largestLift(curves: Array<Array<[number, number]>>): number {
  let lift = 0;
  for (const points of curves) for (const [x, y] of points) lift = Math.max(lift, y - x);
  return lift;
}

/** A 16-bit lookup table for one frame's curve: monotone, never below the input. Only the lifted toe is computed; above
 *  the curve's last lifted point the table is the identity. */
export function curveTable(points: Array<[number, number]>, table = new Uint16Array(65536)): Uint16Array {
  let lifted = 0;
  for (const [x, y] of points) if (y > x) lifted = Math.max(lifted, x);
  const end = Math.min(65535, Math.ceil(Math.min(1, Math.max(lifted * 2, lifted + 0.1)) * 65535));
  let last = 0, segment = 1;
  for (let v = 0; v <= end; v++) {
    const x = v / 65535;
    while (segment < points.length - 1 && x > points[segment][0]) segment++;
    const [x0, y0] = points[segment - 1], [x1, y1] = points[segment];
    const curve = x <= x0 ? y0 : x1 === x0 ? y1 : y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    last = Math.max(last, Math.round(Math.max(x, Math.min(stillCap(x), curve)) * 65535));
    table[v] = last;
  }
  for (let v = end + 1; v < 65536; v++) table[v] = Math.max(v, last);
  return table;
}

const BT709 = [0.2126, 0.7152, 0.0722];

/** The toe of every frame, from a small 8-bit copy. */
/** A clip's size and rate; frameRate is a number or ffmpeg's "num/den". */
export type VideoStream = {width: number; height: number; frameRate?: number | string};

/** The clip's video stream, probed once for the measure and the pass. */
async function videoStream(source: string): Promise<VideoStream> {
  const info = streamsOfType(await probeMedia(source, "video"), "video")[0];
  if (!info?.width || !info.height) throw new Error("No video stream to hold");
  return {width: info.width, height: info.height, frameRate: info.frameRate};
}

/** Every frame's toe of a clip, for a hold started before the clip's last stream copy (video-finish.ts). */
export async function measureClipToes(source: string): Promise<number[][]> {
  return measureToes(source, await videoStream(source));
}

/** `opened`: measure the picture after the open curve, as the pass will see it. */
async function measureToes(source: string, info: VideoStream, opened = false): Promise<number[][]> {
  const width = VIDEO_FINISH.toe.measure_width;
  const height = 2 * Math.round(info.height * width / info.width / 2);
  const raw = await new Promise<Buffer>((resolve, reject) => {
    const ff = spawn(ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-nostdin", "-i", source, "-map", "0:v:0", "-vf", `${opened ? `scale=flags=${EXACT_SWS},${OPEN_FILTER},` : ""}scale=${width}:${height}:flags=area,format=rgb24`, "-f", "rawvideo", "-"], {windowsHide: true});
    const chunks: Buffer[] = []; (ff.stdout as NodeJS.EventEmitter).on("data", (chunk: Buffer) => chunks.push(chunk));
    ff.on("error", reject); ff.on("close", code => code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`ffmpeg measure exited ${code}`)));
  });
  const frame = width * height * 3, toes: number[][] = [];
  for (let at = 0; at + frame <= raw.length; at += frame) {
    const luma = new Float32Array(width * height);
    for (let i = 0, j = at; i < luma.length; i++, j += 3) luma[i] = (BT709[0] * raw[j] + BT709[1] * raw[j + 1] + BT709[2] * raw[j + 2]) / 255;
    toes.push(toeOf(luma));
  }
  return toes;
}

/** ffmpeg's default YUV <-> RGB conversion rounds the dark end down: a round trip with no curve at all deepened the toe
 *  by 1.2 of 255 on an upscaled 4K clip (75fddcd8, p5 14.9 -> 13.6), enough to undo a small hold. Accurate rounding and
 *  full chroma make the round trip match a plain re-encode (p5 14.9). They must sit in the filter (scale=flags=):
 *  a global -sws_flags before -i does not reach the decoder's conversion. */
export const EXACT_SWS = VIDEO_FINISH.exact_sws;

/** Cinema OLPF anti-alias roll-off first (attenuates 1-px Nyquist boiling so edge jitter stays inside atadenoise's
 *  safe motion-gated window), followed by 5-frame adaptive temporal de-shimmer, 16-bit deband and micro-grain. */
export const CINEMA_CLEAN_FILTER = VIDEO_FINISH.cinema_clean;

let nvencCache: {path: string; ok: Promise<boolean>} | undefined;
/** Cached probe for NVIDIA NVENC H.264 hardware encoding (256x256 minimum frame dimension for NVENC). */
export function hasNvenc(): Promise<boolean> {
  if (process.env.CREATIVEFIELD_DISABLE_NVENC === "1") return Promise.resolve(false);
  const bin = ffmpegPath();
  if (nvencCache?.path === bin) return nvencCache.ok;
  const ok = runTool(bin, [
    "-hide_banner", "-loglevel", "error", "-nostdin", "-f", "lavfi", "-i", "color=s=256x256:d=0.04:r=25",
    "-frames:v", "1", "-c:v", "h264_nvenc", "-f", "null", "-",
  ], undefined, 4000).then(() => true, () => false);
  nvencCache = {path: bin, ok};
  return ok;
}

const LIBX264_ARGS = VIDEO_FINISH.encode.libx264;
const NVENC_ARGS = VIDEO_FINISH.encode.nvenc;
async function finishEncoderArgs(info: VideoStream, cinemaClean?: boolean): Promise<string[]> {
  if (!cinemaClean) return LIBX264_ARGS;
  const fitsNvenc = info.width >= 256 && info.height >= 256 && info.width <= 4096 && info.height <= 4096;
  return fitsNvenc && await hasNvenc() ? NVENC_ARGS : LIBX264_ARGS;
}

/** Re-encode directly with Cinema Clean in one FFmpeg process when no per-frame RGB LUT or eye step is needed. */
async function applyCinemaCleanDirect(source: string, output: string, info: VideoStream, opened = false) {
  const codec = await finishEncoderArgs(info, true);
  await runTool(ffmpegPath(), [
    "-hide_banner", "-loglevel", "error", "-y", "-nostdin", "-i", source,
    "-map", "0:v:0", "-map", "0:a?", ...codec,
    "-vf", `${opened ? `scale=flags=${EXACT_SWS},${OPEN_FILTER},` : ""}${CINEMA_CLEAN_FILTER},scale=flags=${EXACT_SWS},format=yuv420p`,
    "-pix_fmt", "yuv420p", "-color_range", "tv", "-c:a", "copy", "-movflags", "+faststart", output,
  ], undefined, 120000);
}

/** Work on one decoded frame in place: interleaved 16-bit RGB, after the curve (video-eye-detail.ts). */
export type FrameStep = (pixels: Uint16Array, width: number, height: number, index: number) => void;

/** Re-encode with one curve per frame (none: the picture keeps its tone) and an optional step per frame: decode to
 *  16-bit RGB, map, step, encode; every sound stream copied. */
async function applyCurves(source: string, output: string, info: VideoStream, curves: Array<Array<[number, number]>> | undefined, step?: FrameStep, cinemaClean?: boolean, opened = false) {
  const rate = typeof info.frameRate === "string" && /^\d+(\/\d+)?$/.test(info.frameRate) ? info.frameRate
    : String(typeof info.frameRate === "number" && Number.isFinite(info.frameRate) && info.frameRate > 0 ? info.frameRate : 24);
  const codec = await finishEncoderArgs(info, cinemaClean);
  const vf = cinemaClean ? `${CINEMA_CLEAN_FILTER},scale=flags=${EXACT_SWS},format=yuv420p` : `scale=flags=${EXACT_SWS},format=yuv420p`;
  const decode = spawn(ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-nostdin", "-i", source, "-map", "0:v:0", "-vf", `scale=flags=${EXACT_SWS},${opened ? `${OPEN_FILTER},` : ""}format=rgb48le`, "-f", "rawvideo", "-"], {windowsHide: true});
  const encode = spawn(ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb48le", "-s", `${info.width}x${info.height}`, "-r", rate, "-i", "-",
    "-i", source, "-map", "0:v:0", "-map", "1:a?", ...codec, "-vf", vf, "-pix_fmt", "yuv420p", "-color_range", "tv", "-c:a", "copy", "-movflags", "+faststart", output], {windowsHide: true});
  const frameBytes = info.width * info.height * 6;
  // One frame is filled chunk by chunk (concatenating chunks copied the growing frame each time: 18 s per clip).
  let frame = Buffer.allocUnsafe(frameBytes), filled = 0, index = 0;
  const table = new Uint16Array(65536);
  const done = new Promise<void>((resolve, reject) => {
    let failed = false;
    const fail = (error: Error) => { if (!failed) { failed = true; decode.kill(); encode.kill(); reject(error); } };
    decode.on("error", fail); encode.on("error", fail);
    encode.stdin.on("error", () => {});
    (decode.stdout as NodeJS.EventEmitter).on("data", (chunk: Buffer) => {
      for (let at = 0; at < chunk.length;) {
        const take = Math.min(chunk.length - at, frameBytes - filled);
        chunk.copy(frame, filled, at, at + take); filled += take; at += take;
        if (filled < frameBytes) break;
        const pixels = new Uint16Array(frame.buffer, frame.byteOffset, frameBytes / 2);
        if (curves) {
          curveTable(curves[Math.min(index, curves.length - 1)], table);
          for (let i = 0; i < pixels.length; i++) pixels[i] = table[pixels[i]];
        }
        step?.(pixels, info.width, info.height, index); index++;
        if (!encode.stdin.write(frame)) { decode.stdout.pause(); encode.stdin.once("drain", () => decode.stdout.resume()); }
        frame = Buffer.allocUnsafe(frameBytes); filled = 0;
      }
    });
    decode.on("close", code => { if (code !== 0) fail(new Error(`ffmpeg decode exited ${code}`)); else encode.stdin.end(); });
    encode.on("close", code => code === 0 ? resolve() : fail(new Error(`ffmpeg encode exited ${code}`)));
  });
  await done;
}

/** `opened`: the clip's pure-black share before the open curve, when it was opened. */
export type ToeHold = {applied: boolean; cinemaClean?: boolean; largestLift: number; frames: number; opened?: number};

/** Writes a held copy of a clip whose toe sinks and hands it to `use`; a clip that holds its toe is left alone.
 *  `holdToe: false` skips the hold; `step` changes every frame in the same pass (and makes the pass run);
 *  `cinemaClean: true` adds temporal de-shimmer, subtle Cinema OLPF softness, deband and hardware NVENC encoding.
 *  `open: true` first lays the open curve over a crushed clip (blackShare >= CRUSHED_SHARE), in the same pass; the toe
 *  is then measured on the opened picture, so toes measured earlier on the clip as made are not used.
 *  A step still being found (a promise) is found while the toe is measured. `info` (the caller's probe of this clip)
 *  and `toes` (measured earlier on the same frames; undefined means measure here) save a probe and a decode. */
export async function withToeHeldVideo<T>(source: string, use: (file: string) => Promise<T>,
  o: {holdToe?: boolean; cinemaClean?: boolean; open?: boolean; step?: FrameStep | Promise<FrameStep | undefined>; info?: VideoStream; toes?: Promise<number[][] | undefined>} = {}): Promise<{hold: ToeHold; result?: T}> {
  const info = o.info ?? await videoStream(source);
  const share = o.open ? await blackShare(source) : 0, opened = o.open === true && share >= CRUSHED_SHARE;
  const measured = o.holdToe === false ? [] : opened ? measureToes(source, info, true)
    : Promise.resolve(o.toes).catch(() => undefined).then(toes => toes ?? measureToes(source, info));
  const [toes, step] = await Promise.all([measured, o.step]);
  const curves = toes.length > REFERENCE_FRAMES ? toeCurves(toes) : undefined, lift = curves ? largestLift(curves) : 0;
  const cinemaClean = !!o.cinemaClean;
  const hold: ToeHold = {applied: lift >= MIN_LIFT, ...(cinemaClean ? {cinemaClean: true} : {}), largestLift: Math.round(lift * 2550) / 10, frames: toes.length,
    ...(opened ? {opened: Math.round(share * 10000) / 10000} : {})};
  if (!hold.applied && !step && !cinemaClean && !opened) return {hold};
  const folder = await mkdtemp(join(dirname(source), ".toe-hold-"));
  const output = join(folder, "held.mp4");
  try {
    if (!hold.applied && !step && cinemaClean) {
      await applyCinemaCleanDirect(source, output, info, opened);
    } else {
      await applyCurves(source, output, info, hold.applied ? curves : undefined, step, cinemaClean, opened);
    }
    await runTool(ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-nostdin", "-i", output, "-f", "null", "-"], undefined, 60000);
    return {hold, result: await use(output)};
  } finally {
    await unlink(output).catch(() => {});
    await rmdir(folder).catch(() => {});
  }
}
