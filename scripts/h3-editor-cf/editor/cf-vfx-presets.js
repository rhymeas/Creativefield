// CreativeField: ready-made VFX clips (user 2026-11-30: "add non destructive effects to the vfx layer like grain and
// color correction, blur, fonts, animation"). Each is an ordinary VFX module (the editor's contract, vfx-runtime.js):
// meta.controls become sliders in the VFX panel, frame(env, k) draws frame k from env.below (the picture under it) and
// depends only on k and the controls, so a render is the same every time. The clips' own media are never changed.
// Pure data: cf-vfx.js puts them on the timeline; test-cf-vfx.mjs loads every one.

const BELOW = `  const c = env.canvas.getContext('2d');
  const { width: w, height: h } = env;
  c.clearRect(0, 0, w, h);
  if (env.below) c.drawImage(env.below, 0, 0, w, h);
  else { c.fillStyle = '#000'; c.fillRect(0, 0, w, h); }`;

import { CUT_LOOKS } from "./cf-vfx-cuts.js";   // the cut transitions as looks on a VFX clip (group Cut, not listed)
import { MOTION_LOOKS } from "./cf-vfx-motion.js";   // effects that measure the movement below (motion aberration)

const EASE = `const ease = (t) => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);`;

export const PRESETS = [
  { id: "empty", name: "Empty", group: "Text", seconds: 3, about: "Shows the picture below unchanged: drop an effect on it, or write your own code",
    source: `// An empty VFX clip: the picture below, unchanged. Drop an effect from the Effects panel on it, or write code here.
export function frame(env, k) {
${BELOW}
}
` },
  { id: "title", name: "Title", group: "Text", seconds: 3, about: "A title that fades and rises in, and fades out",
    source: `export const meta = { controls: {
  text: { type: 'text', default: 'Title', label: 'Text' },
  font: { type: 'text', default: 'Segoe UI', label: 'Font' },
  size: { type: 'number', min: 0.03, max: 0.3, step: 0.005, default: 0.09, label: 'Size' },
  color: { type: 'color', default: '#f7f7f8', label: 'Colour' },
  y: { type: 'number', min: 0.1, max: 0.9, step: 0.01, default: 0.5, label: 'Height' },
} };
${EASE}
export function frame(env, k) {
${BELOW}
  const p = env.params, n = env.frames, fade = Math.min(12, n / 4);
  const a = Math.min(ease(k / fade), ease((n - 1 - k) / fade));
  c.globalAlpha = a;
  c.font = '700 ' + Math.round(h * p.size) + 'px "' + p.font + '", system-ui, sans-serif';
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.shadowColor = 'rgba(0,0,0,0.45)'; c.shadowBlur = h * 0.02;
  c.fillStyle = p.color;
  c.fillText(p.text, w / 2, h * p.y + (1 - a) * h * 0.02);
}
` },
  { id: "lower", name: "Lower third", group: "Text", seconds: 4, about: "A name and a line under it that slide in at the lower left",
    source: `export const meta = { controls: {
  name: { type: 'text', default: 'Ingrid Berg', label: 'Name' },
  role: { type: 'text', default: 'Ferry captain', label: 'Line' },
  font: { type: 'text', default: 'Segoe UI', label: 'Font' },
  accent: { type: 'color', default: '#2fa8ff', label: 'Bar' },
  size: { type: 'number', min: 0.02, max: 0.1, step: 0.002, default: 0.045, label: 'Size' },
} };
${EASE}
export function frame(env, k) {
${BELOW}
  const p = env.params, n = env.frames;
  const t = Math.min(ease(k / 14), ease((n - 1 - k) / 10));
  const s = h * p.size, x = w * 0.07 - (1 - t) * w * 0.04, y = h * 0.8;
  c.globalAlpha = t;
  c.fillStyle = p.accent; c.fillRect(x, y - s * 1.1, s * 0.12, s * 2.3);
  c.shadowColor = 'rgba(0,0,0,0.5)'; c.shadowBlur = s * 0.4;
  c.textBaseline = 'alphabetic'; c.textAlign = 'left'; c.fillStyle = '#f7f7f8';
  c.font = '700 ' + Math.round(s) + 'px "' + p.font + '", system-ui, sans-serif';
  c.fillText(p.name, x + s * 0.45, y);
  c.font = '400 ' + Math.round(s * 0.62) + 'px "' + p.font + '", system-ui, sans-serif';
  c.fillStyle = 'rgba(247,247,248,0.8)';
  c.fillText(p.role, x + s * 0.45, y + s * 0.95);
}
` },
  { id: "typewriter", name: "Typed text", group: "Text", seconds: 4, about: "Text typed in letter by letter, with a blinking cursor",
    source: `export const meta = { controls: {
  text: { type: 'text', default: 'Somewhere off the coast of Norway', label: 'Text' },
  font: { type: 'text', default: 'Consolas', label: 'Font' },
  size: { type: 'number', min: 0.02, max: 0.12, step: 0.002, default: 0.04, label: 'Size' },
  speed: { type: 'number', min: 2, max: 40, step: 1, default: 14, label: 'Letters a second' },
  color: { type: 'color', default: '#f7f7f8', label: 'Colour' },
} };
export function frame(env, k) {
${BELOW}
  const p = env.params, shown = Math.floor((k / env.fps) * p.speed);
  const text = p.text.slice(0, shown), cursor = Math.floor(k / (env.fps / 2)) % 2 === 0 ? '|' : ' ';
  c.font = '500 ' + Math.round(h * p.size) + 'px "' + p.font + '", monospace';
  c.textAlign = 'left'; c.textBaseline = 'middle';
  c.shadowColor = 'rgba(0,0,0,0.5)'; c.shadowBlur = h * 0.01;
  c.fillStyle = p.color;
  c.fillText(text + cursor, w * 0.07, h * 0.86);
}
` },
  { id: "grain", name: "Film grain", group: "Look", seconds: 5, about: "Fine moving film grain, mono or in colour",
    source: `export const meta = { controls: {
  amount: { type: 'number', min: 0, max: 0.5, step: 0.01, default: 0.12, label: 'Amount' },
  size: { type: 'number', min: 0.5, max: 4, step: 0.1, default: 1, label: 'Size' },
  type: { type: 'enum', options: ['Mono', 'Colour'], default: 'Mono', label: 'Type' },
} };
let tile = null, tileImg = null, tile32 = null;
export function frame(env, k) {
  const c = env.canvas.getContext('2d');
  const { width: w, height: h } = env;
  c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
  c.clearRect(0, 0, w, h);
  if (env.below) c.drawImage(env.below, 0, 0, w, h);
  else { c.fillStyle = '#000'; c.fillRect(0, 0, w, h); }
  const p = env.params, n = 256, colour = p.type === 'Colour';
  tile = tile || new OffscreenCanvas(n, n);
  const g = tile.getContext('2d');
  if (!tileImg) { tileImg = g.createImageData(n, n); tile32 = new Uint32Array(tileImg.data.buffer); }
  let s = (k + 1) * 2654435761 >>> 0;                 // the same grain for the same frame, every render
  const len = tile32.length;
  if (colour) {
    for (let i = 0; i < len; i++) {
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5; const r = s & 255;
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5; const gr = s & 255;
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5; const b = s & 255;
      tile32[i] = (255 << 24) | (b << 16) | (gr << 8) | r;
    }
  } else {
    for (let i = 0; i < len; i++) {
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5; const v = s & 255;
      tile32[i] = (255 << 24) | (v << 16) | (v << 8) | v;
    }
  }
  g.putImageData(tileImg, 0, 0);
  c.globalCompositeOperation = 'overlay'; c.globalAlpha = p.amount;
  // One grain is about size pixels of a 1920-wide frame, whatever size this frame is drawn at, and never under one
  // pixel: the 960-wide preview smoothed half-pixel grain away to grey. Drawn crisp, as film grain is.
  const step = n * Math.max(1, p.size * w / 1920);
  c.imageSmoothingEnabled = false;
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) c.drawImage(tile, x, y, step, step);
  c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
}
` },
  { id: "blur", name: "Blur", group: "Look", seconds: 3, about: "Softens the picture; it can ease in and out",
    source: `export const meta = { controls: {
  amount: { type: 'number', min: 0, max: 0.03, step: 0.001, default: 0.008, label: 'Amount' },
  ease: { type: 'number', min: 0, max: 2, step: 0.1, default: 0.5, label: 'Ease in and out, s' },
} };
${EASE}
export function frame(env, k) {
  const c = env.canvas.getContext('2d');
  const { width: w, height: h } = env, p = env.params, n = env.frames, e = p.ease * env.fps;
  const t = e > 0 ? Math.min(ease(k / e), ease((n - 1 - k) / e)) : 1;
  c.clearRect(0, 0, w, h);
  if (!env.below) { c.fillStyle = '#000'; c.fillRect(0, 0, w, h); return; }
  c.filter = 'blur(' + (w * p.amount * t).toFixed(2) + 'px)';
  c.drawImage(env.below, -w * 0.02, -h * 0.02, w * 1.04, h * 1.04);   // a little larger, so the edges stay filled
  c.filter = 'none';
}
` },
  { id: "colour", name: "Colour correction", group: "Look", seconds: 5, about: "Brightness, contrast, saturation and a colour shift",
    source: `export const meta = { controls: {
  brightness: { type: 'number', min: 0.5, max: 1.5, step: 0.01, default: 1, label: 'Brightness' },
  contrast: { type: 'number', min: 0.5, max: 1.5, step: 0.01, default: 1, label: 'Contrast' },
  saturation: { type: 'number', min: 0, max: 2, step: 0.01, default: 1, label: 'Saturation' },
  warmth: { type: 'number', min: -1, max: 1, step: 0.01, default: 0, label: 'Warmth' },
} };
export function frame(env, k) {
  const c = env.canvas.getContext('2d');
  const { width: w, height: h } = env, p = env.params;
  c.clearRect(0, 0, w, h);
  if (!env.below) { c.fillStyle = '#000'; c.fillRect(0, 0, w, h); return; }
  c.filter = 'brightness(' + p.brightness + ') contrast(' + p.contrast + ') saturate(' + p.saturation + ')';
  c.drawImage(env.below, 0, 0, w, h);
  c.filter = 'none';
  if (p.warmth) {
    c.globalCompositeOperation = 'soft-light';
    c.globalAlpha = Math.abs(p.warmth) * 0.5;
    c.fillStyle = p.warmth > 0 ? '#ff9a3c' : '#3c8cff';
    c.fillRect(0, 0, w, h);
  }
}
` },
  { id: "vignette", name: "Vignette", group: "Look", seconds: 5, about: "Darkens the corners",
    source: `export const meta = { controls: {
  amount: { type: 'number', min: 0, max: 1, step: 0.01, default: 0.45, label: 'Amount' },
  size: { type: 'number', min: 0.3, max: 1, step: 0.01, default: 0.7, label: 'Size' },
} };
export function frame(env, k) {
${BELOW}
  const p = env.params, r = Math.hypot(w, h) / 2;
  const g = c.createRadialGradient(w / 2, h / 2, r * p.size * 0.6, w / 2, h / 2, r);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,' + p.amount + ')');
  c.fillStyle = g; c.fillRect(0, 0, w, h);
}
` },
  { id: "glow", name: "Glow", group: "Look", seconds: 4, about: "A soft glow around the bright parts",
    source: `export const meta = { controls: {
  amount: { type: 'number', min: 0, max: 1, step: 0.01, default: 0.35, label: 'Amount' },
  spread: { type: 'number', min: 0.002, max: 0.03, step: 0.001, default: 0.012, label: 'Spread' },
} };
export function frame(env, k) {
${BELOW}
  if (!env.below) return;
  const p = env.params;
  c.globalCompositeOperation = 'screen'; c.globalAlpha = p.amount;
  c.filter = 'blur(' + (w * p.spread).toFixed(2) + 'px) brightness(1.4) contrast(1.6)';
  c.drawImage(env.below, 0, 0, w, h);
  c.filter = 'none';
}
` },
  { id: "flash", name: "Flash", group: "Motion", seconds: 0.5, about: "A quick white (or any colour) flash",
    source: `export const meta = { controls: {
  color: { type: 'color', default: '#ffffff', label: 'Colour' },
  peak: { type: 'number', min: 0.1, max: 1, step: 0.01, default: 0.9, label: 'Strength' },
} };
export function frame(env, k) {
${BELOW}
  const n = env.frames, mid = Math.max(1, Math.floor(n * 0.3));
  const a = k <= mid ? k / mid : 1 - (k - mid) / Math.max(1, n - 1 - mid);
  c.globalAlpha = Math.max(0, a) * env.params.peak;
  c.fillStyle = env.params.color; c.fillRect(0, 0, w, h);
}
` },
  { id: "fade", name: "Fade", group: "Motion", seconds: 1, about: "Fades the picture to or from a colour",
    source: `export const meta = { controls: {
  color: { type: 'color', default: '#000000', label: 'Colour' },
  out: { type: 'number', min: 0, max: 1, step: 1, default: 1, label: 'Out (1) or in (0)' },
} };
export function frame(env, k) {
${BELOW}
  const t = env.frames > 1 ? k / (env.frames - 1) : 1;
  c.globalAlpha = env.params.out >= 0.5 ? t : 1 - t;
  c.fillStyle = env.params.color; c.fillRect(0, 0, w, h);
}
` },
  { id: "shake", name: "Shake", group: "Motion", seconds: 1, about: "A camera shake that settles",
    source: `export const meta = { controls: {
  amount: { type: 'number', min: 0, max: 0.05, step: 0.001, default: 0.012, label: 'Amount' },
  speed: { type: 'number', min: 1, max: 30, step: 1, default: 14, label: 'Speed' },
} };
export function frame(env, k) {
  const c = env.canvas.getContext('2d');
  const { width: w, height: h } = env, p = env.params;
  c.clearRect(0, 0, w, h);
  if (!env.below) { c.fillStyle = '#000'; c.fillRect(0, 0, w, h); return; }
  const t = k / env.fps, fall = 1 - k / Math.max(1, env.frames);
  const dx = Math.sin(t * p.speed * 2.1) * Math.cos(t * p.speed * 0.7) * w * p.amount * fall;
  const dy = Math.cos(t * p.speed * 1.7) * h * p.amount * fall;
  const z = 1 + p.amount * 2;
  c.drawImage(env.below, (w - w * z) / 2 + dx, (h - h * z) / 2 + dy, w * z, h * z);
}
` },
  // Social transitions (user 2026-11-30: "modern flip, chromatic aberration, switch transitions ... for fast social
  // media cuts"). Each sits centred on a cut (cf-vfx.js snaps it there): the picture below switches at its middle, so the
  // first half bends the outgoing shot and the second half the incoming one. p rises to 1 at the cut and falls again.
  { id: "whip", name: "Whip pan", group: "Transitions", seconds: 0.5, transition: true, about: "A fast swish pan through the cut",
    source: `export const meta = { controls: {
  amount: { type: 'number', min: 0.2, max: 1, step: 0.01, default: 0.6, label: 'Speed' },
  dir: { type: 'enum', options: ['Left', 'Right'], default: 'Left', label: 'Direction' },
} };
export function frame(env, k) {
  const c = env.canvas.getContext('2d');
  const { width: w, height: h } = env, n = env.frames, m = n / 2;
  const p = Math.max(0, 1 - Math.abs(k + 0.5 - m) / m), before = k + 0.5 < m;
  const way = env.params.dir === 'Right' ? 1 : -1;
  c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
  c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
  if (!env.below) return;
  // The outgoing shot leaves the way of the pan, the incoming one arrives from the other side.
  const shift = (before ? 1 : -1) * way * p * p * w * 0.5 * env.params.amount;
  const smear = p * w * 0.12 * env.params.amount, steps = 9;
  c.globalCompositeOperation = 'lighter'; c.globalAlpha = 1 / steps;
  for (let i = 0; i < steps; i++) {
    const x = shift + (i / (steps - 1) - 0.5) * smear;
    for (const wrap of [-w, 0, w]) {
      const px = x + wrap;
      if (px + w > 0 && px < w) c.drawImage(env.below, px, 0, w, h);
    }
  }
  c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
}
` },
  { id: "rgb", name: "RGB split", group: "Transitions", seconds: 0.5, transition: true, about: "Chromatic aberration: the colours split apart at the cut",
    source: `export const meta = { controls: {
  amount: { type: 'number', min: 0.002, max: 0.06, step: 0.001, default: 0.02, label: 'Split' },
  zoom: { type: 'number', min: 0, max: 0.3, step: 0.01, default: 0.08, label: 'Punch' },
} };
let layer = null;
export function frame(env, k) {
  const c = env.canvas.getContext('2d');
  const { width: w, height: h } = env, n = env.frames, m = n / 2;
  const p = Math.max(0, 1 - Math.abs(k + 0.5 - m) / m);
  c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
  c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
  if (!env.below) return;
  layer = layer && layer.width === w && layer.height === h ? layer : new OffscreenCanvas(w, h);
  const g = layer.getContext('2d'), z = 1 + env.params.zoom * p, d = w * env.params.amount * p;
  for (const [colour, dx] of [['#ff0000', -d], ['#00ff00', 0], ['#0000ff', d]]) {
    g.globalCompositeOperation = 'source-over';
    g.drawImage(env.below, (w - w * z) / 2 + dx, (h - h * z) / 2, w * z, h * z);
    g.globalCompositeOperation = 'multiply'; g.fillStyle = colour; g.fillRect(0, 0, w, h);
    c.globalCompositeOperation = 'lighter'; c.drawImage(layer, 0, 0);
  }
  c.globalCompositeOperation = 'source-over';
}
` },
  { id: "glitch", name: "Glitch", group: "Transitions", seconds: 0.5, transition: true, about: "Digital glitch: torn slices and split colours",
    source: `export const meta = { controls: {
  amount: { type: 'number', min: 0.1, max: 1, step: 0.01, default: 0.6, label: 'Amount' },
} };
let layer = null, part = null;
export function frame(env, k) {
  const c = env.canvas.getContext('2d');
  const { width: w, height: h } = env, n = env.frames, m = n / 2;
  const p = Math.max(0, 1 - Math.abs(k + 0.5 - m) / m) * env.params.amount;
  c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
  c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
  if (!env.below) return;
  const fresh = (old) => (old && old.width === w && old.height === h ? old : new OffscreenCanvas(w, h));
  layer = fresh(layer); part = fresh(part);
  const g = layer.getContext('2d'), q = part.getContext('2d'), d = w * 0.03 * p;
  g.globalCompositeOperation = 'source-over'; g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  for (const [colour, dx] of [['#ff0000', -d], ['#00ffff', d]]) {   // red and cyan apart
    q.globalCompositeOperation = 'source-over'; q.drawImage(env.below, dx, 0, w, h);
    q.globalCompositeOperation = 'multiply'; q.fillStyle = colour; q.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'lighter'; g.drawImage(part, 0, 0);
  }
  let s = (k + 7) * 2246822519 >>> 0;
  const rand = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  for (let y = 0; y < h;) {
    const band = Math.max(2, Math.round(h * (0.01 + rand() * 0.08)));
    const off = rand() < 0.45 ? (rand() - 0.5) * w * 0.25 * p : 0;
    c.drawImage(layer, 0, y, w, band, off, y, w, band);
    y += band;
  }
}
` },
  { id: "flip", name: "Flip", group: "Transitions", seconds: 0.5, transition: true, about: "The shot turns like a card, and the next shot is on its back",
    source: `export const meta = { controls: {
  dark: { type: 'number', min: 0, max: 1, step: 0.01, default: 0.5, label: 'Shade' },
} };
export function frame(env, k) {
  const c = env.canvas.getContext('2d');
  const { width: w, height: h } = env, n = env.frames;
  c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
  c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
  if (!env.below) return;
  const turn = Math.abs(Math.cos(Math.PI * (k + 0.5) / n)), cw = Math.max(1, w * turn);
  const lift = (1 - turn) * h * 0.06;
  c.drawImage(env.below, (w - cw) / 2, lift, cw, h - 2 * lift);
  c.globalAlpha = (1 - turn) * env.params.dark; c.fillRect((w - cw) / 2, 0, cw, h);
  c.globalAlpha = 1;
}
` },
  { id: "punch", name: "Zoom punch", group: "Transitions", seconds: 0.4, transition: true, about: "A hard zoom into the cut and out of it",
    source: `export const meta = { controls: {
  amount: { type: 'number', min: 0.05, max: 0.8, step: 0.01, default: 0.35, label: 'Zoom' },
  blur: { type: 'number', min: 0, max: 0.01, step: 0.0005, default: 0.004, label: 'Blur' },
} };
export function frame(env, k) {
  const c = env.canvas.getContext('2d');
  const { width: w, height: h } = env, n = env.frames, m = n / 2;
  const p = Math.max(0, 1 - Math.abs(k + 0.5 - m) / m), z = 1 + env.params.amount * p * p;
  c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
  c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
  if (!env.below) return;
  c.filter = 'blur(' + (w * env.params.blur * p).toFixed(2) + 'px)';
  c.drawImage(env.below, (w - w * z) / 2, (h - h * z) / 2, w * z, h * z);
  c.filter = 'none';
}
` },
  { id: "spin", name: "Spin", group: "Transitions", seconds: 0.5, transition: true, about: "The shot spins away and the next one spins in",
    source: `export const meta = { controls: {
  turn: { type: 'number', min: 20, max: 360, step: 5, default: 90, label: 'Degrees' },
  blur: { type: 'number', min: 0, max: 0.01, step: 0.0005, default: 0.005, label: 'Blur' },
} };
export function frame(env, k) {
  const c = env.canvas.getContext('2d');
  const { width: w, height: h } = env, n = env.frames, m = n / 2;
  const p = Math.max(0, 1 - Math.abs(k + 0.5 - m) / m), side = k + 0.5 < m ? 1 : -1;
  c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
  c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
  if (!env.below) return;
  const z = 1 + p * 0.5;
  c.translate(w / 2, h / 2); c.rotate(side * p * p * env.params.turn * Math.PI / 180); c.scale(z, z);
  c.filter = 'blur(' + (w * env.params.blur * p).toFixed(2) + 'px)';
  c.drawImage(env.below, -w / 2, -h / 2, w, h);
  c.filter = 'none'; c.setTransform(1, 0, 0, 1, 0, 0);
}
` },
];

PRESETS.push(...MOTION_LOOKS, ...CUT_LOOKS);

export const presetOf = (id) => PRESETS.find((p) => p.id === id) || null;
