import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ffmpegPath } from "./audio-processing-validation";

/** The one H3 sound clean-up (native-workflows/h3-audio-polish.json, CONVE-2707): the same file and the same tone search
 *  as the Film Studio's scripts/h3-editor-cf/cf_audio.py, so a clip sounds the same in the app and in a film export.
 *  Measured 2026-12-02 (output/experiments/h3-audio-noise): H3 clips can carry a steady 13 kHz whine that the 14 kHz
 *  low-pass misses; a notch at the measured frequency removes it and leaves 300 Hz-4 kHz within 0.1 dB. */
export type AudioPolish = {
  cleanup: string[];
  loudness: string;
  whine: { sample_rate: number; window: number; hop: number; from_hz: number; below_hz: number; neighbour_hz: number;
    prominence_db: number; steady_share: number; quiet_percentile: number; max_notches: number; min_width_hz: number; width_share: number;
    notch_passes?: number };
};

export const AUDIO_POLISH: AudioPolish = JSON.parse(readFileSync(path.resolve("native-workflows", "h3-audio-polish.json"), "utf8"));

/** In-place radix-2 FFT of a real frame; returns the power of bins 0..n/2. */
function power(frame: Float64Array): Float64Array {
  const n = frame.length, re = Float64Array.from(frame), im = new Float64Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
  const out = new Float64Array(n / 2 + 1);
  for (let k = 0; k <= n / 2; k++) out[k] = re[k] * re[k] + im[k] * im[k] + 1e-20;
  return out;
}

const percentile = (values: number[], p: number) => {
  const s = [...values].sort((a, b) => a - b), pos = (s.length - 1) * p / 100, lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
};

/** Steady narrow tones as [hz, width_hz] notches, the most steady first. samples: mono at whine.sample_rate. */
export function findWhines(samples: Float32Array, cfg: AudioPolish = AUDIO_POLISH): Array<[number, number]> {
  const w = cfg.whine, n = w.window, sr = w.sample_rate;
  if (samples.length < n * 4) return [];
  const hann = Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)));
  const bins = n / 2 + 1, hz = (k: number) => k * sr / n;
  let frames: Float64Array[] = [];
  for (let s = 0; s + n <= samples.length; s += w.hop) frames.push(power(Float64Array.from({ length: n }, (_, i) => samples[s + i] * hann[i])));
  const core = frames.map(p => { let sum = 0; for (let k = 0; k < bins; k++) if (hz(k) > 300 && hz(k) < 4000) sum += p[k]; return sum; });
  const cut = percentile(core, w.quiet_percentile), loud = frames.filter((_, i) => core[i] > cut);
  if (loud.length >= 6) frames = loud;
  const half = Math.floor(w.neighbour_hz / (sr / n)), span = 2 * half + 1;
  const steady = new Float64Array(bins);
  for (const p of frames) {
    const db = Array.from(p, v => 10 * Math.log10(v));
    for (let k = 0; k < bins; k++) {
      let sum = 0;
      for (let j = k - half; j <= k + half; j++) if (j >= 0 && j < bins) sum += db[j];  // zero beyond the edges, like numpy "same"
      if (db[k] - sum / span > w.prominence_db) steady[k] += 1 / frames.length;
    }
  }
  const band = [...steady.keys()].filter(k => hz(k) >= w.from_hz && hz(k) < w.below_hz && steady[k] > w.steady_share).sort((a, b) => steady[b] - steady[a]);
  const notches: Array<[number, number]> = [];
  for (const k of band) {
    const f = Math.round(hz(k)), width = Math.max(w.min_width_hz, Math.round(f * w.width_share));
    if (notches.every(([h, wd]) => Math.abs(f - h) > Math.max(width, wd))) notches.push([f, width]);
    if (notches.length >= w.max_notches) break;
  }
  return notches;
}

/** Each notch cascaded notch_passes times: one pass left a trace in the Film Studio export proof (2026-12-02). */
export const notchFilters = (notches: Array<[number, number]>, cfg: AudioPolish = AUDIO_POLISH) =>
  notches.flatMap(([f, w]) => Array.from({ length: cfg.whine.notch_passes ?? 1 }, () => `bandreject=f=${f}:width_type=h:w=${w}`));

/** The clip's first sound track as mono floats; empty when it has none or ffmpeg fails. */
export function decodeMono(file: string, cfg: AudioPolish = AUDIO_POLISH): Promise<Float32Array> {
  return new Promise(resolve => {
    const chunks: Buffer[] = [];
    const child = spawn(ffmpegPath(), ["-v", "error", "-nostdin", "-i", file, "-map", "0:a:0", "-ac", "1", "-ar", String(cfg.whine.sample_rate), "-f", "f32le", "-"], { windowsHide: true });
    const timer = setTimeout(() => child.kill(), 60000);
    (child.stdout as NodeJS.ReadableStream).on("data", (c: Buffer) => chunks.push(c));
    child.on("error", () => { clearTimeout(timer); resolve(new Float32Array()); });
    child.on("close", () => {
      clearTimeout(timer);
      const all = Buffer.concat(chunks), copy = new ArrayBuffer(all.length - all.length % 4);
      new Uint8Array(copy).set(all.subarray(0, copy.byteLength));
      resolve(new Float32Array(copy));
    });
  });
}
