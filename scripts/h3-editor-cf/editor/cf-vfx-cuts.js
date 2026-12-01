// CreativeField: the Effects panel's cut transitions on a VFX clip (user 2026-11-30: "I tried to drag an effect onto an
// Empty to apply it non-destructively; that must work"). A VFX clip only sees the picture under it, not the two shots
// of a cut at once, so on the VFX row each cut transition becomes the nearest look over the clip's length:
//   Cross dissolve -> fade in from black     Dip to black / white -> a dip through black / white
//   Blur dissolve  -> blur that eases away   Wipe, Slide, Zoom in, Iris -> wiped in, slid in, pushed in, opened as a circle
// Dropped on a cut, the same tiles stay real transitions between the two shots (cf-effects.js).
// The four new looks are ordinary VFX modules like the presets (vfx-runtime.js contract); their group "Cut" keeps them
// out of the panel's lists, where the cut transitions of the same name already are.

const PREP = `  const c = env.canvas.getContext('2d');
  const { width: w, height: h } = env, n = env.frames;
  c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
  const t = n > 1 ? Math.min(1, k / (n - 1)) : 1, e = t * t * (3 - 2 * t);`;

export const CUT_LOOKS = [
  { id: "pushin", name: "Push in", group: "Cut", seconds: 3, about: "The picture slowly pushes in",
    source: `export const meta = { controls: {
  amount: { type: 'number', min: 0.02, max: 0.6, step: 0.01, default: 0.15, label: 'Zoom' },
} };
export function frame(env, k) {
${PREP}
  c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
  if (!env.below) return;
  const z = 1 + env.params.amount * e;
  c.drawImage(env.below, (w - w * z) / 2, (h - h * z) / 2, w * z, h * z);
}
` },
  { id: "wipein", name: "Wipe in", group: "Cut", seconds: 1, about: "The picture is wiped in over a colour",
    source: `export const meta = { controls: {
  dir: { type: 'enum', options: ['From left', 'From right', 'From top', 'From bottom'], default: 'From left', label: 'Direction' },
  color: { type: 'color', default: '#000000', label: 'Colour' },
} };
export function frame(env, k) {
${PREP}
  c.fillStyle = env.params.color; c.fillRect(0, 0, w, h);
  if (!env.below) return;
  const d = env.params.dir;
  const box = d === 'From right' ? [w * (1 - e), 0, w * e, h] : d === 'From top' ? [0, 0, w, h * e]
    : d === 'From bottom' ? [0, h * (1 - e), w, h * e] : [0, 0, w * e, h];
  c.save(); c.beginPath(); c.rect(box[0], box[1], box[2], box[3]); c.clip();
  c.drawImage(env.below, 0, 0, w, h);
  c.restore();
}
` },
  { id: "slidein", name: "Slide in", group: "Cut", seconds: 1, about: "The picture slides in over a colour",
    source: `export const meta = { controls: {
  dir: { type: 'enum', options: ['From left', 'From right', 'From top', 'From bottom'], default: 'From right', label: 'Direction' },
  color: { type: 'color', default: '#000000', label: 'Colour' },
} };
export function frame(env, k) {
${PREP}
  c.fillStyle = env.params.color; c.fillRect(0, 0, w, h);
  if (!env.below) return;
  const d = env.params.dir, rest = 1 - e;
  const x = d === 'From left' ? -w * rest : d === 'From right' ? w * rest : 0;
  const y = d === 'From top' ? -h * rest : d === 'From bottom' ? h * rest : 0;
  c.drawImage(env.below, x, y, w, h);
}
` },
  { id: "irisin", name: "Iris in", group: "Cut", seconds: 1, about: "The picture opens as a growing circle",
    source: `export const meta = { controls: {
  color: { type: 'color', default: '#000000', label: 'Colour' },
} };
export function frame(env, k) {
${PREP}
  c.fillStyle = env.params.color; c.fillRect(0, 0, w, h);
  if (!env.below) return;
  c.save(); c.beginPath(); c.arc(w / 2, h / 2, Math.max(0.01, e * Math.hypot(w, h) / 2), 0, Math.PI * 2); c.clip();
  c.drawImage(env.below, 0, 0, w, h);
  c.restore();
}
` },
];

/** The VFX look each cut transition becomes on a VFX clip: a preset id and the settings it starts with. Pure data. */
export const CUT_TO_VFX = {
  dissolve: { preset: "fade", params: { color: "#000000", out: 0 } },
  black: { preset: "flash", params: { color: "#000000", peak: 1 } },
  white: { preset: "flash", params: { color: "#ffffff", peak: 1 } },
  blur: { preset: "blur", params: {} },
  wipe: { preset: "wipein", params: {} },
  slide: { preset: "slidein", params: {} },
  zoom: { preset: "pushin", params: {} },
  iris: { preset: "irisin", params: {} },
};
